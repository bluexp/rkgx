import { integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  wechatUnionid: text("wechat_unionid").unique(),
  nickname: text("nickname").notNull().default("备考学员"),
  avatarUrl: text("avatar_url").notNull().default(""),
  role: text("role").notNull().default("learner"),
  targetExam: text("target_exam").notNull().default("2026年下半年"),
  dailyGoal: integer("daily_goal").notNull().default(15),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const wechatIdentities = sqliteTable(
  "wechat_identities",
  {
    provider: text("provider").notNull(), // mp_oauth | open_qr | mp_code | dev_mock
    openid: text("openid").notNull(),
    unionid: text("unionid"),
    userId: text("user_id").notNull(),
    createdAt: text("created_at").notNull(),
    lastLoginAt: text("last_login_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.provider, table.openid] })]
);

export const sessions = sqliteTable("sessions", {
  tokenHash: text("token_hash").primaryKey(),
  userId: text("user_id").notNull(),
  userAgent: text("user_agent").notNull().default(""),
  expiresAt: text("expires_at").notNull(),
  createdAt: text("created_at").notNull(),
});

export const wechatLoginCodes = sqliteTable("wechat_login_codes", {
  code: text("code").primaryKey(),
  status: text("status").notNull().default("pending"),
  openid: text("openid"),
  nickname: text("nickname"),
  expiresAt: text("expires_at").notNull(),
  createdAt: text("created_at").notNull(),
});

export const attempts = sqliteTable("attempts", {
  id: text("id").primaryKey(),
  idempotencyKey: text("idempotency_key").notNull().unique(),
  userId: text("user_id").notNull(),
  questionId: text("question_id").notNull(),
  bankType: text("bank_type").notNull(),
  chapterCode: text("chapter_code").notNull().default(""),
  sectionCode: text("section_code").notNull().default(""),
  questionVersion: integer("question_version").notNull().default(1),
  selectedAnswer: text("selected_answer").notNull(),
  correctAnswer: text("correct_answer").notNull(),
  isCorrect: integer("is_correct").notNull(),
  isGuessed: integer("is_guessed").notNull().default(0),
  viewedSolution: integer("viewed_solution").notNull().default(0),
  durationMs: integer("duration_ms").notNull().default(0),
  errorNote: text("error_note").notNull().default(""),
  createdAt: text("created_at").notNull(),
});

export const drafts = sqliteTable(
  "drafts",
  {
    userId: text("user_id").notNull(),
    targetType: text("target_type").notNull(),
    targetId: text("target_id").notNull(),
    partNo: integer("part_no").notNull().default(0),
    content: text("content").notNull().default(""),
    selfScore: integer("self_score"),
    selfNotes: text("self_notes").notNull().default(""),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.targetType, table.targetId, table.partNo] })]
);

export const reviewQueue = sqliteTable(
  "review_queue",
  {
    userId: text("user_id").notNull(),
    questionId: text("question_id").notNull(),
    chapterCode: text("chapter_code").notNull().default(""),
    sectionCode: text("section_code").notNull().default(""),
    stage: integer("stage").notNull().default(1),
    reason: text("reason").notNull().default("wrong"),
    dueAt: text("due_at").notNull(),
    lastReviewedAt: text("last_reviewed_at"),
    wrongCount: integer("wrong_count").notNull().default(1),
    createdAt: text("created_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.questionId] })]
);

export const errataReports = sqliteTable("errata_reports", {
  id: text("id").primaryKey(),
  userId: text("user_id"),
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id").notNull(),
  description: text("description").notNull(),
  status: text("status").notNull().default("open"),
  createdAt: text("created_at").notNull(),
});
