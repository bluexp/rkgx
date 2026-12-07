import { useEffect, useRef, useState } from "preact/hooks";
import BookmarkButton from "@/components/BookmarkButton";

export interface QuestionPart {
  label: string;
  choices: Record<string, string>;
  answer: string;
}

export interface QuestionData {
  id: string;
  bankType: string;
  chapterCode: string;
  sectionCode: string;
  textbookPrintPage: number | null;
  sourceLabel: string;
  questionType: string;
  stem: string;
  parts: QuestionPart[];
  answer: string;
  explanation: string;
  reviewStatus: string;
  isScorable: boolean;
  stemTable?: { title: string; headers: string[]; rows: string[][] } | null;
  sources?: { title: string; url: string }[];
}

interface Props {
  question: QuestionData;
  isLoggedIn: boolean;
  initialBookmarked?: boolean;
  initialAttemptCount: number;
  nextUrl?: string | null;
  prevUrl?: string | null;
}

export default function QuestionRunner({
  question,
  isLoggedIn,
  initialBookmarked = false,
  initialAttemptCount,
  nextUrl,
  prevUrl,
}: Props) {
  const [selected, setSelected] = useState<string[]>(() => question.parts.map(() => ""));
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submissionError, setSubmissionError] = useState("");
  const submittingRef = useRef(false);
  const pendingAttempt = useRef<{ answer: string; key: string } | null>(null);
  const [viewedFirst, setViewedFirst] = useState(false);
  const [guessedMarked, setGuessedMarked] = useState(false);
  const [startTime] = useState(() => Date.now());
  const [result, setResult] = useState<{
    isCorrect: boolean;
    correctAnswer: string;
    explanation: string;
    learningExplanationHtml?: string;
    persisted: boolean;
    attemptCount: number | null;
    nextReviewDue: string | null;
    pointsAwarded?: number;
    pointsBalance?: number | null;
    pointsReasons?: string[];
  } | null>(null);

  const hasChoices = question.parts.length > 0 && Object.keys(question.parts[0]?.choices || {}).length > 0;
  const allPicked = selected.length > 0 && selected.every((v) => v !== "");
  const attemptCount = result?.attemptCount ?? initialAttemptCount;

  async function submitAnswer(markViewed = false) {
    if (submitted || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setSubmissionError("");
    const combined = markViewed ? "VIEWED" : selected.join("");
    if (pendingAttempt.current?.answer !== combined) {
      pendingAttempt.current = { answer: combined, key: `web-${Date.now()}-${Math.random().toString(36).slice(2, 12)}` };
    }

    try {
      const res = await fetch("/api/v1/attempts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          idempotencyKey: pendingAttempt.current.key,
          questionId: question.id,
          selectedAnswer: combined,
          viewedSolution: markViewed,
          durationMs: Date.now() - startTime,
        }),
      });
      if (!res.ok) throw new Error("attempt_failed");
      const data = (await res.json()) as {
        isCorrect: boolean;
        correctAnswer: string;
        explanation: string;
        learningExplanationHtml?: string;
        persisted: boolean;
        attemptCount: number | null;
        nextReviewDue: string | null;
        pointsAwarded?: number;
        pointsBalance?: number | null;
        pointsReasons?: string[];
      };
      setResult(data);
      setSubmitted(true);
      if (markViewed) setViewedFirst(true);

      // Save lightweight local fallback history for guests
      if (!isLoggedIn) {
        try {
          const hist = JSON.parse(localStorage.getItem("rkgx_guest_attempts") || "[]");
          hist.unshift({ id: question.id, ok: data.isCorrect, at: new Date().toISOString() });
          localStorage.setItem("rkgx_guest_attempts", JSON.stringify(hist.slice(0, 100)));
        } catch {}
      }
    } catch {
      setSubmissionError("提交失败，请重试。");
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  async function markAsGuessed() {
    if (!isLoggedIn || guessedMarked) return;
    await fetch("/api/v1/attempts/mark-guessed", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        questionId: question.id,
        chapterCode: question.chapterCode,
        sectionCode: question.sectionCode,
      }),
    });
    setGuessedMarked(true);
  }

  // Keyboard shortcuts for single-part objective questions (A/B/C/D + Enter)
  useEffect(() => {
    if (!hasChoices || question.parts.length !== 1 || submitted) return;
    const onKey = (e: KeyboardEvent) => {
      if (submittingRef.current) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      const key = e.key.toUpperCase();
      if (["A", "B", "C", "D"].includes(key) && question.parts[0].choices[key]) {
        setSelected([key]);
      } else if (e.key === "Enter" && selected[0]) {
        submitAnswer(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hasChoices, question.parts, selected, submitted]);

  return (
    <article class="q-card">
      <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;">
        <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
          <span class="badge badge-brand">{question.questionType}</span>
          {question.sourceLabel && <span class="badge badge-muted">{question.sourceLabel}</span>}
          {!question.isScorable && <span class="badge badge-amber">争议题（不计对错）</span>}
          {isLoggedIn && (
            <span class={`q-attempt-count${attemptCount === 0 ? " is-unanswered" : ""}`} aria-live="polite">
              {attemptCount > 0 ? `已做 ${attemptCount} 次` : "未做"}
            </span>
          )}
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
          {(question.sectionCode || question.textbookPrintPage) && (
            <span class="badge badge-amber mono tabular">
              教材 {question.sectionCode ? `${question.sectionCode} 节` : ""}
              {question.textbookPrintPage ? ` · P.${question.textbookPrintPage}` : ""}
            </span>
          )}
          <BookmarkButton
            entityType="question"
            entityId={question.id}
            isLoggedIn={isLoggedIn}
            initialBookmarked={initialBookmarked}
          />
        </div>
      </div>

      <div class="q-stem">{question.stem}</div>

      {question.stemTable && (
        <div class="table-scroll">
          <table class="data-table">
            <caption style="text-align:left;padding:10px 14px;font-weight:600;color:var(--ink-secondary);">
              {question.stemTable.title}
            </caption>
            <thead>
              <tr>
                {question.stemTable.headers.map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {question.stemTable.rows.map((row, idx) => (
                <tr key={idx}>
                  {row.map((cell, ci) => (
                    <td key={ci}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {hasChoices ? (
        <div style="display:grid;gap:20px;">
          {question.parts.map((part, pIdx) => (
            <div key={pIdx}>
              {part.label && (
                <div style="font-size:0.84375rem;font-weight:700;color:var(--ink-secondary);margin-bottom:8px;">
                  {part.label}
                </div>
              )}
              <div class="choice-list">
                {Object.entries(part.choices).map(([letter, text]) => {
                  const isPicked = selected[pIdx] === letter;
                  const correctLetter = (result?.correctAnswer || question.answer)[pIdx] || part.answer;
                  const isRightChoice = submitted && letter === correctLetter;
                  const isWrongChoice = submitted && isPicked && letter !== correctLetter;

                  return (
                    <button
                      key={letter}
                      type="button"
                      disabled={submitted || submitting}
                      class={[
                        "choice-btn",
                        isPicked && !submitted ? "selected" : "",
                        isRightChoice ? "correct" : "",
                        isWrongChoice ? "wrong" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      onClick={() => {
                        const copy = [...selected];
                        copy[pIdx] = letter;
                        setSelected(copy);
                      }}
                    >
                      <span class="choice-letter">{letter}</span>
                      <span style="line-height:1.6;">{text}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {!submitted && (
        <div style="margin-top:22px;display:flex;flex-wrap:wrap;gap:10px;align-items:center;">
          {hasChoices && (
            <button
              type="button"
              class="btn btn-primary"
              disabled={!allPicked || submitting}
              onClick={() => submitAnswer(false)}
            >
              {submitting ? "正在判分…" : "提交答案"}
            </button>
          )}
          <button
            type="button"
            class="btn btn-secondary"
            disabled={submitting}
            onClick={() => submitAnswer(true)}
          >
            直接看解析
          </button>
          {hasChoices && question.parts.length === 1 && (
            <span style="font-size:0.75rem;color:var(--ink-muted);margin-left:auto;">
              快捷键：A–D 选择 · Enter 提交
            </span>
          )}
        </div>
      )}
      {submissionError && <p class="text-err" role="alert">{submissionError}</p>}

      {submitted && result && (
        <div
          class={`feedback-panel ${
            viewedFirst || !question.isScorable ? "" : result.isCorrect ? "is-ok" : "is-err"
          }`}
          id="answer-result"
        >
          <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px;">
            <strong style="font-size:1rem;">
              {viewedFirst
                ? `参考答案：${result.correctAnswer || question.answer || "见解析"}`
                : !question.isScorable
                ? `参考答案：${result.correctAnswer || question.answer}（争议题，不计对错）`
                : result.isCorrect
                ? `答对了 · 答案 ${result.correctAnswer}`
                : `答错了 · 你选 ${selected.join("")}，正确答案 ${result.correctAnswer}`}
            </strong>

            {isLoggedIn && result.isCorrect && !viewedFirst && question.isScorable && (
              <button
                type="button"
                class="btn btn-secondary btn-sm"
                disabled={guessedMarked}
                onClick={markAsGuessed}
              >
                {guessedMarked ? "已加入明日复习" : "这题是蒙对的，明天再练"}
              </button>
            )}
          </div>

          {result.pointsAwarded && result.pointsAwarded > 0 ? (
            <div style="margin-bottom:12px;display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
              <span class="badge badge-amber">
                ✦ +{result.pointsAwarded} 学分
              </span>
              {typeof result.pointsBalance === "number" && (
                <a href="/rewards/" style="font-size:0.78125rem;color:var(--brand);font-weight:600;text-decoration:underline;">
                  当前 {result.pointsBalance} 分 →
                </a>
              )}
            </div>
          ) : null}

          {result.learningExplanationHtml ? (
            <div data-learning-content style="font-size:0.90625rem;line-height:1.8;color:var(--ink-primary);white-space:pre-line;"
              dangerouslySetInnerHTML={{ __html: result.learningExplanationHtml }} />
          ) : (
            <div style="font-size:0.90625rem;line-height:1.8;color:var(--ink-primary);white-space:pre-line;">
              {result.explanation || question.explanation || "暂无额外文字解析。"}
            </div>
          )}

          {(question.sectionCode || question.textbookPrintPage) && (
            <div class="citation-bar" style="margin-top:16px;">
              <span>
                对应教材：第 4 版
                {question.sectionCode ? ` ${question.sectionCode} 节` : ""}
                {question.textbookPrintPage ? ` · 第 ${question.textbookPrintPage} 页` : ""}
              </span>
              {question.chapterCode && (
                <a href={`/study/?chapter=${question.chapterCode}`} style="font-weight:700;text-decoration:underline;">
                  看本章笔记 →
                </a>
              )}
            </div>
          )}

          {question.sources && question.sources.length > 0 && (
            <div style="margin-top:12px;font-size:0.8125rem;color:var(--ink-secondary);">
              官方出处：
              {question.sources.map((s, i) => (
                <a
                  key={s.url}
                  href={s.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  style="color:var(--brand);margin-right:12px;text-decoration:underline;"
                >
                  {i > 0 ? "· " : ""}
                  {s.title} ↗
                </a>
              ))}
            </div>
          )}

          <div style="margin-top:16px;padding-top:14px;border-top:1px solid var(--border-hairline);display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;font-size:0.8125rem;">
            <span style="color:var(--ink-muted);">
              {result.persisted
                ? result.nextReviewDue
                  ? "已加入错题复习计划"
                  : "已记录做题进度"
                : "未登录（微信登录后自动保存错题）"}
            </span>
            <div style="display:flex;gap:8px;">
              {prevUrl && (
                <a href={prevUrl} class="btn btn-secondary btn-sm">
                  ← 上一题
                </a>
              )}
              {nextUrl && (
                <a href={nextUrl} class="btn btn-primary btn-sm">
                  下一题 →
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </article>
  );
}
