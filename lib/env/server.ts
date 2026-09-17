import "server-only";

import { z } from "zod";

import { SITE_URL } from "@/lib/site";

const postgresUrlSchema = z
  .string()
  .min(1, "DATABASE_URL is required")
  .refine(
    (value) =>
      value.startsWith("postgresql://") ||
      value.startsWith("postgres://"),
    {
      message: "DATABASE_URL must be a PostgreSQL URL",
    },
  );

const serverEnvironmentSchema = z.object({
  DATABASE_URL: postgresUrlSchema,

  BETTER_AUTH_URL: z
    .string()
    .url("BETTER_AUTH_URL must be a valid URL"),

  BETTER_AUTH_SECRET: z
    .string()
    .min(
      32,
      "BETTER_AUTH_SECRET must contain at least 32 characters",
    ),
});

// Prefer an explicit BETTER_AUTH_URL. Production Talkinu must use
// talkinu.com even if Netlify's platform `URL` is still the
// *.netlify.app identity. Deploy previews keep URL / DEPLOY_PRIME_URL.
const resolvedBetterAuthUrl =
  process.env.BETTER_AUTH_URL ??
  (process.env.CONTEXT === "production" ? SITE_URL : undefined) ??
  process.env.URL ??
  process.env.DEPLOY_PRIME_URL;

const parsedEnvironment =
  serverEnvironmentSchema.safeParse({
    DATABASE_URL: process.env.DATABASE_URL,
    BETTER_AUTH_URL: resolvedBetterAuthUrl,
    BETTER_AUTH_SECRET:
      process.env.BETTER_AUTH_SECRET,
  });

if (!parsedEnvironment.success) {
  console.error(
    "Invalid server environment variables:",
    parsedEnvironment.error.flatten().fieldErrors,
  );

  throw new Error(
    "Invalid server environment configuration",
  );
}

export const serverEnv = parsedEnvironment.data;