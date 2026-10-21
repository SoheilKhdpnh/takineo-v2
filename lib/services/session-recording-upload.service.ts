import "server-only";

import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { prisma } from "@/lib/db/prisma";
import {
  SessionAnalysisForbiddenError,
  SessionAnalysisNotFoundError,
} from "@/lib/errors/session-analysis-errors";
import {
  recordingContainerForMime,
  resolveSessionRecordingRole,
  SESSION_RECORDING_MAX_BYTES,
  sessionRecordingObjectKey,
} from "@/lib/session-analysis/recording-upload";
import { registerSessionAudioArtifact } from "@/lib/services/session-analysis.service";

export class SessionRecordingStorageError extends Error {
  constructor() {
    super("Session recording storage is not configured.");
    this.name = "SessionRecordingStorageError";
  }
}

export class SessionRecordingRejectedError extends Error {
  constructor(public readonly code: "TOO_LARGE" | "UNSUPPORTED_TYPE" | "EMPTY" | "CANCELLED") {
    super(`Session recording was rejected: ${code}.`);
    this.name = "SessionRecordingRejectedError";
  }
}

function recordingStorageRoot(): string {
  const root = process.env["SESSION_ANALYSIS_AUDIO_ROOT"]?.trim();

  if (!root) {
    throw new SessionRecordingStorageError();
  }

  return root;
}

export async function storeParticipantSessionRecording(input: {
  actorUserId: string;
  sessionId: string;
  bytes: Uint8Array;
  mimeType: string;
  durationMs: number;
  capturedAt: Date;
}) {
  if (input.bytes.byteLength === 0) {
    throw new SessionRecordingRejectedError("EMPTY");
  }

  if (input.bytes.byteLength > SESSION_RECORDING_MAX_BYTES) {
    throw new SessionRecordingRejectedError("TOO_LARGE");
  }

  const container = recordingContainerForMime(input.mimeType);

  if (!container) {
    throw new SessionRecordingRejectedError("UNSUPPORTED_TYPE");
  }

  if (!Number.isInteger(input.durationMs) || input.durationMs <= 0) {
    throw new SessionRecordingRejectedError("UNSUPPORTED_TYPE");
  }

  const session = await prisma.speakingSession.findUnique({
    where: { id: input.sessionId },
    select: {
      id: true,
      status: true,
      studentUserId: true,
      teacherProfile: { select: { userId: true } },
    },
  });

  if (!session) {
    throw new SessionAnalysisNotFoundError();
  }

  if (session.status === "CANCELLED") {
    throw new SessionRecordingRejectedError("CANCELLED");
  }

  const role = resolveSessionRecordingRole({
    actorUserId: input.actorUserId,
    studentUserId: session.studentUserId,
    teacherUserId: session.teacherProfile.userId,
  });

  if (!role) {
    throw new SessionAnalysisForbiddenError();
  }

  const contentSha256 = createHash("sha256").update(input.bytes).digest("hex");
  const storageKey = sessionRecordingObjectKey({
    sessionId: session.id,
    role,
    contentSha256,
    container,
  });
  const root = recordingStorageRoot();
  const objectPath = path.resolve(root, "session-audio", ...storageKey.split("/"));
  const relative = path.relative(path.resolve(root), objectPath);

  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new SessionRecordingStorageError();
  }

  await mkdir(path.dirname(objectPath), { recursive: true });
  await writeFile(objectPath, input.bytes);

  return registerSessionAudioArtifact({
    sessionId: session.id,
    participantRole: role,
    source: "OPERATOR_UPLOAD",
    storageProvider: "LOCAL_FILESYSTEM",
    storageBucket: "session-audio",
    storageKey,
    container,
    durationMs: input.durationMs,
    byteSize: input.bytes.byteLength,
    contentSha256,
    capturedAt: input.capturedAt,
  });
}
