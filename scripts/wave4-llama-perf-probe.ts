/**
 * Operator probe: split llama-cli wall clock into load vs generation.
 * Weights stay on D:. Not a unit test.
 *
 *   node --conditions=react-server --import tsx scripts/wave4-llama-perf-probe.ts
 */
import { readFile, writeFile } from "node:fs/promises";

import {
  type EngineTrackTranscript,
} from "@/lib/domain/session-analysis";
import {
  ANALYSIS_SYSTEM_PROMPT,
  buildAnalysisUserPrompt,
  renderQwenChatPrompt,
} from "@/lib/session-analysis/analysis-prompt";
import { runCommand } from "@/lib/session-analysis/process-runner";

const TRACKS_JSON = "D:\\takineo-models\\audio\\tracks.json";
const PROMPT_FILE = "D:\\takineo-models\\audio\\analysis-prompt.txt";
const LOG_FILE = "D:\\takineo-models\\audio\\llama-perf.log";

const mode = process.argv[2] ?? "one-token";

function extraArgs(): string[] {
  if (mode === "one-token") {
    return ["-n", "1", "--no-warmup"];
  }
  if (mode === "full") {
    return ["-n", "900"];
  }
  throw new Error(`Unknown mode ${mode}. Use one-token or full.`);
}

async function main() {
  const tracks = JSON.parse(await readFile(TRACKS_JSON, "utf8")) as EngineTrackTranscript[];
  const prompt = renderQwenChatPrompt(
    ANALYSIS_SYSTEM_PROMPT,
    buildAnalysisUserPrompt({ tracks, declaredStudentLevel: "A2" }),
  );
  await writeFile(PROMPT_FILE, prompt, "utf8");

  const args = [
    "-m",
    "D:\\takineo-models\\qwen2.5-7b-instruct-q4_k_m\\qwen2.5-7b-instruct-q4_k_m-00001-of-00002.gguf",
    "-c",
    "4096",
    "-ngl",
    "0",
    "--temp",
    "0.1",
    "--simple-io",
    "-st",
    "--no-display-prompt",
    "--show-timings",
    "--perf",
    "--log-timestamps",
    "--log-file",
    LOG_FILE,
    "-f",
    PROMPT_FILE,
    ...extraArgs(),
  ];

  console.log(`=== mode ${mode} promptChars=${prompt.length} ===`);
  const started = Date.now();
  const result = await runCommand({
    command: "D:\\takineo-models\\bin\\llama\\llama-cli.exe",
    args,
    timeoutMs: 1_200_000,
  });
  const wallMs = Date.now() - started;
  const combined = `${result.stderr}\n${result.stdout}`;
  const log = await readFile(LOG_FILE, "utf8").catch(() => "");
  const text = `${combined}\n${log}`;

  const lines = text
    .split(/\r?\n/)
    .filter((line) =>
      /load time|prompt eval time|eval time|total time|tokens per second|sampling time|warmup/i.test(
        line,
      ),
    );

  console.log(`=== wallMs=${wallMs} exit=${result.exitCode} ===`);
  console.log(lines.join("\n") || "(no timing lines found)");
  console.log("=== stdout tail ===");
  console.log(result.stdout.slice(-800));
}

await main();
