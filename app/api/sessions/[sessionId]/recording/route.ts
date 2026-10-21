import { getUserAccessContext } from "@/lib/auth/access";
import { getApiSession } from "@/lib/auth/api-session";
import {
  SessionAnalysisForbiddenError,
  SessionAnalysisNotFoundError,
} from "@/lib/errors/session-analysis-errors";
import { hasTrustedRequestOrigin } from "@/lib/security/same-origin";
import { liveSessionReadIdSchema } from "@/lib/validations/live-session";
import {
  SessionRecordingRejectedError,
  SessionRecordingStorageError,
  storeParticipantSessionRecording,
} from "@/lib/services/session-recording-upload.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const privateHeaders = { "Cache-Control": "private, no-store" };

type RouteContext = {
  params: Promise<{ sessionId: string }>;
};

function json(body: unknown, status: number) {
  return Response.json(body, { status, headers: privateHeaders });
}

export async function POST(request: Request, context: RouteContext) {
  if (!hasTrustedRequestOrigin(request)) {
    return json({ error: "UNTRUSTED_ORIGIN" }, 403);
  }

  const session = await getApiSession(request);

  if (!session) {
    return json({ error: "UNAUTHORIZED" }, 401);
  }

  const access = await getUserAccessContext(session.user.id);

  if (!access || access.accountStatus !== "ACTIVE") {
    return json({ error: "UNAUTHORIZED" }, 401);
  }

  const { sessionId } = await context.params;
  const parsedSessionId = liveSessionReadIdSchema.safeParse(sessionId);

  if (!parsedSessionId.success) {
    return json({ error: "INVALID_REQUEST" }, 400);
  }

  let form: FormData;

  try {
    form = await request.formData();
  } catch {
    return json({ error: "INVALID_REQUEST" }, 400);
  }

  const file = form.get("file");
  const durationRaw = form.get("durationMs");
  const durationMs = typeof durationRaw === "string" ? Number(durationRaw) : Number.NaN;

  if (!(file instanceof File) || !Number.isInteger(durationMs)) {
    return json({ error: "INVALID_REQUEST" }, 400);
  }

  try {
    const saved = await storeParticipantSessionRecording({
      actorUserId: session.user.id,
      sessionId: parsedSessionId.data,
      bytes: new Uint8Array(await file.arrayBuffer()),
      mimeType: file.type || "application/octet-stream",
      durationMs,
      capturedAt: new Date(),
    });

    return json(
      {
        artifactId: saved.id,
        participantRole: saved.participantRole,
      },
      201,
    );
  } catch (error) {
    if (error instanceof SessionAnalysisForbiddenError) {
      return json({ error: "RECORDING_FORBIDDEN" }, 403);
    }

    if (error instanceof SessionAnalysisNotFoundError) {
      return json({ error: "RECORDING_NOT_FOUND" }, 404);
    }

    if (error instanceof SessionRecordingStorageError) {
      return json({ error: "RECORDING_STORAGE_UNAVAILABLE" }, 503);
    }

    if (error instanceof SessionRecordingRejectedError) {
      return json({ error: `RECORDING_${error.code}` }, 422);
    }

    throw error;
  }
}
