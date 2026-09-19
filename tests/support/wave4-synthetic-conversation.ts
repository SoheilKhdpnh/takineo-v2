export const SYNTHETIC_CONVERSATION_FIXTURE_ID =
  "wave4-synthetic-conversation-v1" as const;

/**
 * Deterministic synthetic English-learning conversation for the
 * workstation PostgreSQL integration path. Not a real student recording.
 */
export const SYNTHETIC_CONVERSATION_LINES = {
  teacher: [
    "What did you do yesterday?",
    "What did you do there?",
  ],
  student: [
    "Yesterday I go to the park and I see my friend.",
    "We played football and talked about our university.",
  ],
} as const;

export const SYNTHETIC_CONVERSATION_SCRIPT = [
  { speaker: "TEACHER" as const, text: SYNTHETIC_CONVERSATION_LINES.teacher[0] },
  { speaker: "STUDENT" as const, text: SYNTHETIC_CONVERSATION_LINES.student[0] },
  { speaker: "TEACHER" as const, text: SYNTHETIC_CONVERSATION_LINES.teacher[1] },
  { speaker: "STUDENT" as const, text: SYNTHETIC_CONVERSATION_LINES.student[1] },
];
