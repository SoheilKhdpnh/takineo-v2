import "server-only";

import { prisma } from "@/lib/db/prisma";
import {
  SessionAnalysisForbiddenError,
  SessionAnalysisNotFoundError,
} from "@/lib/errors/session-analysis-errors";

export type LessonReportView = {
  sessionId: string;
  startAt: string;
  released: boolean;
  summary: string | null;
  summaryFa: string | null;
  fluencyNote: string | null;
  corrections: Array<{
    originalText: string;
    correctedText: string;
    explanation: string;
  }>;
  suggestions: Array<{ focus: string; activity: string }>;
  teacherBody: string | null;
  focusNextSession: string | null;
};

function toView(input: {
  sessionId: string;
  startAt: Date;
  report: {
    summaryEn: string;
    summaryFa: string | null;
    run: {
      fluencyProfile: { narrativeFeedbackEn: string } | null;
      corrections: Array<{
        originalText: string;
        correctedText: string;
        explanation: string;
      }>;
      suggestions: Array<{ focus: string; activity: string }>;
    };
  } | null;
  feedback: { body: string; focusNextSession: string | null } | null;
}): LessonReportView {
  return {
    sessionId: input.sessionId,
    startAt: input.startAt.toISOString(),
    released: input.feedback !== null,
    summary: input.report?.summaryEn ?? null,
    summaryFa: input.report?.summaryFa ?? null,
    fluencyNote: input.report?.run.fluencyProfile?.narrativeFeedbackEn ?? null,
    corrections: input.report?.run.corrections ?? [],
    suggestions: input.report?.run.suggestions ?? [],
    teacherBody: input.feedback?.body ?? null,
    focusNextSession: input.feedback?.focusNextSession ?? null,
  };
}

const reportSelect = {
  summaryEn: true,
  summaryFa: true,
  run: {
    select: {
      fluencyProfile: { select: { narrativeFeedbackEn: true } },
      corrections: {
        orderBy: { rank: "asc" as const },
        take: 12,
        select: {
          originalText: true,
          correctedText: true,
          explanation: true,
        },
      },
      suggestions: {
        orderBy: { rank: "asc" as const },
        take: 6,
        select: { focus: true, activity: true },
      },
    },
  },
};

async function latestReport(sessionId: string) {
  return prisma.speakingSessionAnalysisReport.findFirst({
    where: { run: { sessionId, status: "SUCCEEDED" } },
    orderBy: { createdAt: "desc" },
    select: reportSelect,
  });
}

export async function listTeacherLessonReports(teacherUserId: string) {
  const sessions = await prisma.speakingSession.findMany({
    where: {
      status: "COMPLETED",
      teacherProfile: { userId: teacherUserId },
    },
    orderBy: { startAt: "desc" },
    take: 12,
    select: {
      id: true,
      startAt: true,
      studentUser: { select: { name: true } },
      teacherFeedback: { select: { body: true, focusNextSession: true } },
    },
  });

  const reports = await Promise.all(
    sessions.map(async (session) => ({
      studentName: session.studentUser.name,
      report: toView({
        sessionId: session.id,
        startAt: session.startAt,
        report: await latestReport(session.id),
        feedback: session.teacherFeedback,
      }),
    })),
  );

  return reports;
}

export async function listStudentLessonReports(studentUserId: string) {
  const sessions = await prisma.speakingSession.findMany({
    where: {
      studentUserId,
      teacherFeedback: { isNot: null },
    },
    orderBy: { startAt: "desc" },
    take: 12,
    select: {
      id: true,
      startAt: true,
      teacherFeedback: { select: { body: true, focusNextSession: true } },
    },
  });

  return Promise.all(
    sessions.map(async (session) =>
      toView({
        sessionId: session.id,
        startAt: session.startAt,
        report: await latestReport(session.id),
        feedback: session.teacherFeedback,
      }),
    ),
  );
}

export async function requireTeacherSession(input: {
  actorUserId: string;
  sessionId: string;
}) {
  const session = await prisma.speakingSession.findUnique({
    where: { id: input.sessionId },
    select: {
      id: true,
      teacherProfile: { select: { userId: true } },
    },
  });

  if (!session) {
    throw new SessionAnalysisNotFoundError();
  }

  if (session.teacherProfile.userId !== input.actorUserId) {
    throw new SessionAnalysisForbiddenError();
  }

  return session;
}
