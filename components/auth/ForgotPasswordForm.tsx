"use client";

import { useLocale, useTranslations } from "next-intl";
import { type FormEvent, useId, useState } from "react";

import { Link } from "@/i18n/navigation";
import { authPrimaryButtonClassName } from "@/lib/ui/auth-styles";

export function ForgotPasswordForm() {
  const t = useTranslations("Auth");
  const locale = useLocale();
  const errorId = useId();
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const trimmed = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setError(t("forgotPasswordEmailInvalid"));
      return;
    }

    setIsSubmitting(true);

    try {
      const response = await fetch("/api/password-reset/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: trimmed,
          locale: locale === "en" ? "en" : "fa",
        }),
      });

      if (!response.ok) {
        setError(t("forgotPasswordSendFailed"));
        return;
      }

      setSent(true);
    } catch {
      setError(t("networkError"));
    } finally {
      setIsSubmitting(false);
    }
  }

  if (sent) {
    return (
      <div className="w-full max-w-md">
        <h1 className="text-3xl font-semibold tracking-tight text-zinc-950">
          {t("forgotPasswordTitle")}
        </h1>
        <p
          role="status"
          className="mt-6 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm leading-6 text-emerald-800"
        >
          {t("forgotPasswordSent")}
        </p>
        <p className="mt-6 text-sm text-zinc-600">
          <Link
            href="/sign-in"
            className="font-medium text-[#9a3412] underline-offset-4 hover:underline"
          >
            {t("backToSignIn")}
          </Link>
        </p>
      </div>
    );
  }

  return (
    <form className="w-full max-w-md space-y-5" onSubmit={handleSubmit}>
      <div>
        <h1 className="text-3xl font-semibold tracking-tight text-zinc-950">
          {t("forgotPasswordTitle")}
        </h1>
        <p className="mt-3 text-sm leading-6 text-zinc-600">
          {t("forgotPasswordDescription")}
        </p>
      </div>

      <label className="block space-y-2 text-sm font-medium text-zinc-900">
        {t("email")}
        <input
          type="email"
          name="email"
          dir="ltr"
          autoComplete="email"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          className="w-full rounded-lg border border-[#e7e5e4] bg-white px-3 py-2.5 text-left text-[#1c1917] outline-none transition duration-200 focus:border-[#9a3412]"
        />
      </label>

      {error ? (
        <p id={errorId} role="alert" className="text-sm leading-6 text-red-700">
          {error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={isSubmitting}
        className={`${authPrimaryButtonClassName} w-full`}
      >
        {isSubmitting ? t("forgotPasswordSending") : t("forgotPasswordSubmit")}
      </button>

      <p className="text-sm text-zinc-600">
        <Link
          href="/sign-in"
          className="font-medium text-[#9a3412] underline-offset-4 hover:underline"
        >
          {t("backToSignIn")}
        </Link>
      </p>
    </form>
  );
}
