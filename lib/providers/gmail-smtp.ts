import "server-only";

import nodemailer from "nodemailer";
import { z } from "zod";

import {
  PasswordResetDeliveryError,
  PasswordResetNotConfiguredError,
} from "@/lib/errors/password-reset-errors";

const gmailSmtpSchema = z.object({
  user: z.string().trim().email(),
  appPassword: z.string().trim().min(8),
});

function readGmailSmtpConfig() {
  return gmailSmtpSchema.safeParse({
    user: process.env["PASSWORD_RESET_SMTP_USER"],
    appPassword: process.env["PASSWORD_RESET_SMTP_APP_PASSWORD"]?.replace(
      /\s+/g,
      "",
    ),
  });
}

export function hasGmailSmtpConfiguration() {
  return readGmailSmtpConfig().success;
}

export async function sendGmailTextMessage(input: {
  to: string;
  subject: string;
  text: string;
}) {
  const parsed = readGmailSmtpConfig();

  if (!parsed.success) {
    throw new PasswordResetNotConfiguredError();
  }

  const transport = nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 587,
    secure: false,
    requireTLS: true,
    auth: {
      user: parsed.data.user,
      pass: parsed.data.appPassword,
    },
  });

  try {
    await transport.sendMail({
      from: `Talkinu <${parsed.data.user}>`,
      to: input.to,
      subject: input.subject,
      text: input.text,
    });
  } catch {
    throw new PasswordResetDeliveryError();
  }
}
