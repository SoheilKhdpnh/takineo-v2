import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { SYNTHETIC_CONVERSATION_LINES } from "./wave4-synthetic-conversation";

const execFileAsync = promisify(execFile);
const SAMPLE_RATE = 16_000;
const PRE_STUDENT_SILENCE_MS = 2_000;
const BETWEEN_UTTERANCE_SILENCE_MS = 2_500;

export type SyntheticConversationWavs = {
  directory: string;
  studentPath: string;
  teacherPath: string;
  studentWav: Buffer;
  teacherWav: Buffer;
  studentSha256: string;
  teacherSha256: string;
  studentDurationMs: number;
  teacherDurationMs: number;
};

function sha256Hex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function pcmSilence(durationMs: number): Buffer {
  const samples = Math.round((durationMs / 1000) * SAMPLE_RATE);
  return Buffer.alloc(samples * 2);
}

function encodeWav(pcm: Buffer): Buffer {
  const buffer = Buffer.alloc(44 + pcm.length);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + pcm.length, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(SAMPLE_RATE, 24);
  buffer.writeUInt32LE(SAMPLE_RATE * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(pcm.length, 40);
  pcm.copy(buffer, 44);
  return buffer;
}

function wavDurationMs(wav: Buffer): number {
  const pcm = extractPcm(wav);
  return Math.round((pcm.length / (SAMPLE_RATE * 2)) * 1000);
}

function extractPcm(wav: Buffer): Buffer {
  let offset = 12;
  while (offset + 8 <= wav.length) {
    const chunkId = wav.subarray(offset, offset + 4).toString("ascii");
    const chunkSize = wav.readUInt32LE(offset + 4);
    const dataStart = offset + 8;
    if (chunkId === "data") {
      return wav.subarray(dataStart, dataStart + chunkSize);
    }
    offset = dataStart + chunkSize + (chunkSize % 2);
  }
  throw new Error("WAV data chunk was not found.");
}

function powershellLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

async function speakUtterance(text: string, wavPath: string) {
  const scriptPath = `${wavPath}.ps1`;
  const script = `
Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(${SAMPLE_RATE}, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
$synth.SetOutputToWaveFile(${powershellLiteral(wavPath)}, $format)
$synth.Speak(${powershellLiteral(text)})
$synth.Dispose()
`;
  await writeFile(scriptPath, script, "utf8");
  try {
    await execFileAsync("powershell.exe", [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      scriptPath,
    ]);
  } finally {
    await rm(scriptPath, { force: true });
  }
}

function concatPcm(parts: Buffer[]): Buffer {
  return Buffer.concat(parts);
}

export async function generateSyntheticConversationWavs(): Promise<SyntheticConversationWavs> {
  if (process.platform !== "win32") {
    throw new Error(
      "Synthetic conversation WAV generation uses Windows SAPI and is workstation-only.",
    );
  }

  const directory = await mkdtemp(path.join(tmpdir(), "takineo-wave4-synthetic-"));
  const uttered = {
    teacher1: path.join(directory, "teacher-1.wav"),
    teacher2: path.join(directory, "teacher-2.wav"),
    student1: path.join(directory, "student-1.wav"),
    student2: path.join(directory, "student-2.wav"),
  };

  await speakUtterance(SYNTHETIC_CONVERSATION_LINES.teacher[0], uttered.teacher1);
  await speakUtterance(SYNTHETIC_CONVERSATION_LINES.teacher[1], uttered.teacher2);
  await speakUtterance(SYNTHETIC_CONVERSATION_LINES.student[0], uttered.student1);
  await speakUtterance(SYNTHETIC_CONVERSATION_LINES.student[1], uttered.student2);

  const { readFile } = await import("node:fs/promises");
  const teacher1 = extractPcm(await readFile(uttered.teacher1));
  const teacher2 = extractPcm(await readFile(uttered.teacher2));
  const student1 = extractPcm(await readFile(uttered.student1));
  const student2 = extractPcm(await readFile(uttered.student2));
  const gap = pcmSilence(BETWEEN_UTTERANCE_SILENCE_MS);

  const teacherWav = encodeWav(concatPcm([teacher1, gap, teacher2]));
  const studentWav = encodeWav(
    concatPcm([pcmSilence(PRE_STUDENT_SILENCE_MS), student1, gap, student2]),
  );

  const studentPath = path.join(directory, "student.wav");
  const teacherPath = path.join(directory, "teacher.wav");
  await writeFile(studentPath, studentWav);
  await writeFile(teacherPath, teacherWav);

  return {
    directory,
    studentPath,
    teacherPath,
    studentWav,
    teacherWav,
    studentSha256: sha256Hex(studentWav),
    teacherSha256: sha256Hex(teacherWav),
    studentDurationMs: wavDurationMs(studentWav),
    teacherDurationMs: wavDurationMs(teacherWav),
  };
}
