/**
 * One-off operator probe for a mixed conversation WAV already transcribed
 * by whisper-cli. Not a product path: Wave 4 does not diarize mixed audio.
 */
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

import { assembleSessionAnalysis } from "@/lib/domain/session-analysis";
import { REVIEW_FIXTURE_POLICY } from "@/lib/session-analysis/fixture";
import { createLlamaCppAnalysisEngine } from "@/lib/session-analysis/llama-cpp";
import { parseAnalysisEngineOutput } from "@/lib/session-analysis/analysis-output";
import { extractJsonObject } from "@/lib/session-analysis/json-extract";
import { parseWhisperTranscript } from "@/lib/session-analysis/whisper-cpp";
import { runCommand } from "@/lib/session-analysis/process-runner";

const TRANSCRIPT_JSON = "D:\\takineo-models\\audio\\test-transcript.json";
const RESULT_JSON = "D:\\takineo-models\\audio\\test-wav-analysis.json";
const LLAMA_STDOUT = "D:\\takineo-models\\audio\\test-llama-stdout.txt";
const AUDIO_MS = 590_920;

function sha256Hex(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

const raw = await readFile(TRANSCRIPT_JSON, "utf8");
const segments = parseWhisperTranscript(raw);
const tracks = [
  {
    participantRole: "STUDENT" as const,
    language: "en",
    segments,
    source: {
      participantRole: "STUDENT" as const,
      contentSha256: sha256Hex(raw),
      engine: "whisper.cpp",
      model: "large-v3-turbo",
      paramsHash: "operator-mixed-wav",
    },
  },
];

const analysis = createLlamaCppAnalysisEngine({
  config: {
    llamaBin: "D:\\takineo-models\\bin\\llama\\llama-cli.exe",
    llamaModelPath:
      "D:\\takineo-models\\qwen2.5-7b-instruct-q4_k_m\\qwen2.5-7b-instruct-q4_k_m-00001-of-00002.gguf",
    llamaModelId: "Qwen2.5-7B-Instruct-Q4_K_M",
    llamaTimeoutMs: 1_800_000,
    llamaNCtx: 8192,
    llamaNGpuLayers: 0,
    llamaNPredict: 1800,
    llamaTemperature: 0.1,
  },
  runner: async (input) => {
    const result = await runCommand(input);
    await writeFile(LLAMA_STDOUT, result.stdout, "utf8");
    await writeFile(
      "D:\\takineo-models\\audio\\test-llama-stderr.txt",
      result.stderr,
      "utf8",
    );
    return result;
  },
});

console.log("segments", segments.length);
console.log("student words", segments.map((s) => s.text).join(" ").split(/\s+/).length);

let engine;
try {
  engine = await analysis.analyze({
    contentSha256: tracks[0].source.contentSha256,
    tracks,
    declaredStudentLevel: null,
  });
} catch (error) {
  const stdout = await readFile(LLAMA_STDOUT, "utf8").catch(() => "");
  console.error("llama stdout head", stdout.slice(0, 1500));
  console.error("llama stdout tail", stdout.slice(-1500));
  try {
    engine = parseAnalysisEngineOutput(extractJsonObject(stdout));
    console.error("recovered JSON after adapter error");
  } catch {
    throw error;
  }
}

const assembled = assembleSessionAnalysis({
  tracks,
  engine,
  policy: REVIEW_FIXTURE_POLICY,
  declaredStudentLevel: null,
  teacherAudioPresent: false,
  studentAudioDurationMs: AUDIO_MS,
});

const result = {
  sourceWav: "D:\\test.wav",
  durationMs: AUDIO_MS,
  note: "Mixed stereo conversation downmixed to mono. No speaker split; all speech labeled STUDENT.",
  transcriptPreview: assembled.transcript.segments.map((segment) => ({
    index: segment.index,
    startMs: segment.startMs,
    endMs: segment.endMs,
    text: segment.text,
  })),
  degradations: assembled.degradations,
  overallLevelEstimate: assembled.overallLevelEstimate,
  resolvedStudentLevel: assembled.resolvedStudentLevel,
  summaryEn: assembled.summaryEn,
  summaryFa: assembled.summaryFa,
  fluency: {
    studentWordCount: assembled.fluency.studentWordCount,
    studentWordsPerMinute: assembled.fluency.studentWordsPerMinute,
    pauseCount: assembled.fluency.pauseCount,
    fillerWordCount: assembled.fluency.fillerWordCount,
    narrativeFeedbackEn: assembled.fluency.narrativeFeedbackEn,
  },
  corrections: assembled.corrections.map((item) => ({
    rank: item.rank,
    type: item.type,
    subtype: item.subtype,
    originalText: item.originalText,
    correctedText: item.correctedText,
    explanation: item.explanation,
  })),
  weakPoints: assembled.weakPoints,
  vocabulary: assembled.vocabulary.map((item) => ({
    headword: item.headword,
    status: item.status,
    occurrenceCount: item.occurrenceCount,
    alternatives: item.alternatives.map((alt) => alt.suggestion),
  })),
  suggestions: assembled.suggestions.map((item) => ({
    priority: item.priority,
    kind: item.kind,
    focus: item.focus,
    activity: item.activity,
  })),
  engineRaw: engine,
};

await writeFile(RESULT_JSON, `${JSON.stringify(result, null, 2)}\n`, "utf8");
console.log("wrote", RESULT_JSON);
console.log(
  JSON.stringify(
    {
      degradations: result.degradations,
      overallLevelEstimate: result.overallLevelEstimate,
      summaryEn: result.summaryEn,
      correctionCount: result.corrections.length,
      weakPoints: result.weakPoints,
      suggestions: result.suggestions,
      corrections: result.corrections,
    },
    null,
    2,
  ),
);
