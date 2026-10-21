import "server-only";

import { prisma } from "@/lib/db/prisma";
import {
  assembleSessionAnalysis,
  decideAnalysisEligibility,
  type SessionAnalysisPolicy,
} from "@/lib/domain/session-analysis";
import { SessionAnalysisNotEligibleError } from "@/lib/errors/session-analysis-errors";
import { readVerifiedAudio } from "@/lib/session-analysis/audio-integrity";
import type {
  AnalysisEnginePort,
  AudioStoragePort,
  TranscriptionEnginePort,
} from "@/lib/session-analysis/ports";

type ArtifactWrite = {
  sessionId: string;
  participantRole: "STUDENT" | "TEACHER";
  source: "LIVE_EGRESS" | "SYNTHETIC_FIXTURE" | "OPERATOR_UPLOAD";
  storageProvider: "LOCAL_FILESYSTEM" | "S3_COMPATIBLE";
  storageBucket: string;
  storageKey: string;
  container: "OGG" | "MP4" | "MP3" | "WAV" | "WEBM";
  durationMs: number;
  byteSize: number;
  contentSha256: string;
  capturedAt: Date;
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

export async function analyzeCompletedSession(input: {
  sessionId: string;
  policy: SessionAnalysisPolicy;
  transcription: TranscriptionEnginePort;
  analysis: AnalysisEnginePort;
  storage: AudioStoragePort;
  requestIdempotencyKey: string;
}) {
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

  if (!decision.eligible) {
    throw new SessionAnalysisNotEligibleError(decision.reason);
  }

  if (!studentArtifact) {
    throw new SessionAnalysisNotEligibleError("STUDENT_AUDIO_MISSING");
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

  await persistSessionAnalysis({
    sessionId: session.id,
    studentAudioArtifactId: studentArtifact.id,
    teacherAudioArtifactId: teacherArtifact?.id ?? null,
    requestIdempotencyKey: input.requestIdempotencyKey,
    transcriptionEngine: studentTrack.source.engine,
    transcriptionModel: studentTrack.source.model,
    analysisEngine: "analysis-engine",
    analysisModel: "unspecified",
    assembly,
  });

  return assembly;
}

function clip(value: string, max: number) {
  return value.slice(0, max);
}

async function persistSessionAnalysis(input: {
  sessionId: string;
  studentAudioArtifactId: string;
  teacherAudioArtifactId: string | null;
  requestIdempotencyKey: string;
  transcriptionEngine: string;
  transcriptionModel: string;
  analysisEngine: string;
  analysisModel: string;
  assembly: Awaited<ReturnType<typeof assembleSessionAnalysis>>;
}) {
  const finishedAt = new Date();
  const fluency = input.assembly.fluency;

  await prisma.$transaction(async (tx) => {
    const run = await tx.speakingSessionAnalysisRun.create({
      data: {
        sessionId: input.sessionId,
        studentAudioArtifactId: input.studentAudioArtifactId,
        teacherAudioArtifactId: input.teacherAudioArtifactId,
        studentAudioRole: "STUDENT",
        teacherAudioRole: input.teacherAudioArtifactId ? "TEACHER" : null,
        requestIdempotencyKey: input.requestIdempotencyKey.slice(0, 128),
        status: "SUCCEEDED",
        degradations: input.assembly.degradations,
        transcriptionEngine: clip(input.transcriptionEngine, 64),
        transcriptionModel: clip(input.transcriptionModel, 128),
        analysisEngine: clip(input.analysisEngine, 64),
        analysisModel: clip(input.analysisModel, 128),
        startedAt: finishedAt,
        finishedAt,
      },
    });

    await tx.speakingSessionAnalysisReport.create({
      data: {
        runId: run.id,
        provenance: "AI_OBSERVATION",
        resolvedStudentLevel: input.assembly.resolvedStudentLevel,
        overallLevelEstimate: input.assembly.overallLevelEstimate,
        summaryEn: clip(input.assembly.summaryEn, 4000),
        summaryFa: input.assembly.summaryFa
          ? clip(input.assembly.summaryFa, 4000)
          : null,
      },
    });

    await tx.speakingSessionFluencyProfile.create({
      data: {
        runId: run.id,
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
        narrativeFeedbackEn: clip(fluency.narrativeFeedbackEn, 4000),
        narrativeFeedbackFa: fluency.narrativeFeedbackFa
          ? clip(fluency.narrativeFeedbackFa, 4000)
          : null,
      },
    });

    if (input.assembly.corrections.length > 0) {
      await tx.speakingSessionCorrection.createMany({
        data: input.assembly.corrections.map((correction) => ({
          runId: run.id,
          rank: correction.rank,
          provenance: "AI_OBSERVATION" as const,
          type: correction.type,
          subtype: clip(correction.subtype, 64),
          originalText: clip(correction.originalText, 2000),
          correctedText: clip(correction.correctedText, 2000),
          explanation: clip(correction.explanation, 2000),
          transcriptSegmentIndex: correction.transcriptSegmentIndex,
          charStart: correction.charStart,
          charEnd: correction.charEnd,
          confidence: correction.confidence,
        })),
      });
    }

    if (input.assembly.weakPoints.length > 0) {
      await tx.speakingSessionWeakPoint.createMany({
        data: input.assembly.weakPoints.map((point) => ({
          runId: run.id,
          rank: point.rank,
          provenance: "AI_OBSERVATION" as const,
          category: point.category,
          subtype: clip(point.subtype, 64),
          severity: point.severity,
          occurrenceCount: point.occurrenceCount,
          explanation: clip(point.explanation, 2000),
          confidence: point.confidence,
        })),
      });
    }

    if (input.assembly.suggestions.length > 0) {
      await tx.speakingSessionSuggestion.createMany({
        data: input.assembly.suggestions.map((suggestion) => ({
          runId: run.id,
          rank: suggestion.rank,
          provenance: "AI_RECOMMENDATION" as const,
          priority: suggestion.priority,
          kind: suggestion.kind,
          focus: clip(suggestion.focus, 256),
          rationale: clip(suggestion.rationale, 2000),
          activity: clip(suggestion.activity, 2000),
          targetDescription: clip(suggestion.targetDescription, 500),
          targetSubtype: suggestion.targetSubtype
            ? clip(suggestion.targetSubtype, 64)
            : null,
          targetMaxOccurrences: suggestion.targetMaxOccurrences,
          targetLevel: suggestion.targetLevel,
          estimatedMinutes: suggestion.estimatedMinutes,
        })),
      });
    }
  });
}
