export const SESSION_RECORDING_MAX_BYTES = 32 * 1024 * 1024;

export type SessionRecordingContainer = "OGG" | "MP4" | "WEBM";

export function recordingContainerForMime(
  mimeType: string,
): SessionRecordingContainer | null {
  const normalized = mimeType.toLowerCase();

  if (normalized.includes("webm")) {
    return "WEBM";
  }

  if (normalized.includes("ogg")) {
    return "OGG";
  }

  if (normalized.includes("mp4")) {
    return "MP4";
  }

  return null;
}

export function resolveSessionRecordingRole(input: {
  actorUserId: string;
  studentUserId: string;
  teacherUserId: string;
}): "STUDENT" | "TEACHER" | null {
  if (input.actorUserId === input.studentUserId) {
    return "STUDENT";
  }

  if (input.actorUserId === input.teacherUserId) {
    return "TEACHER";
  }

  return null;
}

export function sessionRecordingObjectKey(input: {
  sessionId: string;
  role: "STUDENT" | "TEACHER";
  contentSha256: string;
  container: SessionRecordingContainer;
}): string {
  const extension = input.container.toLowerCase();

  return `${input.sessionId}/${input.role.toLowerCase()}-${input.contentSha256}.${extension}`;
}
