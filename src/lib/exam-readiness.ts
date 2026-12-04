import { getCachedChapters } from "./cache";

const caseTopics = [
  { id: "calculation", title: "进度与成本计算", match: /挣值|关键路径|网络计划|网络图|三点估算|排程|指派|货币价值|完工概率/ },
  { id: "procurement", title: "采购与合同", match: /采购|外包|合同|分包|供方/ },
  { id: "risk", title: "风险与不确定性", match: /风险|不确定性/ },
  { id: "scope", title: "立项、范围与变更", match: /立项|范围|可行性|变更/ },
  { id: "quality", title: "质量管理", match: /质量|缺陷|验收|度量/ },
  { id: "team", title: "团队、沟通与干系人", match: /资源|沟通|干系人|团队|冲突|激励/ },
  { id: "delivery", title: "整合、交付与绩效域", match: /整合|绩效域|生命周期|章程|开发方法|交付|标准|数字化/ },
];

const essayChapters = new Set(["8", "9", "10", "11", "12", "13", "14", "15", "16", "17", "18"]);

type Stage = 0 | 30 | 70 | 100;
type SubjectId = "general" | "case" | "essay";
type Action = { text: string; href: string; miniPath: string; miniTab?: true };
type Unit = { id: string; title: string; stage: Stage };
type CaseMaterial = { id: string; topic: string; parts_count: number };
type EssayMaterial = { id: string; chapter: string | null };
type Question = { id: string; chapter_code: string; section_code: string };

type Catalog = {
  chapters: Awaited<ReturnType<typeof getCachedChapters>>;
  articleChapters: Map<string, string>;
  questions: Map<string, Question>;
  cases: CaseMaterial[];
  essays: EssayMaterial[];
};

let catalogCache: { until: number; catalog: Catalog } | undefined;

async function readCatalog(db: D1Database): Promise<Catalog> {
  const now = Date.now();
  if (catalogCache && catalogCache.until > now) return catalogCache.catalog;

  const [chapters, articles, questions, cases, essays] = await Promise.all([
    getCachedChapters(db),
    db.prepare("SELECT id, chapter_code FROM articles WHERE series IN ('study', 'notes') AND chapter_code <> ''")
      .all<{ id: string; chapter_code: string }>(),
    db.prepare("SELECT id, chapter_code, section_code FROM questions WHERE is_scorable = 1 AND chapter_code <> ''")
      .all<Question>(),
    db.prepare("SELECT id, topic, parts_count FROM cases ORDER BY year DESC, term DESC, batch, number")
      .all<CaseMaterial>(),
    db.prepare(`SELECT e.id, (
       SELECT substr(json_extract(r.value, '$.section'), 1, instr(json_extract(r.value, '$.section') || '.', '.') - 1)
       FROM json_each(e.material_json, '$.references') r
       WHERE CAST(json_extract(r.value, '$.section') AS INTEGER) BETWEEN 8 AND 18
       ORDER BY CAST(r.key AS INTEGER) LIMIT 1
     ) AS chapter FROM essay_materials e ORDER BY year DESC, term DESC, batch`).all<EssayMaterial>(),
  ]);

  const catalog = {
    chapters,
    articleChapters: new Map(articles.results.map((article) => [article.id, article.chapter_code])),
    questions: new Map(questions.results.map((question) => [question.id, question])),
    cases: cases.results,
    essays: essays.results,
  };
  catalogCache = { until: now + 60_000, catalog };
  return catalog;
}

function mark(stages: Map<string, Stage>, id: string, stage: Stage) {
  if (stage > (stages.get(id) ?? 0)) stages.set(id, stage);
}

function planSubject(id: SubjectId, name: string, units: Unit[]) {
  const points = units.reduce((sum, unit) => sum + unit.stage, 0);
  const hasOutput = units.some((unit) => unit.stage >= 70);
  return {
    id,
    name,
    score: points > 0 ? points / units.length : null,
    detail: points > 0 && !hasOutput
      ? (id === "general" ? "以阅读为主" : "完整草稿较少")
      : points > 0 && id === "essay" ? "改稿记录较少" : "",
    nextUnit: units.find((unit) => unit.stage === 70)
      ?? units.find((unit) => unit.stage === 30)
      ?? units.find((unit) => unit.stage === 0),
  };
}

export async function readExamReadiness(dbUser: D1Database, dbContent: D1Database, userId: string) {
  const [catalog, reads, attempts, reviews, seenCases, drafts] = await Promise.all([
    readCatalog(dbContent),
    dbUser.prepare(`SELECT substr(event_key, 6) AS id FROM point_ledger
       WHERE user_id = ? AND event_type = 'read' AND event_key LIKE 'read:%'`)
      .bind(userId).all<{ id: string }>(),
    dbUser.prepare(`SELECT question_id, created_at,
         is_correct = 1 AND selected_answer = correct_answer AS correct
       FROM (
         SELECT question_id, created_at, is_correct, selected_answer, correct_answer, is_guessed, viewed_solution,
                row_number() OVER (PARTITION BY question_id ORDER BY created_at, id) AS position
         FROM attempts WHERE user_id = ?
       )
       WHERE position = 1 AND is_guessed = 0 AND viewed_solution = 0`)
      .bind(userId).all<{ question_id: string; created_at: string; correct: number }>(),
    dbUser.prepare("SELECT question_id, stage, due_at FROM review_queue WHERE user_id = ?")
      .bind(userId).all<{ question_id: string; stage: number; due_at: string }>(),
    dbUser.prepare(`SELECT DISTINCT entity_id FROM content_access_daily
       WHERE actor_key = ? AND kind = 'case'`)
      .bind(`u:${userId}`).all<{ entity_id: string }>(),
    dbUser.prepare(`SELECT target_type, target_id, part_no, length(trim(content)) AS size,
                          length(trim(coalesce(self_notes, ''))) > 0 AS reviewed
       FROM drafts WHERE user_id = ? AND part_no >= 0 AND length(trim(content)) > 0`)
      .bind(userId).all<{ target_type: "case" | "essay"; target_id: string; part_no: number; size: number; reviewed: number }>(),
  ]);

  if (catalog.chapters.length === 0) return null;

  const general = new Map<string, Stage>();
  const cases = new Map<string, Stage>();
  const essay = new Map<string, Stage>();
  for (const { id } of reads.results) {
    const chapter = catalog.articleChapters.get(id);
    if (!chapter) continue;
    mark(general, chapter, 30);
    if (essayChapters.has(chapter)) mark(essay, chapter, 30);
  }

  const correctDays = new Map<string, string>();
  for (const attempt of attempts.results) {
    const question = catalog.questions.get(attempt.question_id);
    if (!question) continue;
    mark(general, question.chapter_code, 70);
    if (!attempt.correct || !/^\d+\.\d/.test(question.section_code)) continue;
    const section = question.section_code;
    // Application timestamps are stored in UTC ISO format. Study days follow Beijing time.
    const timestamp = Date.parse(attempt.created_at);
    if (!Number.isFinite(timestamp)) continue;
    const day = new Date(timestamp + 8 * 3600_000).toISOString().slice(0, 10);
    const previousDay = correctDays.get(section);
    if (previousDay && previousDay !== day) mark(general, question.chapter_code, 100);
    correctDays.set(section, day);
  }
  for (const { question_id, stage } of reviews.results) {
    const question = catalog.questions.get(question_id);
    if (question && stage === 3) mark(general, question.chapter_code, 100);
  }

  const seenCaseIds = new Set(seenCases.results.map((row) => row.entity_id));
  const caseDrafts = Map.groupBy(drafts.results.filter((row) => row.target_type === "case"), (row) => row.target_id);
  const essayDrafts = Map.groupBy(drafts.results.filter((row) => row.target_type === "essay"), (row) => row.target_id);
  const caseMaterials = new Map<string, CaseMaterial>();
  const unfinishedCases = new Map<string, CaseMaterial>();
  const completedCaseTopics = new Set<string>();
  for (const material of catalog.cases) {
    const topic = caseTopics.find(({ match }) => match.test(material.topic));
    if (!topic) continue;
    const parts = (caseDrafts.get(material.id) ?? []).filter((part) => part.part_no >= 1 && part.part_no <= material.parts_count);
    const complete = material.parts_count > 0 && parts.length === material.parts_count
      && parts.reduce((sum, part) => sum + part.size, 0) >= 30;
    const reinforced = complete && (completedCaseTopics.has(topic.id) || parts.some((part) => part.reviewed));
    const stage = complete ? (reinforced ? 100 : 70)
      : (parts.length || seenCaseIds.has(material.id)) ? 30 : 0;
    if (complete) completedCaseTopics.add(topic.id);
    else if (!unfinishedCases.has(topic.id)) unfinishedCases.set(topic.id, material);
    if (!caseMaterials.has(topic.id) || stage > (cases.get(topic.id) ?? 0)) caseMaterials.set(topic.id, material);
    mark(cases, topic.id, stage);
  }

  const essayMaterials = new Map<string, EssayMaterial>();
  for (const material of catalog.essays) {
    const chapter = material.chapter;
    if (!chapter || !essayChapters.has(chapter)) continue;
    if (!essayMaterials.has(chapter)) essayMaterials.set(chapter, material);
    const parts = essayDrafts.get(material.id) ?? [];
    const size = parts.reduce((sum, part) => sum + part.size, 0);
    if (size >= 1200) {
      essayMaterials.set(chapter, material);
      // The current draft table stores the latest text, without revision history.
      mark(essay, chapter, 70);
    } else if (size > 0) {
      mark(essay, chapter, 30);
    }
  }

  const subjects = [
    planSubject("general", "综合知识", catalog.chapters.map(({ code, title }) => ({
      id: code, title, stage: general.get(code) ?? 0,
    }))),
    planSubject("case", "案例分析", caseTopics.map(({ id, title }) => ({
      id, title, stage: cases.get(id) ?? 0,
    }))),
    planSubject("essay", "论文", catalog.chapters.filter(({ code }) => essayChapters.has(code))
      .sort((a, b) => Number(essayMaterials.has(b.code)) - Number(essayMaterials.has(a.code)))
      .map(({ code, title }) => ({ id: code, title, stage: essay.get(code) ?? 0 }))),
  ];
  const observed = subjects.filter((subject) => subject.score !== null);
  const missing = subjects.filter((subject) => subject.score === null);
  const minimum = observed.length > 0 ? Math.min(...observed.map((subject) => subject.score!)) : null;
  const weakest = minimum !== 100 && minimum !== null
    ? observed.filter((subject) => subject.score === minimum).map((subject) => subject.name)
    : [];
  const next = missing[0] ?? subjects.find((subject) => subject.score === minimum);
  const unit = next?.nextUnit;

  let action: Action = {
    text: "继续按章复习，巩固已经练过的考点。",
    href: "/review/",
    miniPath: "/pages/review/index",
    miniTab: true,
  };
  if (next?.id === "general" && unit) {
    const now = Date.now();
    const due = reviews.results.some((item) => item.stage < 3 && Date.parse(item.due_at) <= now
      && catalog.questions.get(item.question_id)?.chapter_code === unit.id);
    action = due ? {
      text: `先复习「${unit.title}」已经到期的错题。`,
      href: "/review/",
      miniPath: "/pages/review/index",
      miniTab: true,
    } : {
      text: unit.stage === 70
        ? `在「${unit.title}」的日常练习中巩固已学的考点。`
        : `从「${unit.title}」继续按章学习与练习。`,
      href: `/exams/original/?chapter=${unit.id}`,
      miniPath: `/subpackages/exams/question-list/index?bank=original&chapter=${unit.id}&title=${encodeURIComponent(unit.title)}`,
    };
  }
  if (next?.id === "case" && unit) {
    const alternate = unit.stage === 70 ? unfinishedCases.get(unit.id) : undefined;
    const material = alternate ?? caseMaterials.get(unit.id);
    action = {
      text: alternate
        ? `复盘做过的「${unit.title}」案例，再换一道同类题写下答题要点。`
        : unit.stage === 70 ? `对照参考答案复盘「${unit.title}」的案例，补写遗漏的答题点。`
        : `学习「${unit.title}」案例，先把自己的答题要点保存为草稿。`,
      href: material ? `/exams/cases/${material.id}/` : "/exams/cases/",
      miniPath: material ? `/subpackages/exams/case-detail/index?id=${material.id}` : "/subpackages/exams/case-list/index",
    };
  }
  if (next?.id === "essay" && unit) {
    const material = essayMaterials.get(unit.id);
    action = {
      text: unit.stage === 70
        ? `回看「${unit.title}」的初稿，对照题目逐项补齐论述。`
        : `选一道「${unit.title}」主题，梳理自己项目里的可用素材和提纲。`,
      href: material ? `/exams/essays/${material.id}/` : "/exams/essays/",
      miniPath: material ? `/subpackages/exams/essay-detail/index?id=${material.id}` : "/subpackages/exams/essay-list/index",
    };
  }

  return {
    progress: minimum === null ? 0 : Math.round(minimum),
    subjects: subjects.map(({ id, name, score, detail }) => ({
      id, name, detail, progress: score === null ? null : Math.round(score),
    })),
    weakest,
    weakestLabel: observed.length < subjects.length ? "有记录科目中进度最低" : "当前最薄弱科目",
    note: observed.length === 0
      ? "开始日常学习后，系统会自动更新备考进度。"
      : missing.length > 0
        ? "总进度暂按有记录的科目计算。"
        : "按三科中进度最低的一科计，根据站内日常学习记录更新。",
    action,
  };
}
