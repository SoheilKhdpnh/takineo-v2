import { describe, expect, it, vi } from "vitest";

import { uploadSessionMicrophone } from "@/components/live-session/session-recording";
import {
  recordingContainerForMime,
  resolveSessionRecordingRole,
  sessionRecordingObjectKey,
} from "@/lib/session-analysis/recording-upload";

describe("session microphone upload", () => {
  it("maps browser recording types onto stored containers", () => {
    expect(recordingContainerForMime("audio/webm;codecs=opus")).toBe("WEBM");
    expect(recordingContainerForMime("audio/ogg")).toBe("OGG");
    expect(recordingContainerForMime("audio/mp4")).toBe("MP4");
    expect(recordingContainerForMime("audio/wav")).toBeNull();
  });

  it("accepts only the student or teacher of the session", () => {
    expect(
      resolveSessionRecordingRole({
        actorUserId: "student",
        studentUserId: "student",
        teacherUserId: "teacher",
      }),
    ).toBe("STUDENT");
    expect(
      resolveSessionRecordingRole({
        actorUserId: "teacher",
        studentUserId: "student",
        teacherUserId: "teacher",
      }),
    ).toBe("TEACHER");
    expect(
      resolveSessionRecordingRole({
        actorUserId: "other",
        studentUserId: "student",
        teacherUserId: "teacher",
      }),
    ).toBeNull();
  });

  it("builds a storage key that stays inside the session folder", () => {
    const sha = "a".repeat(64);

    expect(
      sessionRecordingObjectKey({
        sessionId: "session-1",
        role: "STUDENT",
        contentSha256: sha,
        container: "WEBM",
      }),
    ).toBe(`session-1/student-${sha}.webm`);
  });

  it("posts the microphone blob to the session recording route", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      uploadSessionMicrophone({
        sessionId: "session 1",
        blob: new Blob(["audio"]),
        mimeType: "audio/webm",
        durationMs: 1500,
      }),
    ).resolves.toBe("sent");

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/sessions/session%201/recording",
      expect.objectContaining({ method: "POST", credentials: "same-origin" }),
    );
  });
});
