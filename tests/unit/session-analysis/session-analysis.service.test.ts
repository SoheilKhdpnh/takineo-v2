import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findUniqueSession: vi.fn(),
  readVerifiedAudio: vi.fn(),
  runSerializableTransaction: vi.fn(),
  findAnalysisRunByIdempotencyKey: vi.fn(),
  findAnalysisRunByIdempotencyKeyTx: vi.fn(),
  findSucceededAnalysisRunForPair: vi.fn(),
  findSucceededAnalysisRunForPairTx: vi.fn(),
  findInFlightAnalysisRun: vi.fn(),
  countPairAnalysisRuns: vi.fn(),
  createQueuedAnalysisRun: vi.fn(),
  compareAndSetAnalysisRunStatus: vi.fn(),
  persistSucceededAnalysisRun: vi.fn(),
  failInFlightAnalysisRun: vi.fn(),
  toSessionAnalysisJobResult: vi.fn(),
  isPrismaUniqueCollision: vi.fn(),
}));

vi.mock("@/lib/db/prisma", () => ({
  prisma: {
    speakingSession: {
      findUnique: mocks.findUniqueSession,
    },
  },
}));

vi.mock("@/lib/session-analysis/audio-integrity", () => ({
  readVerifiedAudio: mocks.readVerifiedAudio,
}));

vi.mock("@/lib/services/serializable-transaction", () => ({
  runSerializableTransaction: mocks.runSerializableTransaction,
}));

vi.mock("@/lib/services/session-analysis-persist", () => ({
  findAnalysisRunByIdempotencyKey: mocks.findAnalysisRunByIdempotencyKey,
  findAnalysisRunByIdempotencyKeyTx: mocks.findAnalysisRunByIdempotencyKeyTx,
  findSucceededAnalysisRunForPair: mocks.findSucceededAnalysisRunForPair,
  findSucceededAnalysisRunForPairTx: mocks.findSucceededAnalysisRunForPairTx,
  findInFlightAnalysisRun: mocks.findInFlightAnalysisRun,
  countPairAnalysisRuns: mocks.countPairAnalysisRuns,
  createQueuedAnalysisRun: mocks.createQueuedAnalysisRun,
  compareAndSetAnalysisRunStatus: mocks.compareAndSetAnalysisRunStatus,
  persistSucceededAnalysisRun: mocks.persistSucceededAnalysisRun,
  failInFlightAnalysisRun: mocks.failInFlightAnalysisRun,
  toSessionAnalysisJobResult: mocks.toSessionAnalysisJobResult,
  isPrismaUniqueCollision: mocks.isPrismaUniqueCollision,
}));

import { analyzeCompletedSession } from "@/lib/services/session-analysis.service";
import { SessionAnalysisEngineError } from "@/lib/errors/session-analysis-errors";
import {
  REVIEW_FIXTURE_POLICY,
  REVIEW_STUDENT_SHA256,
  REVIEW_TEACHER_SHA256,
} from "@/lib/session-analysis/fixture";
import {
  createFakeAnalysisEngine,
  createFakeTranscriptionEngine,
} from "@/lib/session-analysis/fakes";

function artifact(
  role: "STUDENT" | "TEACHER",
  overrides: Record<string, unknown> = {},
) {
  return {
    id: role === "STUDENT" ? "student-audio" : "teacher-audio",
    sessionId: "session-1",
    participantRole: role,
    source: "SYNTHETIC_FIXTURE",
    storageProvider: "LOCAL_FILESYSTEM",
    storageBucket: "local",
    storageKey: `${role.toLowerCase()}.wav`,
    container: "WAV",
    durationMs: 12_000,
    byteSize: 100,
    contentSha256: role === "STUDENT" ? REVIEW_STUDENT_SHA256 : REVIEW_TEACHER_SHA256,
    capturedAt: new Date("2026-09-13T08:00:00.000Z"),
    createdAt: new Date("2026-09-13T08:00:00.000Z"),
    ...overrides,
  };
}

function completedSession(
  overrides: {
    analysisRuns?: Array<{
      status: string;
      studentAudioArtifactId: string;
      teacherAudioArtifactId: string | null;
    }>;
  } = {},
) {
  return {
    id: "session-1",
    status: "COMPLETED",
    audioArtifacts: [artifact("STUDENT"), artifact("TEACHER")],
    analysisRuns: overrides.analysisRuns ?? [],
    studentUser: {
      studentProfile: { englishLevel: "A2" },
    },
  };
}

describe("analyzeCompletedSession persist path", () => {
  const transcription = createFakeTranscriptionEngine();
  const analysis = createFakeAnalysisEngine();
  const storage = {
    head: vi.fn(),
    openReadStream: vi.fn(),
    delete: vi.fn(),
  };

  beforeEach(() => {
    for (const mock of Object.values(mocks)) {
      mock.mockReset();
    }
    mocks.readVerifiedAudio.mockResolvedValue(Buffer.from("audio"));
    mocks.runSerializableTransaction.mockImplementation(async (work) => work({}));
    mocks.findAnalysisRunByIdempotencyKey.mockResolvedValue(null);
    mocks.findAnalysisRunByIdempotencyKeyTx.mockResolvedValue(null);
    mocks.findSucceededAnalysisRunForPair.mockResolvedValue(null);
    mocks.findSucceededAnalysisRunForPairTx.mockResolvedValue(null);
    mocks.findInFlightAnalysisRun.mockResolvedValue(null);
    mocks.countPairAnalysisRuns.mockResolvedValue(0);
    mocks.createQueuedAnalysisRun.mockResolvedValue({
      id: "run-1",
      status: "QUEUED",
    });
    mocks.compareAndSetAnalysisRunStatus.mockResolvedValue(true);
    mocks.persistSucceededAnalysisRun.mockResolvedValue(undefined);
    mocks.failInFlightAnalysisRun.mockResolvedValue(true);
    mocks.toSessionAnalysisJobResult.mockImplementation(async (run) => ({
      runId: run.id,
      status: run.status,
      degradations: run.degradations ?? [],
      weakPointCount: run._count?.weakPoints ?? 0,
      correctionCount: run._count?.corrections ?? 0,
    }));
    mocks.findUniqueSession.mockResolvedValue(completedSession());
  });

  it("persists a SUCCEEDED run and does not re-invoke engines on same-key replay", async () => {
    const transcribe = vi.fn(transcription.transcribe.bind(transcription));
    const analyze = vi.fn(analysis.analyze.bind(analysis));

    const first = await analyzeCompletedSession({
      sessionId: "session-1",
      policy: REVIEW_FIXTURE_POLICY,
      transcription: { transcribe },
      analysis: { analyze, identity: { engine: "llama.cpp", model: "fixture" } },
      storage,
      requestIdempotencyKey: "session-1",
    });

    expect(first).toMatchObject({
      runId: "run-1",
      status: "SUCCEEDED",
    });
    expect(first.correctionCount).toBeGreaterThan(0);
    expect(first.weakPointCount).toBe(1);
    expect(transcribe).toHaveBeenCalled();
    expect(analyze).toHaveBeenCalled();
    expect(mocks.persistSucceededAnalysisRun).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        runId: "run-1",
        transcriptionEngine: "fake-whisper",
        analysisEngine: "llama.cpp",
        analysisModel: "fixture",
      }),
    );
    expect(mocks.compareAndSetAnalysisRunStatus).toHaveBeenCalledWith(
      expect.objectContaining({ from: "QUEUED", to: "TRANSCRIBING" }),
    );
    expect(mocks.compareAndSetAnalysisRunStatus).toHaveBeenCalledWith(
      expect.objectContaining({ from: "TRANSCRIBING", to: "ANALYZING" }),
    );

    transcribe.mockClear();
    analyze.mockClear();
    mocks.persistSucceededAnalysisRun.mockClear();
    mocks.findAnalysisRunByIdempotencyKey.mockResolvedValue({
      id: "run-1",
      status: "SUCCEEDED",
      studentAudioArtifactId: "student-audio",
      teacherAudioArtifactId: "teacher-audio",
      degradations: [],
      failureCode: null,
      _count: { weakPoints: 1, corrections: 4 },
    });

    const replay = await analyzeCompletedSession({
      sessionId: "session-1",
      policy: REVIEW_FIXTURE_POLICY,
      transcription: { transcribe },
      analysis: { analyze },
      storage,
      requestIdempotencyKey: "session-1",
    });

    expect(replay).toEqual({
      runId: "run-1",
      status: "SUCCEEDED",
      degradations: [],
      weakPointCount: 1,
      correctionCount: 4,
    });
    expect(transcribe).not.toHaveBeenCalled();
    expect(analyze).not.toHaveBeenCalled();
    expect(mocks.persistSucceededAnalysisRun).not.toHaveBeenCalled();
  });

  it("marks the in-flight run FAILED when an engine throws, then replays without engines", async () => {
    const transcribe = vi.fn(transcription.transcribe.bind(transcription));
    const analyze = vi.fn(async () => {
      throw new SessionAnalysisEngineError("ANALYSIS_TIMEOUT");
    });

    await expect(
      analyzeCompletedSession({
        sessionId: "session-1",
        policy: REVIEW_FIXTURE_POLICY,
        transcription: { transcribe },
        analysis: { analyze },
        storage,
        requestIdempotencyKey: "session-1",
      }),
    ).rejects.toMatchObject({ code: "ANALYSIS_TIMEOUT" });

    expect(mocks.persistSucceededAnalysisRun).not.toHaveBeenCalled();
    expect(mocks.failInFlightAnalysisRun).toHaveBeenCalledWith(
      expect.objectContaining({
        runId: "run-1",
        failureCode: "ANALYSIS_TIMEOUT",
      }),
    );

    transcribe.mockClear();
    analyze.mockClear();
    mocks.failInFlightAnalysisRun.mockClear();
    mocks.findAnalysisRunByIdempotencyKey.mockResolvedValue({
      id: "run-1",
      status: "FAILED",
      studentAudioArtifactId: "student-audio",
      teacherAudioArtifactId: "teacher-audio",
      degradations: [],
      failureCode: "ANALYSIS_TIMEOUT",
    });

    await expect(
      analyzeCompletedSession({
        sessionId: "session-1",
        policy: REVIEW_FIXTURE_POLICY,
        transcription: { transcribe },
        analysis: { analyze },
        storage,
        requestIdempotencyKey: "session-1",
      }),
    ).rejects.toMatchObject({ code: "ANALYSIS_TIMEOUT" });
    expect(transcribe).not.toHaveBeenCalled();
    expect(analyze).not.toHaveBeenCalled();
    expect(mocks.failInFlightAnalysisRun).not.toHaveBeenCalled();
  });

  it("returns the existing SUCCEEDED pair when eligibility is ALREADY_ANALYZED", async () => {
    const transcribe = vi.fn();
    mocks.findUniqueSession.mockResolvedValue(
      completedSession({
        analysisRuns: [
          {
            status: "SUCCEEDED",
            studentAudioArtifactId: "student-audio",
            teacherAudioArtifactId: "teacher-audio",
          },
        ],
      }),
    );
    mocks.findSucceededAnalysisRunForPair.mockResolvedValue({
      id: "run-9",
      status: "SUCCEEDED",
      studentAudioArtifactId: "student-audio",
      teacherAudioArtifactId: "teacher-audio",
      degradations: ["TEACHER_AUDIO_MISSING"],
      failureCode: null,
      _count: { weakPoints: 1, corrections: 2 },
    });

    const result = await analyzeCompletedSession({
      sessionId: "session-1",
      policy: REVIEW_FIXTURE_POLICY,
      transcription: { transcribe },
      analysis: { analyze: vi.fn() },
      storage,
      requestIdempotencyKey: "other-key",
    });

    expect(result.runId).toBe("run-9");
    expect(transcribe).not.toHaveBeenCalled();
    expect(mocks.createQueuedAnalysisRun).not.toHaveBeenCalled();
  });
});
