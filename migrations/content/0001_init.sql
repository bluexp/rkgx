-- rkgx-content (D1 read-only public content database)
-- Strictly excludes textbook full text (750 pages) and raw third-party PDFs.

CREATE TABLE IF NOT EXISTS chapters (
  code TEXT PRIMARY KEY,
  ordinal INTEGER NOT NULL,
  title TEXT NOT NULL,
  print_start INTEGER,
  summary TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS articles (
  id TEXT PRIMARY KEY,               -- e.g. study-01, notes-125, blog-ai-textbook-review
  series TEXT NOT NULL CHECK (series IN ('study', 'notes', 'blog')),
  number INTEGER,                    -- numeric article number for study/notes
  slug TEXT NOT NULL,                -- route segment: '01', '125', 'ai-textbook-review'
  title TEXT NOT NULL,
  subject TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  chapter_code TEXT,
  chapter_path TEXT NOT NULL DEFAULT '',
  reading_time TEXT NOT NULL DEFAULT '',
  version TEXT NOT NULL DEFAULT '',
  published_url TEXT NOT NULL DEFAULT '',
  published_date TEXT NOT NULL DEFAULT '',
  body_html TEXT NOT NULL DEFAULT '',
  body_text TEXT NOT NULL DEFAULT '',
  practice_question TEXT NOT NULL DEFAULT '',
  practice_answer TEXT NOT NULL DEFAULT '',
  textbook_ref TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_articles_series_num ON articles(series, number, slug);
CREATE INDEX IF NOT EXISTS idx_articles_chapter ON articles(chapter_code, series);

CREATE TABLE IF NOT EXISTS papers (
  id TEXT PRIMARY KEY,
  year INTEGER NOT NULL,
  term TEXT NOT NULL,
  batch INTEGER NOT NULL DEFAULT 0,
  subject TEXT NOT NULL,             -- '综合知识' | '案例分析'
  source_kind TEXT NOT NULL DEFAULT '',
  observed_numbers INTEGER NOT NULL DEFAULT 0,
  absent_numbers_json TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS questions (
  id TEXT PRIMARY KEY,
  bank_type TEXT NOT NULL CHECK (bank_type IN ('general', 'original', 'textbook', 'supplement_practice')),
  paper_id TEXT,
  chapter_code TEXT,
  section_code TEXT NOT NULL DEFAULT '',
  textbook_print_page INTEGER,       -- Reference locator only (no textbook full text stored)
  source_number INTEGER,
  source_label TEXT NOT NULL DEFAULT '',
  question_type TEXT NOT NULL DEFAULT '单选题',
  stem TEXT NOT NULL,
  parts_json TEXT NOT NULL DEFAULT '[]',   -- array of { label, choices: {A,B,C,D}, answer }
  answer TEXT NOT NULL DEFAULT '',
  explanation TEXT NOT NULL DEFAULT '',
  review_status TEXT NOT NULL DEFAULT 'published', -- published | disputed | match | difference | ambiguous | unconfirmed | omitted
  is_scorable INTEGER NOT NULL DEFAULT 1,
  is_holdout INTEGER NOT NULL DEFAULT 0,   -- Reserved for Day-7 unseen retest
  stem_table_json TEXT,
  sources_json TEXT NOT NULL DEFAULT '[]',
  content_version INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_questions_bank_chapter ON questions(bank_type, chapter_code, section_code);
CREATE INDEX IF NOT EXISTS idx_questions_paper ON questions(paper_id, source_number);
CREATE INDEX IF NOT EXISTS idx_questions_section ON questions(section_code);

CREATE TABLE IF NOT EXISTS cases (
  id TEXT PRIMARY KEY,
  paper_id TEXT NOT NULL,
  year INTEGER NOT NULL,
  term TEXT NOT NULL,
  batch INTEGER NOT NULL DEFAULT 0,
  number INTEGER NOT NULL,
  label TEXT NOT NULL,
  topic TEXT NOT NULL,
  parts_count INTEGER NOT NULL DEFAULT 1,
  stem TEXT NOT NULL,
  answer TEXT NOT NULL,
  review_json TEXT,                  -- verified recalculation notes & redrawn tables
  editions_json TEXT NOT NULL DEFAULT '[]'
);

CREATE INDEX IF NOT EXISTS idx_cases_paper ON cases(paper_id, number);

CREATE TABLE IF NOT EXISTS calculation_topics (
  id TEXT PRIMARY KEY,
  sort_order INTEGER NOT NULL,
  title TEXT NOT NULL,
  pages_json TEXT NOT NULL DEFAULT '[]',
  recognition TEXT NOT NULL,
  formulas_json TEXT NOT NULL DEFAULT '[]',
  steps_json TEXT NOT NULL DEFAULT '[]',
  concept TEXT NOT NULL,
  example TEXT NOT NULL,
  pitfalls TEXT NOT NULL,
  check_json TEXT NOT NULL DEFAULT '{}',
  question_ids_json TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS supplement_topics (
  question_id TEXT PRIMARY KEY,
  group_code TEXT NOT NULL,
  group_name TEXT NOT NULL,
  title TEXT NOT NULL,
  answer TEXT NOT NULL,
  review_status TEXT NOT NULL,
  basis TEXT NOT NULL,
  learning TEXT NOT NULL,
  sources_json TEXT NOT NULL DEFAULT '[]',
  crosscheck_json TEXT,
  practice_question_id TEXT
);

CREATE TABLE IF NOT EXISTS figures (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  kind TEXT NOT NULL,                -- table | network | chart
  paper_id TEXT,
  source_page INTEGER,
  question_ids_json TEXT NOT NULL DEFAULT '[]',
  data_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS site_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Full-text search index (SQLite FTS5 trigram supports Chinese substring search natively)
CREATE VIRTUAL TABLE IF NOT EXISTS search_index USING fts5(
  entity_type,
  entity_id UNINDEXED,
  url UNINDEXED,
  title,
  subtitle,
  body,
  tokenize = 'trigram'
);
