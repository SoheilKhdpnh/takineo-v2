import { z } from "zod";

import { getUserAccessContext } from "@/lib/auth/access";
import { getApiSession } from "@/lib/auth/api-session";
import {
  SessionAnalysisForbiddenError,
  SessionAnalysisNotFoundError,
} from "@/lib/errors/session-analysis-errors";
import { hasTrustedRequestOrigin } from "@/lib/security/same-origin";
import { requireTeacherSession } from "@/lib/services/session-learning-report.service";
import { upsertSessionTeacherFeedback } from "@/lib/services/session-teacher-feedback.service";
import { liveSessionReadIdSchema } from "@/lib/validations/live-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const privateHeaders = { "Cache-Control": "private, no-store" };

const bodySchema = z.object({
  body: z.string().trim().min(1).max(4000),
  focusNextSession: z.string().trim().max(1000).nullable(),
}).strict();

type RouteContext = { params: Promise<{ sessionId: string }> };

function json(body: unknown, status: number) {
  return Response.json(body, { status, headers: privateHeaders });
}

export async function PUT(request: Request, context: RouteContext) {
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
  const parsedBody = bodySchema.safeParse(await request.json().catch(() => null));

  if (!parsedSessionId.success || !parsedBody.success) {
    return json({ error: "INVALID_REQUEST" }, 400);
  }

  try {
    await requireTeacherSession({
      actorUserId: session.user.id,
      sessionId: parsedSessionId.data,
    });
    const saved = await upsertSessionTeacherFeedback({
      sessionId: parsedSessionId.data,
      authorUserId: session.user.id,
      body: parsedBody.data.body,
      focusNextSession: parsedBody.data.focusNextSession,
    });

    return json({ id: saved.id, released: true }, 200);
  } catch (error) {
    if (error instanceof SessionAnalysisForbiddenError) {
      return json({ error: "REPORT_FORBIDDEN" }, 403);
    }
    if (error instanceof SessionAnalysisNotFoundError) {
      return json({ error: "REPORT_NOT_FOUND" }, 404);
    }
    throw error;
  }
}
