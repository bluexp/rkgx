import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const chapters = sqliteTable("chapters", {
  code: text("code").primaryKey(),
  ordinal: integer("ordinal").notNull(),
  title: text("title").notNull(),
  printStart: integer("print_start"),
  summary: text("summary").notNull().default(""),
});

export const articles = sqliteTable("articles", {
  id: text("id").primaryKey(),
  series: text("series").notNull(), // 'study' | 'notes' | 'blog'
  number: integer("number"),
  slug: text("slug").notNull(),
  title: text("title").notNull(),
  subject: text("subject").notNull().default(""),
  summary: text("summary").notNull().default(""),
  chapterCode: text("chapter_code"),
  chapterPath: text("chapter_path").notNull().default(""),
  readingTime: text("reading_time").notNull().default(""),
  version: text("version").notNull().default(""),
  publishedUrl: text("published_url").notNull().default(""),
  publishedDate: text("published_date").notNull().default(""),
  bodyHtml: text("body_html").notNull().default(""),
  bodyText: text("body_text").notNull().default(""),
  practiceQuestion: text("practice_question").notNull().default(""),
  practiceAnswer: text("practice_answer").notNull().default(""),
  textbookRef: text("textbook_ref").notNull().default(""),
});

export const papers = sqliteTable("papers", {
  id: text("id").primaryKey(),
  year: integer("year").notNull(),
  term: text("term").notNull(),
  batch: integer("batch").notNull().default(0),
  subject: text("subject").notNull(),
  sourceKind: text("source_kind").notNull().default(""),
  observedNumbers: integer("observed_numbers").notNull().default(0),
  absentNumbersJson: text("absent_numbers_json").notNull().default("[]"),
});

export const questions = sqliteTable("questions", {
  id: text("id").primaryKey(),
  bankType: text("bank_type").notNull(),
  paperId: text("paper_id"),
  chapterCode: text("chapter_code"),
  sectionCode: text("section_code").notNull().default(""),
  textbookPrintPage: integer("textbook_print_page"),
  sourceNumber: integer("source_number"),
  sourceLabel: text("source_label").notNull().default(""),
  questionType: text("question_type").notNull().default("单选题"),
  stem: text("stem").notNull(),
  partsJson: text("parts_json").notNull().default("[]"),
  answer: text("answer").notNull().default(""),
  explanation: text("explanation").notNull().default(""),
  reviewStatus: text("review_status").notNull().default("published"),
  isScorable: integer("is_scorable").notNull().default(1),
  isHoldout: integer("is_holdout").notNull().default(0),
  stemTableJson: text("stem_table_json"),
  sourcesJson: text("sources_json").notNull().default("[]"),
  contentVersion: integer("content_version").notNull().default(1),
});

export const cases = sqliteTable("cases", {
  id: text("id").primaryKey(),
  paperId: text("paper_id").notNull(),
  year: integer("year").notNull(),
  term: text("term").notNull(),
  batch: integer("batch").notNull().default(0),
  number: integer("number").notNull(),
  label: text("label").notNull(),
  topic: text("topic").notNull(),
  partsCount: integer("parts_count").notNull().default(1),
  stem: text("stem").notNull(),
  answer: text("answer").notNull(),
  reviewJson: text("review_json"),
  editionsJson: text("editions_json").notNull().default("[]"),
});

export const calculationTopics = sqliteTable("calculation_topics", {
  id: text("id").primaryKey(),
  sortOrder: integer("sort_order").notNull(),
  title: text("title").notNull(),
  pagesJson: text("pages_json").notNull().default("[]"),
  recognition: text("recognition").notNull(),
  formulasJson: text("formulas_json").notNull().default("[]"),
  stepsJson: text("steps_json").notNull().default("[]"),
  concept: text("concept").notNull(),
  example: text("example").notNull(),
  pitfalls: text("pitfalls").notNull(),
  checkJson: text("check_json").notNull().default("{}"),
  questionIdsJson: text("question_ids_json").notNull().default("[]"),
});

export const supplementTopics = sqliteTable("supplement_topics", {
  questionId: text("question_id").primaryKey(),
  groupCode: text("group_code").notNull(),
  groupName: text("group_name").notNull(),
  title: text("title").notNull(),
  answer: text("answer").notNull(),
  reviewStatus: text("review_status").notNull(),
  basis: text("basis").notNull(),
  learning: text("learning").notNull(),
  sourcesJson: text("sources_json").notNull().default("[]"),
  crosscheckJson: text("crosscheck_json"),
  practiceQuestionId: text("practice_question_id"),
});

export const figures = sqliteTable("figures", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  kind: text("kind").notNull(),
  paperId: text("paper_id"),
  sourcePage: integer("source_page"),
  questionIdsJson: text("question_ids_json").notNull().default("[]"),
  dataJson: text("data_json").notNull(),
});
