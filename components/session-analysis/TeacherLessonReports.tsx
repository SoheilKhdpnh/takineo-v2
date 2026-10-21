import { getTranslations } from "next-intl/server";

import { TeacherFeedbackForm } from "@/components/session-analysis/TeacherFeedbackForm";
import { listTeacherLessonReports } from "@/lib/services/session-learning-report.service";

export async function TeacherLessonReports({
  teacherUserId,
  locale,
}: {
  teacherUserId: string;
  locale: string;
}) {
  const t = await getTranslations({ locale, namespace: "LessonReport" });
  const reports = await listTeacherLessonReports(teacherUserId);

  return (
    <section id="lesson-reports" className="mt-6 scroll-mt-24">
      <div className="rounded-2xl border border-[#edddd4] bg-white p-5 sm:p-6">
        <h2 className="text-lg font-semibold text-zinc-950">{t("teacherTitle")}</h2>
        <p className="mt-2 text-sm leading-7 text-zinc-600">{t("teacherDescription")}</p>
        {reports.length === 0 ? (
          <p className="mt-4 text-sm text-zinc-600">{t("teacherEmpty")}</p>
        ) : (
          <ul className="mt-4 space-y-6">
            {reports.map(({ studentName, report }) => (
              <li key={report.sessionId} className="border-t border-[#edddd4] pt-4">
                <p className="text-sm font-semibold text-zinc-950">
                  {studentName} · {new Date(report.startAt).toLocaleDateString(locale)}
                </p>
                <p className="mt-2 text-sm leading-7 text-zinc-700">
                  {report.summary ?? t("analysisWaiting")}
                </p>
                {report.corrections.length > 0 ? (
                  <ul className="mt-2 list-disc ps-5 text-sm leading-7 text-zinc-700">
                    {report.corrections.map((item) => (
                      <li key={`${item.originalText}-${item.correctedText}`}>
                        {item.originalText} → {item.correctedText}
                      </li>
                    ))}
                  </ul>
                ) : null}
                <TeacherFeedbackForm
                  sessionId={report.sessionId}
                  initialBody={report.teacherBody ?? ""}
                  initialFocus={report.focusNextSession ?? ""}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
