import { describe, expect, it, vi } from "vitest";

import { assembleSessionAnalysis } from "@/lib/domain/session-analysis";
import { Prisma } from "@/lib/generated/prisma/client";
import { persistSucceededAnalysisRun } from "@/lib/services/session-analysis-persist";
import {
  REVIEW_FIXTURE_POLICY,
  reviewFixtureEngineOutput,
  reviewFixtureTracks,
} from "@/lib/session-analysis/fixture";

vi.mock("@/lib/db/prisma", () => ({
  prisma: {},
}));

function createTx() {
  return {
    speakingSessionAnalysisRun: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    speakingSessionTranscript: {
      create: vi.fn().mockResolvedValue({ id: "transcript-1" }),
    },
    speakingSessionAnalysisReport: {
      create: vi.fn().mockResolvedValue({ id: "report-1" }),
    },
    speakingSessionFluencyProfile: {
      create: vi.fn().mockResolvedValue({ id: "fluency-1" }),
    },
    speakingSessionWeakPoint: {
      create: vi.fn().mockResolvedValue({ id: "wp-1" }),
    },
    speakingSessionCorrection: {
      create: vi.fn().mockResolvedValue({ id: "correction-1" }),
    },
    speakingSessionVocabularyObservation: {
      create: vi.fn().mockResolvedValue({ id: "vocab-1" }),
    },
    speakingSessionSuggestion: {
      create: vi.fn().mockResolvedValue({ id: "suggestion-1" }),
    },
  };
}

function assembledFixture() {
  return assembleSessionAnalysis({
    tracks: reviewFixtureTracks(),
    engine: reviewFixtureEngineOutput(),
    policy: REVIEW_FIXTURE_POLICY,
    declaredStudentLevel: "A2",
    teacherAudioPresent: true,
    studentAudioDurationMs: 12_000,
  });
}

describe("persistSucceededAnalysisRun", () => {
  it("writes output only after compare-and-set from ANALYZING, then links weak points", async () => {
    const tx = createTx();
    const assembly = assembledFixture();

    await persistSucceededAnalysisRun(tx as unknown as Prisma.TransactionClient, {
      runId: "run-1",
      assembly,
      transcriptionEngine: "whisper.cpp",
      transcriptionModel: "ggml-large-v3-turbo",
      analysisEngine: "llama.cpp",
      analysisModel: "Qwen2.5-7B-Instruct-Q4_K_M",
      now: new Date("2026-09-16T18:00:00.000Z"),
    });

    expect(tx.speakingSessionAnalysisRun.updateMany).toHaveBeenCalledWith({
      where: { id: "run-1", status: "ANALYZING" },
      data: expect.objectContaining({
        status: "SUCCEEDED",
        transcriptionEngine: "whisper.cpp",
        analysisEngine: "llama.cpp",
        failureCode: null,
      }),
    });
    expect(tx.speakingSessionTranscript.create).toHaveBeenCalled();
    expect(tx.speakingSessionAnalysisReport.create).toHaveBeenCalled();
    expect(tx.speakingSessionFluencyProfile.create).toHaveBeenCalled();
    expect(tx.speakingSessionWeakPoint.create).toHaveBeenCalled();
    expect(tx.speakingSessionCorrection.create).toHaveBeenCalled();

    const grammarWithWeakPoint = tx.speakingSessionCorrection.create.mock.calls.filter(
      ([arg]) => arg.data.type === "GRAMMAR_ERROR",
    );
    expect(grammarWithWeakPoint.length).toBeGreaterThan(0);
    expect(
      grammarWithWeakPoint.every(([arg]) => arg.data.weakPointId === "wp-1"),
    ).toBe(true);

    const firstCreate = tx.speakingSessionAnalysisRun.updateMany.mock.invocationCallOrder[0];
    const weakPointCreate = tx.speakingSessionWeakPoint.create.mock.invocationCallOrder[0];
    const correctionCreate = tx.speakingSessionCorrection.create.mock.invocationCallOrder[0];
    expect(firstCreate).toBeLessThan(weakPointCreate);
    expect(weakPointCreate).toBeLessThan(correctionCreate);
  });

  it("does not write children when the ANALYZING compare-and-set misses", async () => {
    const tx = createTx();
    tx.speakingSessionAnalysisRun.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      persistSucceededAnalysisRun(tx as unknown as Prisma.TransactionClient, {
        runId: "run-1",
        assembly: assembledFixture(),
        transcriptionEngine: null,
        transcriptionModel: null,
        analysisEngine: null,
        analysisModel: null,
        now: new Date("2026-09-16T18:00:00.000Z"),
      }),
    ).rejects.toThrow("Analysis run could not be completed from ANALYZING.");

    expect(tx.speakingSessionTranscript.create).not.toHaveBeenCalled();
    expect(tx.speakingSessionWeakPoint.create).not.toHaveBeenCalled();
  });

  it("maps an unknown part of speech to OTHER", async () => {
    const tx = createTx();
    const assembly = assembledFixture();
    assembly.vocabulary = assembly.vocabulary.map((item) => ({
      ...item,
      partOfSpeech: "mystery-tag",
    }));

    await persistSucceededAnalysisRun(tx as unknown as Prisma.TransactionClient, {
      runId: "run-1",
      assembly,
      transcriptionEngine: null,
      transcriptionModel: null,
      analysisEngine: null,
      analysisModel: null,
      now: new Date("2026-09-16T18:00:00.000Z"),
    });

    expect(tx.speakingSessionVocabularyObservation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ partOfSpeech: "OTHER" }),
      }),
    );
  });
});
