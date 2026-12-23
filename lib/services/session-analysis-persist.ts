import "server-only";

import { prisma } from "@/lib/db/prisma";
import type {
  AnalysisFailureCode,
  SessionAnalysisAssembly,
} from "@/lib/domain/session-analysis";
import { weakPointKey } from "@/lib/domain/session-analysis";
import { Prisma } from "@/lib/generated/prisma/client";

export const ANALYSIS_RUN_LEASE_MS = 45 * 60 * 1000;

const IN_FLIGHT_STATUSES = ["QUEUED", "TRANSCRIBING", "ANALYZING"] as const;

const PARTS_OF_SPEECH = [
  "NOUN",
  "VERB",
  "ADJECTIVE",
  "ADVERB",
  "PRONOUN",
  "PREPOSITION",
  "CONJUNCTION",
  "INTERJECTION",
  "PHRASAL_VERB",
  "COLLOCATION",
  "IDIOM",
  "OTHER",
] as const;

type PartOfSpeech = (typeof PARTS_OF_SPEECH)[number];

type AnalysisRunRecord = {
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
  degradations: SessionAnalysisAssembly["degradations"];
  failureCode: string | null;
  _count?: { weakPoints: number; corrections: number };
};

export type SessionAnalysisJobResult = {
  runId: string;
  status: AnalysisRunRecord["status"];
  degradations: SessionAnalysisAssembly["degradations"];
  weakPointCount: number;
  correctionCount: number;
};

function persistPartOfSpeech(value: string): PartOfSpeech {
  const normalized = value.trim().toUpperCase().replace(/[\s-]+/g, "_");
  return (PARTS_OF_SPEECH as readonly string[]).includes(normalized)
    ? (normalized as PartOfSpeech)
    : "OTHER";
}

export function isPrismaUniqueCollision(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const candidate = error as { name?: unknown; code?: unknown };
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    return error.code === "P2002";
  }
  return (
    candidate.name === "PrismaClientKnownRequestError" &&
    candidate.code === "P2002"
  );
}

export async function toSessionAnalysisJobResult(
  run: AnalysisRunRecord,
): Promise<SessionAnalysisJobResult> {
  if (run.status === "SUCCEEDED" && !run._count) {
    const counted = await prisma.speakingSessionAnalysisRun.findUniqueOrThrow({
      where: { id: run.id },
      select: {
        id: true,
        status: true,
        degradations: true,
        failureCode: true,
        studentAudioArtifactId: true,
        teacherAudioArtifactId: true,
        _count: { select: { weakPoints: true, corrections: true } },
      },
    });
    return {
      runId: counted.id,
      status: counted.status,
      degradations: counted.degradations,
      weakPointCount: counted._count.weakPoints,
      correctionCount: counted._count.corrections,
    };
  }

  return {
    runId: run.id,
    status: run.status,
    degradations: run.degradations,
    weakPointCount: run._count?.weakPoints ?? 0,
    correctionCount: run._count?.corrections ?? 0,
  };
}

export async function findAnalysisRunByIdempotencyKey(input: {
  studentAudioArtifactId: string;
  requestIdempotencyKey: string;
}) {
  return prisma.speakingSessionAnalysisRun.findUnique({
    where: {
      studentAudioArtifactId_requestIdempotencyKey: {
        studentAudioArtifactId: input.studentAudioArtifactId,
        requestIdempotencyKey: input.requestIdempotencyKey,
      },
    },
    select: {
      id: true,
      status: true,
      studentAudioArtifactId: true,
      teacherAudioArtifactId: true,
      degradations: true,
      failureCode: true,
      _count: { select: { weakPoints: true, corrections: true } },
    },
  });
}

export async function findSucceededAnalysisRunForPair(input: {
  sessionId: string;
  studentAudioArtifactId: string;
  teacherAudioArtifactId: string | null;
}) {
  return prisma.speakingSessionAnalysisRun.findFirst({
    where: {
      sessionId: input.sessionId,
      studentAudioArtifactId: input.studentAudioArtifactId,
      teacherAudioArtifactId: input.teacherAudioArtifactId,
      status: "SUCCEEDED",
    },
    orderBy: [{ finishedAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      status: true,
      studentAudioArtifactId: true,
      teacherAudioArtifactId: true,
      degradations: true,
      failureCode: true,
      _count: { select: { weakPoints: true, corrections: true } },
    },
  });
}

export async function createQueuedAnalysisRun(
  tx: Prisma.TransactionClient,
  input: {
    sessionId: string;
    studentAudioArtifactId: string;
    teacherAudioArtifactId: string | null;
    requestIdempotencyKey: string;
    attempt: number;
    now: Date;
  },
) {
  const leaseExpiresAt = new Date(input.now.getTime() + ANALYSIS_RUN_LEASE_MS);
  return tx.speakingSessionAnalysisRun.create({
    data: {
      sessionId: input.sessionId,
      studentAudioArtifactId: input.studentAudioArtifactId,
      teacherAudioArtifactId: input.teacherAudioArtifactId,
      studentAudioRole: "STUDENT",
      teacherAudioRole: input.teacherAudioArtifactId ? "TEACHER" : null,
      requestIdempotencyKey: input.requestIdempotencyKey,
      status: "QUEUED",
      attempt: input.attempt,
      leaseExpiresAt,
      heartbeatAt: input.now,
    },
    select: { id: true, status: true },
  });
}

export async function countPairAnalysisRuns(
  tx: Prisma.TransactionClient,
  input: {
    studentAudioArtifactId: string;
    teacherAudioArtifactId: string | null;
  },
) {
  return tx.speakingSessionAnalysisRun.count({
    where: {
      studentAudioArtifactId: input.studentAudioArtifactId,
      teacherAudioArtifactId: input.teacherAudioArtifactId,
    },
  });
}

export async function findInFlightAnalysisRun(
  tx: Prisma.TransactionClient,
  sessionId: string,
) {
  return tx.speakingSessionAnalysisRun.findFirst({
    where: {
      sessionId,
      status: { in: [...IN_FLIGHT_STATUSES] },
    },
    select: { id: true },
  });
}

export async function findSucceededAnalysisRunForPairTx(
  tx: Prisma.TransactionClient,
  input: {
    sessionId: string;
    studentAudioArtifactId: string;
    teacherAudioArtifactId: string | null;
  },
) {
  return tx.speakingSessionAnalysisRun.findFirst({
    where: {
      sessionId: input.sessionId,
      studentAudioArtifactId: input.studentAudioArtifactId,
      teacherAudioArtifactId: input.teacherAudioArtifactId,
      status: "SUCCEEDED",
    },
    orderBy: [{ finishedAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      status: true,
      studentAudioArtifactId: true,
      teacherAudioArtifactId: true,
      degradations: true,
      failureCode: true,
      _count: { select: { weakPoints: true, corrections: true } },
    },
  });
}

export async function findAnalysisRunByIdempotencyKeyTx(
  tx: Prisma.TransactionClient,
  input: {
    studentAudioArtifactId: string;
    requestIdempotencyKey: string;
  },
) {
  return tx.speakingSessionAnalysisRun.findUnique({
    where: {
      studentAudioArtifactId_requestIdempotencyKey: {
        studentAudioArtifactId: input.studentAudioArtifactId,
        requestIdempotencyKey: input.requestIdempotencyKey,
      },
    },
    select: {
      id: true,
      status: true,
      studentAudioArtifactId: true,
      teacherAudioArtifactId: true,
      degradations: true,
      failureCode: true,
      _count: { select: { weakPoints: true, corrections: true } },
    },
  });
}

export async function compareAndSetAnalysisRunStatus(input: {
  runId: string;
  from: (typeof IN_FLIGHT_STATUSES)[number];
  to: "TRANSCRIBING" | "ANALYZING";
  now: Date;
}) {
  const claimed = await prisma.speakingSessionAnalysisRun.updateMany({
    where: { id: input.runId, status: input.from },
    data: {
      status: input.to,
      startedAt: input.from === "QUEUED" ? input.now : undefined,
      heartbeatAt: input.now,
      leaseExpiresAt: new Date(input.now.getTime() + ANALYSIS_RUN_LEASE_MS),
    },
  });
  return claimed.count === 1;
}

export async function failInFlightAnalysisRun(input: {
  runId: string;
  failureCode: AnalysisFailureCode;
  now: Date;
}) {
  const claimed = await prisma.speakingSessionAnalysisRun.updateMany({
    where: {
      id: input.runId,
      status: { in: [...IN_FLIGHT_STATUSES] },
    },
    data: {
      status: "FAILED",
      failureCode: input.failureCode,
      finishedAt: input.now,
      leaseExpiresAt: null,
      heartbeatAt: input.now,
    },
  });
  return claimed.count === 1;
}

export async function persistSucceededAnalysisRun(
  tx: Prisma.TransactionClient,
  input: {
    runId: string;
    assembly: SessionAnalysisAssembly;
    transcriptionEngine: string | null;
    transcriptionModel: string | null;
    analysisEngine: string | null;
    analysisModel: string | null;
    now: Date;
  },
) {
  const claimed = await tx.speakingSessionAnalysisRun.updateMany({
    where: { id: input.runId, status: "ANALYZING" },
    data: {
      status: "SUCCEEDED",
      finishedAt: input.now,
      leaseExpiresAt: null,
      heartbeatAt: input.now,
      degradations: input.assembly.degradations,
      transcriptionEngine: input.transcriptionEngine,
      transcriptionModel: input.transcriptionModel,
      analysisEngine: input.analysisEngine,
      analysisModel: input.analysisModel,
      failureCode: null,
      failureDetail: null,
    },
  });
  if (claimed.count !== 1) {
    throw new Error("Analysis run could not be completed from ANALYZING.");
  }

  const transcript = input.assembly.transcript;
  await tx.speakingSessionTranscript.create({
    data: {
      runId: input.runId,
      provenance: "AI_OBSERVATION",
      schemaVersion: transcript.schemaVersion,
      language: transcript.language,
      segments: transcript.segments as Prisma.InputJsonValue,
      sources: transcript.sources as Prisma.InputJsonValue,
      studentWordCount: transcript.studentWordCount,
      studentSpeakingMs: transcript.studentSpeakingMs,
      teacherSpeakingMs: transcript.teacherSpeakingMs,
      meanStudentConfidence: transcript.meanStudentConfidence,
    },
  });

  await tx.speakingSessionAnalysisReport.create({
    data: {
      runId: input.runId,
      provenance: "AI_OBSERVATION",
      schemaVersion: 1,
      overallLevelEstimate: input.assembly.overallLevelEstimate,
      resolvedStudentLevel: input.assembly.resolvedStudentLevel,
      summaryEn: input.assembly.summaryEn,
      summaryFa: input.assembly.summaryFa,
    },
  });

  const fluency = input.assembly.fluency;
  await tx.speakingSessionFluencyProfile.create({
    data: {
      runId: input.runId,
      provenance: "AI_OBSERVATION",
      studentSpeakingMs: fluency.studentSpeakingMs,
      studentWordCount: fluency.studentWordCount,
      studentWordsPerMinute: fluency.studentWordsPerMinute,
      studentSpeakingRatio: fluency.studentSpeakingRatio,
      pauseCount: fluency.pauseCount,
      longPauseCount: fluency.longPauseCount,
      meanPauseMs: fluency.meanPauseMs,
      longestPauseMs: fluency.longestPauseMs,
      fillerWordCount: fluency.fillerWordCount,
      fillerWordRate: fluency.fillerWordRate,
      selfCorrectionCount: fluency.selfCorrectionCount,
      repetitionCount: fluency.repetitionCount,
      abandonedSentenceCount: fluency.abandonedSentenceCount,
      turnCount: fluency.turnCount,
      meanStudentTurnMs: fluency.meanStudentTurnMs,
      longestStudentTurnMs: fluency.longestStudentTurnMs,
      distinctWordCount: fluency.distinctWordCount,
      typeTokenRatio: fluency.typeTokenRatio,
      narrativeFeedbackEn: fluency.narrativeFeedbackEn,
      narrativeFeedbackFa: fluency.narrativeFeedbackFa,
    },
  });

  const weakPointIds = new Map<string, string>();
  for (const point of input.assembly.weakPoints) {
    const created = await tx.speakingSessionWeakPoint.create({
      data: {
        runId: input.runId,
        rank: point.rank,
        provenance: "AI_OBSERVATION",
        category: point.category,
        subtype: point.subtype,
        severity: point.severity,
        occurrenceCount: point.occurrenceCount,
        explanation: point.explanation,
        confidence: point.confidence,
      },
      select: { id: true },
    });
    weakPointIds.set(weakPointKey(point.category, point.subtype), created.id);
  }

  for (const correction of input.assembly.corrections) {
    await tx.speakingSessionCorrection.create({
      data: {
        runId: input.runId,
        rank: correction.rank,
        provenance: "AI_OBSERVATION",
        type: correction.type,
        subtype: correction.subtype,
        originalText: correction.originalText,
        correctedText: correction.correctedText,
        explanation: correction.explanation,
        transcriptSegmentIndex: correction.transcriptSegmentIndex,
        charStart: correction.charStart,
        charEnd: correction.charEnd,
        confidence: correction.confidence,
        weakPointId: correction.weakPointKey
          ? (weakPointIds.get(correction.weakPointKey) ?? null)
          : null,
      },
    });
  }

  for (const observation of input.assembly.vocabulary) {
    await tx.speakingSessionVocabularyObservation.create({
      data: {
        runId: input.runId,
        rank: observation.rank,
        provenance: "AI_OBSERVATION",
        headword: observation.headword,
        lemma: observation.lemma,
        partOfSpeech: persistPartOfSpeech(observation.partOfSpeech),
        status: observation.status,
        occurrenceCount: observation.occurrenceCount,
        cefrLevel: observation.cefrLevel,
        segmentIndexes: observation.segmentIndexes,
        exampleExcerpt: observation.exampleExcerpt,
        confidence: observation.confidence,
        alternatives: {
          create: observation.alternatives.map((alternative) => ({
            rank: alternative.rank,
            provenance: "AI_RECOMMENDATION" as const,
            suggestion: alternative.suggestion,
            cefrLevel: alternative.cefrLevel,
            maxAllowedLevel: alternative.maxAllowedLevel,
            exampleSentence: alternative.exampleSentence,
            definitionFa: alternative.definitionFa,
          })),
        },
      },
    });
  }

  for (const suggestion of input.assembly.suggestions) {
    await tx.speakingSessionSuggestion.create({
      data: {
        runId: input.runId,
        rank: suggestion.rank,
        provenance: "AI_RECOMMENDATION",
        weakPointId: suggestion.weakPointKey
          ? (weakPointIds.get(suggestion.weakPointKey) ?? null)
          : null,
        priority: suggestion.priority,
        kind: suggestion.kind,
        focus: suggestion.focus,
        rationale: suggestion.rationale,
        activity: suggestion.activity,
        targetDescription: suggestion.targetDescription,
        targetSubtype: suggestion.targetSubtype,
        targetMaxOccurrences: suggestion.targetMaxOccurrences,
        targetLevel: suggestion.targetLevel,
        estimatedMinutes: suggestion.estimatedMinutes,
      },
    });
  }
}
