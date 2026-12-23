import { config as loadEnv } from "dotenv";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { Client } from "pg";

import { REVIEW_FIXTURE_POLICY } from "@/lib/session-analysis/fixture";
import type { SessionAnalysisEngineConfig } from "@/lib/env/session-analysis-engines";
import type { ProcessRunner } from "@/lib/session-analysis/process-runner";
import { createTestPrismaClient } from "@/tests/support/test-prisma-client";
import { getTestDatabaseUrl } from "@/tests/support/test-database-url";
import {
  SYNTHETIC_CONVERSATION_FIXTURE_ID,
  SYNTHETIC_CONVERSATION_LINES,
  SYNTHETIC_CONVERSATION_SCRIPT,
} from "@/tests/support/wave4-synthetic-conversation";
import {
  generateSyntheticConversationWavs,
  type SyntheticConversationWavs,
} from "@/tests/support/wave4-synthetic-conversation-audio";

loadEnv({ path: ".env.local", override: false });

const connectionString = getTestDatabaseUrl();
const TEST_TIMEOUT_MS = 25 * 60 * 1000;
const STORAGE_BUCKET = "synthetic-conversation";
const IDEMPOTENCY_KEY = "it_wave4_engine_persist_key";
const RECEIPT_PATH = path.join(
  tmpdir(),
  "takineo-wave4-engine-persist-receipt.json",
);

const IDS = {
  teacherUser: "it_wave4_engine_teacher_user",
  teacherProfile: "it_wave4_engine_teacher_profile",
  studentUser: "it_wave4_engine_student_user",
  studentProfile: "it_wave4_engine_student_profile",
  session: "it_wave4_engine_session",
} as const;

const WORKSTATION_FALLBACK = {
  whisperBin: "D:\\takineo-models\\bin\\whisper\\Release\\whisper-cli.exe",
  whisperModelPath:
    "D:\\takineo-models\\whisper-large-v3-turbo\\ggml-large-v3-turbo.bin",
  llamaBin: "D:\\takineo-models\\bin\\llama\\llama-cli.exe",
  llamaModelPath:
    "D:\\takineo-models\\qwen2.5-7b-instruct-q4_k_m\\qwen2.5-7b-instruct-q4_k_m-00001-of-00002.gguf",
} as const;

let fixtureClient: Client | null = null;
let applicationPrisma: ReturnType<typeof createTestPrismaClient> | null = null;
let wavs: SyntheticConversationWavs | null = null;
let analyzeCompletedSession: typeof import("@/lib/services/session-analysis.service").analyzeCompletedSession;
let registerSessionAudioArtifact: typeof import("@/lib/services/session-analysis.service").registerSessionAudioArtifact;

function envOrFallbackId(name: string, fallback: string): string {
  return process.env[name]?.trim() || fallback;
}

function envOrFallback(name: string, fallback: string): string {
  const fromEnv = process.env[name]?.trim();
  if (fromEnv) {
    return fromEnv;
  }
  if (existsSync(fallback)) {
    return fallback;
  }
  throw new Error(`Session analysis engine ${name} is not configured.`);
}

function resolveEngineConfig(audioRoot: string): SessionAnalysisEngineConfig {
  return {
    audioRoot,
    whisperBin: envOrFallback(
      "SESSION_ANALYSIS_WHISPER_BIN",
      WORKSTATION_FALLBACK.whisperBin,
    ),
    whisperModelPath: envOrFallback(
      "SESSION_ANALYSIS_WHISPER_MODEL_PATH",
      WORKSTATION_FALLBACK.whisperModelPath,
    ),
    whisperModelId: envOrFallbackId(
      "SESSION_ANALYSIS_WHISPER_MODEL_ID",
      "large-v3-turbo",
    ),
    whisperTimeoutMs: Number(
      process.env.SESSION_ANALYSIS_WHISPER_TIMEOUT_MS ?? "600000",
    ),
    llamaBin: envOrFallback(
      "SESSION_ANALYSIS_LLAMA_BIN",
      WORKSTATION_FALLBACK.llamaBin,
    ),
    llamaModelPath: envOrFallback(
      "SESSION_ANALYSIS_LLAMA_MODEL_PATH",
      WORKSTATION_FALLBACK.llamaModelPath,
    ),
    llamaModelId: envOrFallbackId(
      "SESSION_ANALYSIS_LLAMA_MODEL_ID",
      "Qwen2.5-7B-Instruct-Q4_K_M",
    ),
    llamaTimeoutMs: Number(
      process.env.SESSION_ANALYSIS_LLAMA_TIMEOUT_MS ?? "1200000",
    ),
    llamaNCtx: Number(process.env.SESSION_ANALYSIS_LLAMA_N_CTX ?? "4096"),
    llamaNGpuLayers: Number(
      process.env.SESSION_ANALYSIS_LLAMA_N_GPU_LAYERS ?? "0",
    ),
    llamaNPredict: Number(process.env.SESSION_ANALYSIS_LLAMA_N_PREDICT ?? "1200"),
    llamaTemperature: Number(
      process.env.SESSION_ANALYSIS_LLAMA_TEMPERATURE ?? "0.1",
    ),
  };
}

async function cleanupFixture() {
  if (!fixtureClient) {
    return;
  }
  await fixtureClient.query(`
    DELETE FROM "speaking_session_suggestion"
    WHERE "runId" IN (
      SELECT "id" FROM "speaking_session_analysis_run" WHERE "sessionId" = $1
    )
  `, [IDS.session]);
  await fixtureClient.query(`
    DELETE FROM "speaking_session_correction"
    WHERE "runId" IN (
      SELECT "id" FROM "speaking_session_analysis_run" WHERE "sessionId" = $1
    )
  `, [IDS.session]);
  await fixtureClient.query(`
    DELETE FROM "speaking_session_vocabulary_alternative"
    WHERE "observationId" IN (
      SELECT o."id" FROM "speaking_session_vocabulary_observation" o
      JOIN "speaking_session_analysis_run" r ON r."id" = o."runId"
      WHERE r."sessionId" = $1
    )
  `, [IDS.session]);
  await fixtureClient.query(`
    DELETE FROM "speaking_session_vocabulary_observation"
    WHERE "runId" IN (
      SELECT "id" FROM "speaking_session_analysis_run" WHERE "sessionId" = $1
    )
  `, [IDS.session]);
  await fixtureClient.query(`
    DELETE FROM "speaking_session_weak_point"
    WHERE "runId" IN (
      SELECT "id" FROM "speaking_session_analysis_run" WHERE "sessionId" = $1
    )
  `, [IDS.session]);
  await fixtureClient.query(`
    DELETE FROM "speaking_session_fluency_profile"
    WHERE "runId" IN (
      SELECT "id" FROM "speaking_session_analysis_run" WHERE "sessionId" = $1
    )
  `, [IDS.session]);
  await fixtureClient.query(`
    DELETE FROM "speaking_session_analysis_report"
    WHERE "runId" IN (
      SELECT "id" FROM "speaking_session_analysis_run" WHERE "sessionId" = $1
    )
  `, [IDS.session]);
  await fixtureClient.query(`
    DELETE FROM "speaking_session_transcript"
    WHERE "runId" IN (
      SELECT "id" FROM "speaking_session_analysis_run" WHERE "sessionId" = $1
    )
  `, [IDS.session]);
  await fixtureClient.query(
    `DELETE FROM "speaking_session_analysis_run" WHERE "sessionId" = $1`,
    [IDS.session],
  );
  await fixtureClient.query(
    `DELETE FROM "speaking_session_audio_artifact" WHERE "sessionId" = $1`,
    [IDS.session],
  );
  await fixtureClient.query(`DELETE FROM "speaking_session" WHERE "id" = $1`, [
    IDS.session,
  ]);
  await fixtureClient.query(`DELETE FROM "student_profile" WHERE "id" = $1`, [
    IDS.studentProfile,
  ]);
  await fixtureClient.query(`DELETE FROM "teacher_profile" WHERE "id" = $1`, [
    IDS.teacherProfile,
  ]);
  await fixtureClient.query(`DELETE FROM "user" WHERE "id" = ANY($1::text[])`, [
    [IDS.teacherUser, IDS.studentUser],
  ]);
}

async function seedSession() {
  if (!fixtureClient) {
    throw new Error("Integration setup client is unavailable.");
  }
  await fixtureClient.query(
    `
      INSERT INTO "user" (
        "id", "name", "email", "emailVerified", "role",
        "accountStatus", "createdAt", "updatedAt"
      )
      VALUES
        ($1, 'Wave 4 Engine Teacher', 'wave4-engine-teacher@example.test', true, 'TEACHER',
         'ACTIVE', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
        ($2, 'Wave 4 Engine Student', 'wave4-engine-student@example.test', true, 'STUDENT',
         'ACTIVE', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    `,
    [IDS.teacherUser, IDS.studentUser],
  );
  await fixtureClient.query(
    `
      INSERT INTO "teacher_profile" (
        "id", "userId", "profileCompletedAt", "applicationStatus",
        "createdAt", "updatedAt"
      )
      VALUES ($1, $2, CURRENT_TIMESTAMP, 'APPROVED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    `,
    [IDS.teacherProfile, IDS.teacherUser],
  );
  await fixtureClient.query(
    `
      INSERT INTO "student_profile" (
        "id", "userId", "englishLevel", "createdAt", "updatedAt"
      )
      VALUES ($1, $2, 'A2', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    `,
    [IDS.studentProfile, IDS.studentUser],
  );
  await fixtureClient.query(
    `
      INSERT INTO "speaking_session" (
        "id", "teacherProfileId", "studentUserId", "startAt", "endAt",
        "status", "bookingIdempotencyKey", "createdAt", "updatedAt"
      )
      VALUES (
        $1, $2, $3, '2026-09-16T17:00:00Z', '2026-09-16T17:15:00Z',
        'COMPLETED', 'wave4-engine-persist', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
      )
    `,
    [IDS.session, IDS.teacherProfile, IDS.studentUser],
  );
}

describe.sequential("Wave 4 real-engine persist against takineo_test", () => {
  beforeAll(async () => {
    fixtureClient = new Client({
      connectionString,
      application_name: "takineo-wave4-engine-persist",
    });
    await fixtureClient.connect();

    const identity = await fixtureClient.query<{
      database_name: string;
      user_name: string;
      server_address: string;
      server_port: number;
    }>(`
      SELECT
        current_database()::text AS database_name,
        current_user::text AS user_name,
        host(inet_server_addr())::text AS server_address,
        inet_server_port()::int AS server_port
    `);
    expect(identity.rows[0]).toEqual({
      database_name: "takineo_test",
      user_name: "takineo_test",
      server_address: "127.0.0.1",
      server_port: 5432,
    });

    wavs = await generateSyntheticConversationWavs();
    const tracksDir = path.join(wavs.directory, STORAGE_BUCKET);
    await mkdir(tracksDir, { recursive: true });
    await writeFile(path.join(tracksDir, "student.wav"), wavs.studentWav);
    await writeFile(path.join(tracksDir, "teacher.wav"), wavs.teacherWav);

    await cleanupFixture();
    await seedSession();

    applicationPrisma = createTestPrismaClient();
    vi.resetModules();
    vi.doMock("@/lib/db/prisma", () => ({
      prisma: applicationPrisma,
    }));

    const service = await import("@/lib/services/session-analysis.service");
    analyzeCompletedSession = service.analyzeCompletedSession;
    registerSessionAudioArtifact = service.registerSessionAudioArtifact;
  }, TEST_TIMEOUT_MS);

  afterAll(async () => {
    if (applicationPrisma) {
      await applicationPrisma.$disconnect();
      applicationPrisma = null;
    }
    if (fixtureClient) {
      await fixtureClient.end();
      fixtureClient = null;
    }
    vi.doUnmock("@/lib/db/prisma");
    vi.resetModules();
  });

  test(
    "persists a SUCCEEDED run from whisper.cpp and llama.cpp, then replays the same key",
    async () => {
      if (!wavs || !applicationPrisma) {
        throw new Error("Synthetic fixture was not generated.");
      }

      expect(wavs.studentDurationMs).toBeGreaterThan(1_000);
      expect(wavs.teacherDurationMs).toBeGreaterThan(1_000);

      await registerSessionAudioArtifact({
        sessionId: IDS.session,
        participantRole: "STUDENT",
        source: "SYNTHETIC_FIXTURE",
        storageProvider: "LOCAL_FILESYSTEM",
        storageBucket: STORAGE_BUCKET,
        storageKey: "student.wav",
        container: "WAV",
        durationMs: wavs.studentDurationMs,
        byteSize: wavs.studentWav.byteLength,
        contentSha256: wavs.studentSha256,
        capturedAt: new Date("2026-09-16T17:00:00.000Z"),
      });
      await registerSessionAudioArtifact({
        sessionId: IDS.session,
        participantRole: "TEACHER",
        source: "SYNTHETIC_FIXTURE",
        storageProvider: "LOCAL_FILESYSTEM",
        storageBucket: STORAGE_BUCKET,
        storageKey: "teacher.wav",
        container: "WAV",
        durationMs: wavs.teacherDurationMs,
        byteSize: wavs.teacherWav.byteLength,
        contentSha256: wavs.teacherSha256,
        capturedAt: new Date("2026-09-16T17:00:00.000Z"),
      });

      const engineConfig = resolveEngineConfig(wavs.directory);
      const { runCommand } = await import("@/lib/session-analysis/process-runner");
      const spawnCounts = { whisper: 0, llama: 0 };
      const runner: ProcessRunner = async (input) => {
        if (input.command === engineConfig.whisperBin) {
          spawnCounts.whisper += 1;
        }
        if (input.command === engineConfig.llamaBin) {
          spawnCounts.llama += 1;
        }
        const result = await runCommand(input);
        if (input.command === engineConfig.llamaBin) {
          await writeFile(
            path.join(wavs.directory, "llama-last-stdout.txt"),
            result.stdout,
            "utf8",
          );
        }
        return result;
      };

      const { createWhisperCppTranscriptionEngine } = await import(
        "@/lib/session-analysis/whisper-cpp"
      );
      const { createLlamaCppAnalysisEngine } = await import(
        "@/lib/session-analysis/llama-cpp"
      );
      const { createLocalFilesystemAudioStorage } = await import(
        "@/lib/session-analysis/local-filesystem-audio"
      );

      const transcription = createWhisperCppTranscriptionEngine({
        config: engineConfig,
        runner,
      });
      const analysis = createLlamaCppAnalysisEngine({
        config: engineConfig,
        runner,
      });
      const storage = createLocalFilesystemAudioStorage({
        root: wavs.directory,
      });

      const request = {
        sessionId: IDS.session,
        policy: REVIEW_FIXTURE_POLICY,
        transcription,
        analysis,
        storage,
        requestIdempotencyKey: IDEMPOTENCY_KEY,
      };

      const { SessionAnalysisEngineError } = await import(
        "@/lib/errors/session-analysis-errors"
      );

      let first;
      try {
        first = await analyzeCompletedSession(request);
      } catch (error) {
        if (
          !(error instanceof SessionAnalysisEngineError) ||
          error.code !== "ANALYSIS_OUTPUT_INVALID"
        ) {
          throw error;
        }
        await cleanupFixture();
        await seedSession();
        await registerSessionAudioArtifact({
          sessionId: IDS.session,
          participantRole: "STUDENT",
          source: "SYNTHETIC_FIXTURE",
          storageProvider: "LOCAL_FILESYSTEM",
          storageBucket: STORAGE_BUCKET,
          storageKey: "student.wav",
          container: "WAV",
          durationMs: wavs.studentDurationMs,
          byteSize: wavs.studentWav.byteLength,
          contentSha256: wavs.studentSha256,
          capturedAt: new Date("2026-09-16T17:00:00.000Z"),
        });
        await registerSessionAudioArtifact({
          sessionId: IDS.session,
          participantRole: "TEACHER",
          source: "SYNTHETIC_FIXTURE",
          storageProvider: "LOCAL_FILESYSTEM",
          storageBucket: STORAGE_BUCKET,
          storageKey: "teacher.wav",
          container: "WAV",
          durationMs: wavs.teacherDurationMs,
          byteSize: wavs.teacherWav.byteLength,
          contentSha256: wavs.teacherSha256,
          capturedAt: new Date("2026-09-16T17:00:00.000Z"),
        });
        first = await analyzeCompletedSession(request);
      }

      expect(first.status).toBe("SUCCEEDED");
      expect(first.runId).toBeTruthy();
      expect(spawnCounts.whisper).toBeGreaterThanOrEqual(2);
      expect(spawnCounts.whisper % 2).toBe(0);
      expect(spawnCounts.llama).toBeGreaterThanOrEqual(1);
      expect(analysis.identity).toEqual({
        engine: "llama.cpp",
        model: engineConfig.llamaModelId,
      });

      const persisted = await applicationPrisma.speakingSessionAnalysisRun.findUniqueOrThrow({
        where: { id: first.runId },
        include: {
          transcript: true,
          report: true,
          fluencyProfile: true,
          corrections: { orderBy: { rank: "asc" } },
          vocabularyObservations: {
            orderBy: { rank: "asc" },
            include: { alternatives: { orderBy: { rank: "asc" } } },
          },
          weakPoints: { orderBy: { rank: "asc" } },
          suggestions: { orderBy: { rank: "asc" } },
        },
      });

      expect(persisted.status).toBe("SUCCEEDED");
      expect(persisted.startedAt).toBeInstanceOf(Date);
      expect(persisted.finishedAt).toBeInstanceOf(Date);
      expect(persisted.leaseExpiresAt).toBeNull();
      expect(persisted.analysisEngine).toBe("llama.cpp");
      expect(persisted.analysisModel).toBe(engineConfig.llamaModelId);
      expect(persisted.transcriptionEngine).toBe("whisper.cpp");
      expect(persisted.transcriptionModel).toBe(engineConfig.whisperModelId);
      expect(persisted.transcript).not.toBeNull();
      expect(persisted.report).not.toBeNull();
      expect(persisted.fluencyProfile).not.toBeNull();
      expect(persisted.transcript?.segments).toEqual(expect.any(Array));
      expect(
        (persisted.transcript?.segments as unknown[]).length,
      ).toBeGreaterThan(0);
      expect(persisted.report?.summaryEn.length).toBeGreaterThan(0);
      expect(persisted.fluencyProfile?.studentWordCount).toBeGreaterThan(0);
      expect(persisted.corrections.length).toBeGreaterThan(0);
      expect(persisted.weakPoints.length).toBeGreaterThan(0);

      const countsAfterFirst = {
        runs: 1,
        transcripts: persisted.transcript ? 1 : 0,
        reports: persisted.report ? 1 : 0,
        fluency: persisted.fluencyProfile ? 1 : 0,
        corrections: persisted.corrections.length,
        vocabulary: persisted.vocabularyObservations.length,
        alternatives: persisted.vocabularyObservations.reduce(
          (sum, observation) => sum + observation.alternatives.length,
          0,
        ),
        weakPoints: persisted.weakPoints.length,
        suggestions: persisted.suggestions.length,
      };

      const whisperBeforeReplay = spawnCounts.whisper;
      const llamaBeforeReplay = spawnCounts.llama;

      const replay = await analyzeCompletedSession({
        sessionId: IDS.session,
        policy: REVIEW_FIXTURE_POLICY,
        transcription,
        analysis,
        storage,
        requestIdempotencyKey: IDEMPOTENCY_KEY,
      });

      expect(replay.runId).toBe(first.runId);
      expect(replay.status).toBe("SUCCEEDED");
      expect(spawnCounts.whisper).toBe(whisperBeforeReplay);
      expect(spawnCounts.llama).toBe(llamaBeforeReplay);

      const runCount = await applicationPrisma.speakingSessionAnalysisRun.count({
        where: { sessionId: IDS.session },
      });
      const childCounts = await Promise.all([
        applicationPrisma.speakingSessionTranscript.count({
          where: { runId: first.runId },
        }),
        applicationPrisma.speakingSessionAnalysisReport.count({
          where: { runId: first.runId },
        }),
        applicationPrisma.speakingSessionFluencyProfile.count({
          where: { runId: first.runId },
        }),
        applicationPrisma.speakingSessionCorrection.count({
          where: { runId: first.runId },
        }),
        applicationPrisma.speakingSessionVocabularyObservation.count({
          where: { runId: first.runId },
        }),
        applicationPrisma.speakingSessionVocabularyAlternative.count({
          where: {
            observation: { runId: first.runId },
          },
        }),
        applicationPrisma.speakingSessionWeakPoint.count({
          where: { runId: first.runId },
        }),
        applicationPrisma.speakingSessionSuggestion.count({
          where: { runId: first.runId },
        }),
      ]);

      expect(runCount).toBe(1);
      expect(childCounts).toEqual([
        countsAfterFirst.transcripts,
        countsAfterFirst.reports,
        countsAfterFirst.fluency,
        countsAfterFirst.corrections,
        countsAfterFirst.vocabulary,
        countsAfterFirst.alternatives,
        countsAfterFirst.weakPoints,
        countsAfterFirst.suggestions,
      ]);

      const receipt = {
            fixtureId: SYNTHETIC_CONVERSATION_FIXTURE_ID,
            fixtureSource: "tests/support/wave4-synthetic-conversation.ts",
            audioGenerator: "tests/support/wave4-synthetic-conversation-audio.ts",
            script: SYNTHETIC_CONVERSATION_SCRIPT,
            studentLines: SYNTHETIC_CONVERSATION_LINES.student,
            teacherLines: SYNTHETIC_CONVERSATION_LINES.teacher,
            wavDirectory: wavs.directory,
            studentWav: wavs.studentPath,
            teacherWav: wavs.teacherPath,
            studentSha256: wavs.studentSha256,
            teacherSha256: wavs.teacherSha256,
            studentDurationMs: wavs.studentDurationMs,
            teacherDurationMs: wavs.teacherDurationMs,
            runId: first.runId,
            status: persisted.status,
            analysisEngine: persisted.analysisEngine,
            analysisModel: persisted.analysisModel,
            transcriptionEngine: persisted.transcriptionEngine,
            transcriptionModel: persisted.transcriptionModel,
            spawnCounts,
            persistedRowCounts: countsAfterFirst,
            idempotency: {
              replayedRunId: replay.runId,
              sameRun: replay.runId === first.runId,
              whisperSpawnsUnchanged: spawnCounts.whisper === whisperBeforeReplay,
              llamaSpawnsUnchanged: spawnCounts.llama === llamaBeforeReplay,
              runCount,
              duplicateChildRows: false,
            },
          };
      await writeFile(RECEIPT_PATH, `${JSON.stringify(receipt, null, 2)}\n`, "utf8");
      // Keep the SUCCEEDED run in takineo_test for inspection; beforeAll
      // still resets these ids before a later retry.
      console.log(JSON.stringify(receipt, null, 2));
    },
    TEST_TIMEOUT_MS,
  );
});
