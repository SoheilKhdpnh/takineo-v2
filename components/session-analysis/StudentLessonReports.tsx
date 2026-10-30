import { getTranslations } from "next-intl/server";

import { listStudentLessonReports } from "@/lib/services/session-learning-report.service";

export async function StudentLessonReports({
  studentUserId,
  locale,
}: {
  studentUserId: string;
  locale: string;
}) {
  const t = await getTranslations({ locale, namespace: "LessonReport" });
  const reports = await listStudentLessonReports(studentUserId);

  return (
    <section id="lesson-reports" className="mt-6 scroll-mt-24">
      <div className="rounded-2xl border border-[#e7e5e4] bg-white p-5 sm:p-6">
        <h2 className="text-lg font-semibold text-zinc-950">{t("studentTitle")}</h2>
        <p className="mt-2 text-sm leading-7 text-zinc-600">{t("studentDescription")}</p>
        {reports.length === 0 ? (
          <p className="mt-4 text-sm text-zinc-600">{t("studentEmpty")}</p>
        ) : (
          <ul className="mt-4 space-y-6">
            {reports.map((report) => (
              <li key={report.sessionId} className="border-t border-[#e7e5e4] pt-4">
                <p className="text-sm font-semibold text-zinc-950">
                  {new Date(report.startAt).toLocaleDateString(locale)}
                </p>
                {report.summary ? (
                  <p className="mt-2 text-sm leading-7 text-zinc-700">
                    {locale === "fa" && report.summaryFa ? report.summaryFa : report.summary}
                  </p>
                ) : null}
                {report.corrections.length > 0 ? (
                  <ul className="mt-2 list-disc ps-5 text-sm leading-7 text-zinc-700">
                    {report.corrections.map((item) => (
                      <li key={`${item.originalText}-${item.correctedText}`}>
                        {item.originalText} → {item.correctedText}
                      </li>
                    ))}
                  </ul>
                ) : null}
                <p className="mt-3 text-sm leading-7 text-zinc-800">{report.teacherBody}</p>
                {report.focusNextSession ? (
                  <p className="mt-1 text-sm leading-7 text-zinc-600">
                    {t("focusNext")}: {report.focusNextSession}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
