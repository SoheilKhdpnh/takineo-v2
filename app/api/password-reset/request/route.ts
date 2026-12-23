import { z } from "zod";

import { auth } from "@/lib/auth/auth";
import { hasGmailSmtpConfiguration } from "@/lib/providers/gmail-smtp";
import { hasTrustedRequestOrigin } from "@/lib/security/same-origin";

export const runtime = "nodejs";

const requestSchema = z.object({
  email: z.string().trim().email().max(254),
  locale: z.enum(["fa", "en"]),
});

export async function POST(request: Request) {
  if (!hasTrustedRequestOrigin(request)) {
    return Response.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "INVALID_REQUEST" }, { status: 400 });
  }

  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "INVALID_REQUEST" }, { status: 400 });
  }

  if (!hasGmailSmtpConfiguration()) {
    return Response.json(
      { error: "PASSWORD_RESET_NOT_CONFIGURED" },
      { status: 503 },
    );
  }

  await auth.api.requestPasswordReset({
    body: {
      email: parsed.data.email,
      redirectTo: `/${parsed.data.locale}/reset-password`,
    },
    headers: request.headers,
  });

  return Response.json({ status: true });
}
