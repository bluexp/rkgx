import { useEffect, useState } from "preact/hooks";

interface Props {
  articleId: string;
  series: "study" | "notes" | "blog";
  articleTitle: string;
  initialViews: number;
  isLoggedIn: boolean;
}

const SERIES_LABEL: Record<Props["series"], string> = {
  study: "学习笔记",
  notes: "教材改写版",
  blog: "博客",
};

const ERRATA_TYPES = [
  "错别字 / 语句不通",
  "知识点 / 概念有误",
  "公式 / 计算错误",
  "排版 / 图表异常",
  "其他建议",
] as const;

export default function ArticleMetaBar({
  articleId,
  series,
  articleTitle,
  initialViews,
  isLoggedIn,
}: Props) {
  const [views, setViews] = useState(initialViews);
  const [modalOpen, setModalOpen] = useState(false);
  const [errataKind, setErrataKind] = useState<string>(ERRATA_TYPES[0]);
  const [detail, setDetail] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [createdTicketNo, setCreatedTicketNo] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/v1/articles/${encodeURIComponent(articleId)}/view`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ series, title: articleTitle }),
    })
      .then((res) => (res.ok ? (res.json() as Promise<{ ok?: boolean; viewCount?: number }>) : null))
      .then((data) => {
        if (!cancelled && data?.ok && typeof data.viewCount === "number") {
          setViews(data.viewCount);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [articleId]);

  useEffect(() => {
    if (!modalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setModalOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [modalOpen]);

  function openErrataModal() {
    setErrorMsg("");
    setCreatedTicketNo("");
    setModalOpen(true);
  }

  async function submitErrataTicket(e: Event) {
    e.preventDefault();
    if (busy) return;
    const trimmed = detail.trim();
    if (trimmed.length < 4) {
      setErrorMsg("请至少填写 4 个字的勘误说明，方便精准定位修改。");
      return;
    }

    setBusy(true);
    setErrorMsg("");
    try {
      const prefix = `【勘误】${SERIES_LABEL[series]} · `;
      const subject = `${prefix}${articleTitle}`.slice(0, 100);
      const relatedUrl = window.location.pathname;
      const body = `文档编号：${articleId}\n文档标题：${articleTitle}\n勘误类型：${errataKind}\n\n具体说明：\n${trimmed}`;

      const res = await fetch("/api/v1/tickets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category: "content",
          subject,
          body,
          relatedUrl,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        ticketNo?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error || "提交失败，请稍后重试。");
        return;
      }
      setCreatedTicketNo(data.ticketNo || "已创建");
      setDetail("");
    } catch {
      setErrorMsg("网络异常，请稍后重试。");
    } finally {
      setBusy(false);
    }
  }

  const loginUrl =
    typeof window !== "undefined"
      ? `/login/?next=${encodeURIComponent(window.location.pathname)}`
      : "/login/";

  return (
    <>
      <div style="display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap;">
        <span
          class="badge badge-muted tabular"
          title="本文累计阅读次数"
          style="display:inline-flex;align-items:center;gap:4px;"
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
          <span>{views} 次阅读</span>
        </span>

        <button
          type="button"
          class="btn btn-ghost btn-sm"
          onClick={openErrataModal}
          style="border:1px solid var(--border-hairline);padding:4px 10px;min-height:28px;font-size:0.78125rem;display:inline-flex;align-items:center;gap:4px;"
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" />
            <line x1="4" y1="22" x2="4" y2="15" />
          </svg>
          <span>内容勘误</span>
        </button>
      </div>

      {modalOpen && (
        <div
          class="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="提交文档勘误工单"
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) setModalOpen(false);
          }}
        >
          <div class="modal-box" style="max-width:520px;padding:22px 24px;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:12px;">
              <h3 class="serif" style="margin:0;font-size:1.1875rem;">提交内容勘误（工单）</h3>
              <button
                type="button"
                class="btn btn-ghost btn-sm"
                onClick={() => setModalOpen(false)}
                aria-label="关闭"
              >
                关闭
              </button>
            </div>

            <div style="padding:9px 12px;border-radius:10px;background:var(--bg-subtle);font-size:0.78125rem;color:var(--ink-secondary);margin-bottom:14px;">
              <div>
                关联文档：<strong>{SERIES_LABEL[series]} · {articleTitle}</strong>
              </div>
              <div class="mono" style="font-size:0.71875rem;color:var(--ink-muted);margin-top:2px;">
                {articleId}
              </div>
            </div>

            {!isLoggedIn ? (
              <div style="display:grid;gap:14px;text-align:center;padding:8px 0 4px;">
                <p style="margin:0;font-size:0.84375rem;color:var(--ink-secondary);line-height:1.7;">
                  勘误将以<strong>站内工单</strong>形式发送给管理员；登录后提交，修改完成后会第一时间通过站内信通知您。
                </p>
                <div style="display:flex;justify-content:center;gap:10px;">
                  <button type="button" class="btn btn-secondary btn-sm" onClick={() => setModalOpen(false)}>
                    暂不提交
                  </button>
                  <a href={loginUrl} class="btn btn-primary btn-sm">
                    去微信登录并提交 →
                  </a>
                </div>
              </div>
            ) : createdTicketNo ? (
              <div style="display:grid;gap:14px;text-align:center;padding:8px 0 4px;">
                <div style="font-size:1rem;font-weight:700;color:var(--ok);">✓ 勘误工单已发送</div>
                <div style="font-size:0.84375rem;color:var(--ink-secondary);line-height:1.7;">
                  工单编号：<span class="mono" style="font-weight:700;color:var(--ink-primary);">{createdTicketNo}</span>
                  <br />
                  管理员核实修改后，会直接在站内信中回复通知您，感谢共建高质量备考资料！
                </div>
                <div style="display:flex;justify-content:center;gap:10px;">
                  <button type="button" class="btn btn-secondary btn-sm" onClick={() => setModalOpen(false)}>
                    返回阅读
                  </button>
                  <a href="/messages/?tab=tickets" class="btn btn-primary btn-sm">
                    查看我的工单 →
                  </a>
                </div>
              </div>
            ) : (
              <form onSubmit={submitErrataTicket} style="display:grid;gap:12px;">
                <div>
                  <div style="font-size:0.78125rem;color:var(--ink-secondary);margin-bottom:6px;font-weight:600;">
                    问题类型
                  </div>
                  <div style="display:flex;flex-wrap:wrap;gap:6px;">
                    {ERRATA_TYPES.map((k) => (
                      <button
                        key={k}
                        type="button"
                        class={`pill-link ${errataKind === k ? "active" : ""}`}
                        style="font-size:0.75rem;padding:4px 10px;"
                        onClick={() => setErrataKind(k)}
                      >
                        {k}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label style="display:block;font-size:0.78125rem;color:var(--ink-secondary);margin-bottom:6px;font-weight:600;">
                    勘误详情
                  </label>
                  <textarea
                    rows={4}
                    required
                    minLength={4}
                    maxLength={1500}
                    placeholder="请描述有误的原文位置或句子，以及建议修改的内容…"
                    value={detail}
                    onInput={(e) => setDetail((e.target as HTMLTextAreaElement).value)}
                    style="width:100%;padding:10px 12px;border-radius:10px;border:1px solid var(--border-strong);background:var(--bg-canvas);font-size:0.875rem;line-height:1.6;"
                  />
                </div>

                {errorMsg && (
                  <div style="padding:8px 12px;border-radius:8px;background:var(--err-soft);color:var(--err);font-size:0.78125rem;">
                    {errorMsg}
                  </div>
                )}

                <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:2px;">
                  <button type="button" class="btn btn-secondary btn-sm" onClick={() => setModalOpen(false)}>
                    取消
                  </button>
                  <button type="submit" class="btn btn-primary btn-sm" disabled={busy}>
                    {busy ? "发送工单中…" : "发送勘误工单"}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  );
}
