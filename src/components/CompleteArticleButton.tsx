import { useState } from "preact/hooks";

interface Props {
  articleId: string;
  articleTitle: string;
  isLoggedIn: boolean;
  initiallyDone: boolean;
}

export default function CompleteArticleButton({ articleId, articleTitle, isLoggedIn, initiallyDone }: Props) {
  const [done, setDone] = useState(initiallyDone);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string>("");

  async function markComplete() {
    if (done || busy) return;
    if (!isLoggedIn) {
      window.location.href = `/login/?next=${encodeURIComponent(window.location.pathname)}`;
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/v1/points/read-complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ articleId }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        awarded?: number;
        alreadyClaimed?: boolean;
        capped?: boolean;
        balance?: number;
        message?: string;
      };
      if (res.ok && data.ok) {
        setDone(true);
        if (data.awarded && data.awarded > 0) {
          setFeedback(`+${data.awarded} 学分已到账（当前可用 ${data.balance} 分）`);
        } else if (data.capped) {
          setFeedback("已标记学完（今日阅读学分已达上限 100 分）");
        } else {
          setFeedback("本篇已完成学习记录");
        }
      } else {
        setFeedback(data.message || "提交失败，请稍后重试。");
      }
    } catch {
      setFeedback("提交失败，请稍后重试。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      class="card"
      style="margin-top:24px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;background:var(--bg-subtle);"
    >
      <div>
        <div style="font-weight:700;font-size:0.9375rem;">
          {done ? "✓ 已读完本篇" : "读完了？记录一下进度"}
        </div>
        <div style="font-size:0.8125rem;color:var(--ink-secondary);margin-top:2px;">
          {feedback ||
            (isLoggedIn
              ? "标记读完可获 +10 学分（每日上限 100 分）。"
              : "微信登录后可记录阅读进度并累积学分。")}
        </div>
      </div>

      <div style="display:flex;gap:8px;align-items:center;">
        {done ? (
          <a href="/rewards/" class="btn btn-secondary btn-sm">
            查看学分 →
          </a>
        ) : (
          <button type="button" class="btn btn-primary btn-sm" disabled={busy} onClick={markComplete}>
            {busy ? "提交中…" : isLoggedIn ? "标记已读完 (+10 学分)" : "登录后标记已读"}
          </button>
        )}
      </div>
    </div>
  );
}
