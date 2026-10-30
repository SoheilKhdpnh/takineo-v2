"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";

export function TeacherFeedbackForm({
  sessionId,
  initialBody,
  initialFocus,
}: {
  sessionId: string;
  initialBody: string;
  initialFocus: string;
}) {
  const t = useTranslations("LessonReport");
  const [body, setBody] = useState(initialBody);
  const [focus, setFocus] = useState(initialFocus);
  const [state, setState] = useState<"idle" | "saving" | "saved" | "error">("idle");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setState("saving");
    try {
      const response = await fetch(
        `/api/sessions/${encodeURIComponent(sessionId)}/teacher-feedback`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({
            body,
            focusNextSession: focus.trim() ? focus.trim() : null,
          }),
        },
      );
      setState(response.ok ? "saved" : "error");
    } catch {
      setState("error");
    }
  }

  return (
    <form onSubmit={submit} className="mt-4 space-y-3">
      <label className="block text-sm font-medium text-zinc-800">
        {t("teacherNote")}
        <textarea
          value={body}
          onChange={(event) => setBody(event.target.value)}
          required
          maxLength={4000}
          rows={4}
          className="mt-1 w-full rounded-md border border-[#e7e5e4] px-3 py-2 text-sm"
        />
      </label>
      <label className="block text-sm font-medium text-zinc-800">
        {t("focusNext")}
        <input
          value={focus}
          onChange={(event) => setFocus(event.target.value)}
          maxLength={1000}
          className="mt-1 w-full rounded-md border border-[#e7e5e4] px-3 py-2 text-sm"
        />
      </label>
      <button
        type="submit"
        disabled={state === "saving"}
        className="inline-flex min-h-11 items-center rounded-md bg-primary px-4 text-sm font-semibold text-white"
      >
        {state === "saving" ? t("sending") : t("sendToStudent")}
      </button>
      {state === "saved" ? (
        <p className="text-sm text-primary" role="status">{t("sent")}</p>
      ) : null}
      {state === "error" ? (
        <p className="text-sm text-red-700" role="alert">{t("sendFailed")}</p>
      ) : null}
    </form>
  );
}
