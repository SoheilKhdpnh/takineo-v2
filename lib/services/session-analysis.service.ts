import "server-only";

import { prisma } from "@/lib/db/prisma";
import {
  ANALYSIS_FAILURE_CODES,
  assembleSessionAnalysis,
  decideAnalysisEligibility,
  type AnalysisFailureCode,
  type SessionAnalysisPolicy,
} from "@/lib/domain/session-analysis";
import {
  SessionAnalysisEngineError,
  SessionAnalysisIdempotencyConflictError,
  SessionAnalysisNotEligibleError,
} from "@/lib/errors/session-analysis-errors";
import { readVerifiedAudio } from "@/lib/session-analysis/audio-integrity";
import type {
  AnalysisEnginePort,
  AudioStoragePort,
  TranscriptionEnginePort,
} from "@/lib/session-analysis/ports";
import { runSerializableTransaction } from "@/lib/services/serializable-transaction";
import {
  compareAndSetAnalysisRunStatus,
  countPairAnalysisRuns,
  createQueuedAnalysisRun,
  failInFlightAnalysisRun,
  findAnalysisRunByIdempotencyKey,
  findAnalysisRunByIdempotencyKeyTx,
  findInFlightAnalysisRun,
  findSucceededAnalysisRunForPair,
  findSucceededAnalysisRunForPairTx,
  isPrismaUniqueCollision,
  persistSucceededAnalysisRun,
  toSessionAnalysisJobResult,
  type SessionAnalysisJobResult,
} from "@/lib/services/session-analysis-persist";

export type { SessionAnalysisJobResult };

type ArtifactWrite = {
  sessionId: string;
  participantRole: "STUDENT" | "TEACHER";
  source: "LIVE_EGRESS" | "SYNTHETIC_FIXTURE" | "OPERATOR_UPLOAD";
  storageProvider: "LOCAL_FILESYSTEM" | "S3_COMPATIBLE";
  storageBucket: string;
  storageKey: string;
  container: "OGG" | "MP4" | "MP3" | "WAV";
  durationMs: number;
  byteSize: number;
  contentSha256: string;
  capturedAt: Date;
};

type ArtifactPair = {
  studentId: string;
  teacherId: string | null;
};

export async function registerSessionAudioArtifact(input: ArtifactWrite) {
  return prisma.speakingSessionAudioArtifact.upsert({
    where: {
      sessionId_participantRole_contentSha256: {
        sessionId: input.sessionId,
        participantRole: input.participantRole,
        contentSha256: input.contentSha256,
      },
    },
    create: input,
    update: {},
  });
}

function sameArtifactPair(
  run: { studentAudioArtifactId: string; teacherAudioArtifactId: string | null },
  pair: ArtifactPair,
) {
  return (
    run.studentAudioArtifactId === pair.studentId &&
    run.teacherAudioArtifactId === pair.teacherId
  );
}

function asFailureCode(value: string | null): AnalysisFailureCode {
  if (
    value &&
    (ANALYSIS_FAILURE_CODES as readonly string[]).includes(value)
  ) {
    return value as AnalysisFailureCode;
  }
  return "INTERNAL";
}

function failureCodeFromUnknown(error: unknown): AnalysisFailureCode {
  if (error instanceof SessionAnalysisEngineError) {
    return error.code;
  }
  return "INTERNAL";
}

async function replayExistingRun(
  run: {
    id: string;
    status:
      | "QUEUED"
      | "TRANSCRIBING"
      | "ANALYZING"
      | "SUCCEEDED"
      | "FAILED"
      | "ABANDONED";
    studentAudioArtifactId: string;
    teacherAudioArtifactId: string | null;
    degradations: SessionAnalysisJobResult["degradations"];
    failureCode: string | null;
    _count?: { weakPoints: number; corrections: number };
  },
  pair: ArtifactPair,
): Promise<SessionAnalysisJobResult> {
  if (!sameArtifactPair(run, pair)) {
    throw new SessionAnalysisIdempotencyConflictError();
  }

  if (run.status === "SUCCEEDED") {
    return toSessionAnalysisJobResult(run);
  }

  if (run.status === "FAILED" || run.status === "ABANDONED") {
    throw new SessionAnalysisEngineError(asFailureCode(run.failureCode));
  }

  throw new SessionAnalysisNotEligibleError("RUN_IN_FLIGHT");
}

export async function analyzeCompletedSession(input: {
  sessionId: string;
  policy: SessionAnalysisPolicy;
  transcription: TranscriptionEnginePort;
  analysis: AnalysisEnginePort;
  storage: AudioStoragePort;
  requestIdempotencyKey: string;
}): Promise<SessionAnalysisJobResult> {
  const session = await prisma.speakingSession.findUnique({
    where: { id: input.sessionId },
    include: {
      audioArtifacts: true,
      analysisRuns: {
        select: {
          status: true,
          studentAudioArtifactId: true,
          teacherAudioArtifactId: true,
        },
      },
      studentUser: {
        select: {
          studentProfile: { select: { englishLevel: true } },
        },
      },
    },
  });

  if (!session) {
    throw new SessionAnalysisNotEligibleError("SESSION_NOT_COMPLETED");
  }

  const studentArtifact =
    session.audioArtifacts.find((artifact) => artifact.participantRole === "STUDENT") ??
    null;
  const teacherArtifact =
    session.audioArtifacts.find((artifact) => artifact.participantRole === "TEACHER") ??
    null;

  const decision = decideAnalysisEligibility({
    session: { id: session.id, status: session.status },
    studentArtifact,
    teacherArtifact,
    existingRuns: session.analysisRuns,
    policy: input.policy,
  });

  if (!studentArtifact) {
    throw new SessionAnalysisNotEligibleError(
      decision.eligible ? "STUDENT_AUDIO_MISSING" : decision.reason,
    );
  }

  const pair: ArtifactPair = {
    studentId: studentArtifact.id,
    teacherId: teacherArtifact?.id ?? null,
  };

  const existingByKey = await findAnalysisRunByIdempotencyKey({
    studentAudioArtifactId: studentArtifact.id,
    requestIdempotencyKey: input.requestIdempotencyKey,
  });
  if (existingByKey) {
    return replayExistingRun(existingByKey, pair);
  }

  if (!decision.eligible) {
    if (decision.reason === "ALREADY_ANALYZED") {
      const succeeded = await findSucceededAnalysisRunForPair({
        sessionId: session.id,
        studentAudioArtifactId: studentArtifact.id,
        teacherAudioArtifactId: teacherArtifact?.id ?? null,
      });
      if (succeeded) {
        return toSessionAnalysisJobResult(succeeded);
      }
    }
    throw new SessionAnalysisNotEligibleError(decision.reason);
  }

  const claimed = await claimQueuedAnalysisRun({
    sessionId: session.id,
    studentAudioArtifactId: studentArtifact.id,
    teacherAudioArtifactId: teacherArtifact?.id ?? null,
    requestIdempotencyKey: input.requestIdempotencyKey,
    maxAttempts: input.policy.maxAttempts,
  });

  if (claimed.kind === "existing") {
    return replayExistingRun(claimed.run, pair);
  }

  const runId = claimed.run.id;
  try {
    const now = () => new Date();
    if (
      !(await compareAndSetAnalysisRunStatus({
        runId,
        from: "QUEUED",
        to: "TRANSCRIBING",
        now: now(),
      }))
    ) {
      throw new SessionAnalysisEngineError("LEASE_EXPIRED");
    }

    const studentTrack = await input.transcription.transcribe({
      contentSha256: studentArtifact.contentSha256,
      participantRole: "STUDENT",
      audio: await readVerifiedAudio({
        storage: input.storage,
        ref: studentArtifact,
        contentSha256: studentArtifact.contentSha256,
        byteSize: studentArtifact.byteSize,
      }),
    });
    const teacherTrack = teacherArtifact
      ? await input.transcription.transcribe({
          contentSha256: teacherArtifact.contentSha256,
          participantRole: "TEACHER",
          audio: await readVerifiedAudio({
            storage: input.storage,
            ref: teacherArtifact,
            contentSha256: teacherArtifact.contentSha256,
            byteSize: teacherArtifact.byteSize,
          }),
        })
      : null;
    const tracks = teacherTrack ? [studentTrack, teacherTrack] : [studentTrack];

    if (
      !(await compareAndSetAnalysisRunStatus({
        runId,
        from: "TRANSCRIBING",
        to: "ANALYZING",
        now: now(),
      }))
    ) {
      throw new SessionAnalysisEngineError("LEASE_EXPIRED");
    }

    const declaredStudentLevel =
      session.studentUser.studentProfile?.englishLevel ?? null;
    const engine = await input.analysis.analyze({
      contentSha256: studentArtifact.contentSha256,
      tracks,
      declaredStudentLevel,
    });
    const assembly = assembleSessionAnalysis({
      tracks,
      engine,
      policy: input.policy,
      declaredStudentLevel,
      teacherAudioPresent: Boolean(teacherArtifact),
      studentAudioDurationMs: studentArtifact.durationMs,
    });

    await runSerializableTransaction(async (tx) => {
      await persistSucceededAnalysisRun(tx, {
        runId,
        assembly,
        transcriptionEngine: studentTrack.source.engine,
        transcriptionModel: studentTrack.source.model,
        analysisEngine: input.analysis.identity?.engine ?? null,
        analysisModel: input.analysis.identity?.model ?? null,
        now: now(),
      });
    });

    return {
      runId,
      status: "SUCCEEDED",
      degradations: assembly.degradations,
      weakPointCount: assembly.weakPoints.length,
      correctionCount: assembly.corrections.length,
    };
  } catch (error) {
    await failInFlightAnalysisRun({
      runId,
      failureCode: failureCodeFromUnknown(error),
      now: new Date(),
    });
    throw error;
  }
}

async function claimQueuedAnalysisRun(input: {
  sessionId: string;
  studentAudioArtifactId: string;
  teacherAudioArtifactId: string | null;
  requestIdempotencyKey: string;
  maxAttempts: number;
}) {
  return runSerializableTransaction(async (tx) => {
    const byKey = await findAnalysisRunByIdempotencyKeyTx(tx, {
      studentAudioArtifactId: input.studentAudioArtifactId,
      requestIdempotencyKey: input.requestIdempotencyKey,
    });
    if (byKey) {
      return { kind: "existing" as const, run: byKey };
    }

    const succeeded = await findSucceededAnalysisRunForPairTx(tx, {
      sessionId: input.sessionId,
      studentAudioArtifactId: input.studentAudioArtifactId,
      teacherAudioArtifactId: input.teacherAudioArtifactId,
    });
    if (succeeded) {
      return { kind: "existing" as const, run: succeeded };
    }

    const inFlight = await findInFlightAnalysisRun(tx, input.sessionId);
    if (inFlight) {
      throw new SessionAnalysisNotEligibleError("RUN_IN_FLIGHT");
    }

    const attempt =
      (await countPairAnalysisRuns(tx, {
        studentAudioArtifactId: input.studentAudioArtifactId,
        teacherAudioArtifactId: input.teacherAudioArtifactId,
      })) + 1;
    if (attempt > input.maxAttempts) {
      throw new SessionAnalysisEngineError("INTERNAL");
    }

    try {
      const created = await createQueuedAnalysisRun(tx, {
        sessionId: input.sessionId,
        studentAudioArtifactId: input.studentAudioArtifactId,
        teacherAudioArtifactId: input.teacherAudioArtifactId,
        requestIdempotencyKey: input.requestIdempotencyKey,
        attempt,
        now: new Date(),
      });
      return { kind: "created" as const, run: created };
    } catch (error) {
      if (!isPrismaUniqueCollision(error)) {
        throw error;
      }
      const raced = await findAnalysisRunByIdempotencyKeyTx(tx, {
        studentAudioArtifactId: input.studentAudioArtifactId,
        requestIdempotencyKey: input.requestIdempotencyKey,
      });
      if (raced) {
        return { kind: "existing" as const, run: raced };
      }
      throw new SessionAnalysisNotEligibleError("RUN_IN_FLIGHT");
    }
  });
}
