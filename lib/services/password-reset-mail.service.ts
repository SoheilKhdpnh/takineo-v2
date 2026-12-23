import "server-only";

import { isPasswordResetDeliveryUrl, isDeliverableAccountEmail } from "@/lib/domain/password-reset-link";
import { PasswordResetLinkRejectedError } from "@/lib/errors/password-reset-errors";
import { serverEnv } from "@/lib/env/server";
import { sendGmailTextMessage } from "@/lib/providers/gmail-smtp";

const RESET_SUBJECT = "Talkinu password reset / بازیابی رمز عبور تاکینو";

function resetMessage(url: string) {
  return [
    "Someone asked to reset the Talkinu password for this email.",
    "The link expires in one hour. If you did not ask, ignore this message.",
    url,
    "",
    "درخواست بازیابی رمز عبور تاکینو برای این ایمیل ثبت شده است.",
    "این پیوند تا یک ساعت معتبر است. اگر شما درخواست نداده‌اید، این نامه را نادیده بگیرید.",
    url,
  ].join("\n");
}

export async function deliverPasswordResetEmail(input: {
  email: string;
  url: string;
}) {
  if (!isDeliverableAccountEmail(input.email)) {
    return;
  }

  if (!isPasswordResetDeliveryUrl(input.url, serverEnv.BETTER_AUTH_URL)) {
    throw new PasswordResetLinkRejectedError();
  }

  await sendGmailTextMessage({
    to: input.email,
    subject: RESET_SUBJECT,
    text: resetMessage(input.url),
  });
}
