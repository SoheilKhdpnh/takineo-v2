"use client";

import { useTranslations } from "next-intl";
import { type FormEvent, useState } from "react";

import { Link } from "@/i18n/navigation";
import { authClient } from "@/lib/auth/auth-client";
import { authPrimaryButtonClassName } from "@/lib/ui/auth-styles";

export function ResetPasswordForm({
  token,
  tokenError,
}: {
  token: string | null;
  tokenError: boolean;
}) {
  const t = useTranslations("Auth");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(
    tokenError || !token ? t("resetPasswordInvalid") : null,
  );
  const [saved, setSaved] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (!token) {
      setError(t("resetPasswordInvalid"));
      return;
    }

    if (password.length < 8 || password.length > 128) {
      setError(t("resetPasswordTooShort"));
      return;
    }

    if (password !== confirmPassword) {
      setError(t("resetPasswordMismatch"));
      return;
    }

    setIsSubmitting(true);

    try {
      const result = await authClient.resetPassword({
        newPassword: password,
        token,
      });

      if (result.error) {
        setError(t("resetPasswordInvalid"));
        return;
      }

      setSaved(true);
    } catch {
      setError(t("networkError"));
    } finally {
      setIsSubmitting(false);
    }
  }

  if (saved) {
    return (
      <div className="w-full max-w-md">
        <h1 className="text-3xl font-semibold tracking-tight text-zinc-950">
          {t("resetPasswordTitle")}
        </h1>
        <p
          role="status"
          className="mt-6 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm leading-6 text-emerald-800"
        >
          {t("resetPasswordSuccess")}
        </p>
        <p className="mt-6 text-sm text-zinc-600">
          <Link
            href="/sign-in"
            className="font-medium text-[#9a3412] underline-offset-4 hover:underline"
          >
            {t("signIn")}
          </Link>
        </p>
      </div>
    );
  }

  return (
    <form className="w-full max-w-md space-y-5" onSubmit={handleSubmit}>
      <div>
        <h1 className="text-3xl font-semibold tracking-tight text-zinc-950">
          {t("resetPasswordTitle")}
        </h1>
        <p className="mt-3 text-sm leading-6 text-zinc-600">
          {t("resetPasswordDescription")}
        </p>
      </div>

      <label className="block space-y-2 text-sm font-medium text-zinc-900">
        {t("resetPasswordNew")}
        <input
          type="password"
          name="password"
          dir="ltr"
          autoComplete="new-password"
          required
          minLength={8}
          maxLength={128}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          className="w-full rounded-lg border border-[#e7e5e4] bg-white px-3 py-2.5 text-left text-[#1c1917] outline-none transition duration-200 focus:border-[#9a3412]"
        />
      </label>

      <label className="block space-y-2 text-sm font-medium text-zinc-900">
        {t("resetPasswordConfirm")}
        <input
          type="password"
          name="confirmPassword"
          dir="ltr"
          autoComplete="new-password"
          required
          minLength={8}
          maxLength={128}
          value={confirmPassword}
          onChange={(event) => setConfirmPassword(event.target.value)}
          className="w-full rounded-lg border border-[#e7e5e4] bg-white px-3 py-2.5 text-left text-[#1c1917] outline-none transition duration-200 focus:border-[#9a3412]"
        />
      </label>

      {error ? (
        <p role="alert" className="text-sm leading-6 text-red-700">
          {error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={isSubmitting || !token}
        className={`${authPrimaryButtonClassName} w-full`}
      >
        {isSubmitting ? t("resetPasswordSaving") : t("resetPasswordSubmit")}
      </button>
    </form>
  );
}
