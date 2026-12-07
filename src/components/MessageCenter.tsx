import { useEffect, useState } from "preact/hooks";
import { formatBeijingTime } from "@/lib/time";

interface SiteMessage {
  id: string;
  recipient_user_id: string | null;
  category: "notice" | "update" | "exam" | "personal";
  title: string;
  body: string;
  link_url: string;
  is_pinned: number;
  created_at: string;
  is_read: number;
}

interface TicketSummary {
  id: string;
  ticket_no: string;
  category: "question" | "content" | "account" | "suggestion" | "other";
  subject: string;
  related_url: string;
  status: "open" | "replied" | "closed";
  unread_by_user: number;
  reply_count: number;
  created_at: string;
  updated_at: string;
}

interface TicketReply {
  id: string;
  sender_id: string;
  sender_role: "learner" | "admin";
  sender_nickname: string;
  body: string;
  created_at: string;
}

const MSG_CAT: Record<string, { label: string; cls: string }> = {
  notice: { label: "系统通知", cls: "badge-brand" },
  update: { label: "内容更新", cls: "badge-ok" },
  exam: { label: "备考提醒", cls: "badge-amber" },
  personal: { label: "专属通知", cls: "badge-err" },
};

const TKT_CAT: Record<string, string> = {
  question: "题目疑问",
  content: "内容勘误",
  account: "账号与学分",
  suggestion: "功能建议",
  other: "其他问题",
};

const TKT_STATUS: Record<string, { label: string; cls: string }> = {
  open: { label: "待回复", cls: "badge-amber" },
  replied: { label: "已回复", cls: "badge-brand" },
  closed: { label: "已解决", cls: "badge-muted" },
};

function fmtTime(iso: string) {
  return formatBeijingTime(iso, "");
}

export default function MessageCenter() {
  const [tab, setTab] = useState<"messages" | "tickets">("messages");
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState("");

  const [messages, setMessages] = useState<SiteMessage[]>([]);
  const [tickets, setTickets] = useState<TicketSummary[]>([]);
  const [unreadMessages, setUnreadMessages] = useState(0);
  const [unreadTickets, setUnreadTickets] = useState(0);
  const [expandedMsgId, setExpandedMsgId] = useState<string | null>(null);

  // Create ticket form
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newCat, setNewCat] = useState<"question" | "content" | "account" | "suggestion" | "other">("question");
  const [newSubject, setNewSubject] = useState("");
  const [newRelatedUrl, setNewRelatedUrl] = useState("");
  const [newBody, setNewBody] = useState("");
  const [submittingTicket, setSubmittingTicket] = useState(false);

  // Active ticket thread modal
  const [activeTicket, setActiveTicket] = useState<TicketSummary | null>(null);
  const [replies, setReplies] = useState<TicketReply[]>([]);
  const [replyText, setReplyText] = useState("");
  const [replyBusy, setReplyBusy] = useState(false);

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(""), 3000);
  }

  async function loadInbox() {
    setLoading(true);
    try {
      const res = await fetch("/api/v1/inbox");
      if (!res.ok) return;
      const data = (await res.json()) as {
        unreadMessages: number;
        unreadTickets: number;
        messages: SiteMessage[];
        tickets: TicketSummary[];
      };
      setMessages(data.messages || []);
      setTickets(data.tickets || []);
      setUnreadMessages(data.unreadMessages || 0);
      setUnreadTickets(data.unreadTickets || 0);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("tab") === "tickets" || params.get("new") === "1") {
      setTab("tickets");
    }
    if (params.get("new") === "1") {
      setShowCreateForm(true);
    }
    if (params.get("ref")) {
      setNewRelatedUrl(params.get("ref") || "");
    }
    loadInbox();
  }, []);

  async function toggleMessage(msg: SiteMessage) {
    const nextOpen = expandedMsgId === msg.id ? null : msg.id;
    setExpandedMsgId(nextOpen);
    if (nextOpen && !msg.is_read) {
      setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, is_read: 1 } : m)));
      setUnreadMessages((c) => Math.max(0, c - 1));
      await fetch(`/api/v1/inbox/messages/${encodeURIComponent(msg.id)}/read`, { method: "POST" });
    }
  }

  async function markAllRead() {
    await fetch("/api/v1/inbox/messages/read-all", { method: "POST" });
    setMessages((prev) => prev.map((m) => ({ ...m, is_read: 1 })));
    setUnreadMessages(0);
    showToast("已全部标为已读");
  }

  async function submitTicket(e: Event) {
    e.preventDefault();
    if (submittingTicket) return;
    setSubmittingTicket(true);
    try {
      const res = await fetch("/api/v1/tickets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category: newCat,
          subject: newSubject.trim(),
          relatedUrl: newRelatedUrl.trim(),
          body: newBody.trim(),
        }),
      });
      const data = (await res.json()) as { ok?: boolean; ticketNo?: string; error?: string };
      if (!res.ok || !data.ok) {
        showToast(data.error || "提交失败，请稍后重试");
        return;
      }
      showToast(`已提交（编号 ${data.ticketNo}），回复后会在此提醒`);
      setNewSubject("");
      setNewRelatedUrl("");
      setNewBody("");
      setShowCreateForm(false);
      await loadInbox();
    } finally {
      setSubmittingTicket(false);
    }
  }

  async function openTicketThread(t: TicketSummary) {
    const res = await fetch(`/api/v1/tickets/${encodeURIComponent(t.id)}`);
    if (!res.ok) {
      showToast("加载工单详情失败");
      return;
    }
    const data = (await res.json()) as { ticket: TicketSummary; replies: TicketReply[] };
    setActiveTicket(data.ticket);
    setReplies(data.replies || []);
    setReplyText("");
    if (t.unread_by_user === 1) {
      setTickets((prev) => prev.map((item) => (item.id === t.id ? { ...item, unread_by_user: 0 } : item)));
      setUnreadTickets((c) => Math.max(0, c - 1));
    }
  }

  async function sendLearnerReply(e: Event) {
    e.preventDefault();
    if (!activeTicket || !replyText.trim() || replyBusy) return;
    setReplyBusy(true);
    try {
      const res = await fetch(`/api/v1/tickets/${encodeURIComponent(activeTicket.id)}/reply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: replyText.trim() }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        showToast(data.error || "发送失败");
        return;
      }
      showToast("补充留言已发送");
      await openTicketThread(activeTicket);
      await loadInbox();
    } finally {
      setReplyBusy(false);
    }
  }

  async function closeActiveTicket() {
    if (!activeTicket) return;
    if (!confirm("确认问题已解决并完结该工单吗？")) return;
    const res = await fetch(`/api/v1/tickets/${encodeURIComponent(activeTicket.id)}/close`, {
      method: "POST",
    });
    if (res.ok) {
      showToast("工单已完结");
      setActiveTicket({ ...activeTicket, status: "closed" });
      await loadInbox();
    }
  }

  return (
    <div style="display:grid;grid-template-columns:minmax(0,1fr);gap:20px;">
      {toast && (
        <div style="position:fixed;top:76px;right:24px;z-index:70;padding:12px 18px;border-radius:12px;background:var(--brand-solid);color:#fff;font-size:0.84375rem;font-weight:600;box-shadow:var(--shadow-md);">
          {toast}
        </div>
      )}

      {/* Top Switcher Bar */}
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;">
        <div class="filter-bar" style="margin-bottom:0;">
          <button
            type="button"
            class={`pill-link ${tab === "messages" ? "active" : ""}`}
            onClick={() => setTab("messages")}
          >
            系统通知 {unreadMessages > 0 ? `(${unreadMessages} 未读)` : `(${messages.length})`}
          </button>
          <button
            type="button"
            class={`pill-link ${tab === "tickets" ? "active" : ""}`}
            onClick={() => setTab("tickets")}
          >
            我的提问 {unreadTickets > 0 ? `(${unreadTickets} 新回复)` : `(${tickets.length})`}
          </button>
        </div>

        <div style="display:flex;gap:8px;">
          {tab === "messages" && unreadMessages > 0 && (
            <button type="button" class="btn btn-secondary btn-sm" onClick={markAllRead}>
              全部标为已读
            </button>
          )}
          <button
            type="button"
            class="btn btn-primary btn-sm"
            onClick={() => {
              setTab("tickets");
              setShowCreateForm(true);
            }}
          >
            + 提问 / 反馈
          </button>
        </div>
      </div>

      {/* TAB 1: Site Messages */}
      {tab === "messages" && (
        <div style="display:grid;grid-template-columns:minmax(0,1fr);gap:12px;">
          {loading ? (
            <div class="card" style="text-align:center;color:var(--ink-muted);padding:32px;">
              正在加载…
            </div>
          ) : messages.length === 0 ? (
            <div class="card" style="text-align:center;padding:36px 24px;">
              <div style="font-size:1rem;font-weight:700;margin-bottom:6px;">暂无通知</div>
              <p style="margin:0 auto;max-width:44ch;font-size:0.875rem;color:var(--ink-muted);">
                更新通知和给你的回复提醒会显示在这里。有疑问可点击右上角「提问 / 反馈」。
              </p>
            </div>
          ) : (
            messages.map((m) => {
              const cat = MSG_CAT[m.category] || { label: "通知", cls: "badge-brand" };
              const expanded = expandedMsgId === m.id;
              return (
                <article
                  key={m.id}
                  class="card"
                  style={`cursor:pointer;border-color:${!m.is_read ? "var(--brand)" : "var(--border-hairline)"};`}
                  onClick={() => toggleMessage(m)}
                >
                  <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
                    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                      {!m.is_read && (
                        <span
                          title="未读"
                          style="width:8px;height:8px;border-radius:999px;background:var(--brand-solid);display:inline-block;"
                        />
                      )}
                      {m.is_pinned === 1 && <span class="badge badge-amber">置顶</span>}
                      <span class={`badge ${cat.cls}`}>{cat.label}</span>
                      {m.recipient_user_id && <span class="badge badge-muted">发给我的专属信</span>}
                    </div>
                    <span class="mono" style="font-size:0.75rem;color:var(--ink-muted);">
                      {fmtTime(m.created_at)}
                    </span>
                  </div>

                  <h3 style={`margin:0;font-size:1.03125rem;overflow-wrap:anywhere;font-weight:${!m.is_read ? "700" : "600"};`}>
                    {m.title}
                  </h3>

                  {expanded ? (
                    <div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border-hairline);">
                      <div style="font-size:0.90625rem;line-height:1.8;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--ink-primary);">
                        {m.body}
                      </div>
                      {m.link_url && (
                        <div style="margin-top:14px;">
                          <a
                            href={m.link_url}
                            class="btn btn-secondary btn-sm"
                            onClick={(e) => e.stopPropagation()}
                          >
                            前往相关页面 →
                          </a>
                        </div>
                      )}
                    </div>
                  ) : (
                    <p style="margin:6px 0 0;font-size:0.84375rem;color:var(--ink-secondary);white-space:pre-wrap;overflow-wrap:anywhere;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden;">
                      {m.body}
                    </p>
                  )}
                </article>
              );
            })
          )}
        </div>
      )}

      {/* TAB 2: Support Tickets */}
      {tab === "tickets" && (
        <div style="display:grid;gap:16px;">
          {showCreateForm && (
            <div class="card" style="border-color:var(--brand);">
              <form onSubmit={submitTicket} style="display:grid;gap:12px;">
                <div style="display:flex;justify-content:space-between;align-items:center;">
                  <h3 class="serif" style="margin:0;font-size:1.125rem;">提问或反馈</h3>
                  <button
                    type="button"
                    class="btn btn-ghost btn-sm"
                    onClick={() => setShowCreateForm(false)}
                  >
                    收起
                  </button>
                </div>

                <div class="grid-2">
                  <div>
                    <label style="font-size:0.78125rem;color:var(--ink-muted);display:block;margin-bottom:4px;">
                      问题类型
                    </label>
                    <select
                      value={newCat}
                      onChange={(e) => setNewCat((e.target as HTMLSelectElement).value as typeof newCat)}
                      style="width:100%;height:38px;padding:0 10px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
                    >
                      <option value="question">题目疑问</option>
                      <option value="content">内容勘误</option>
                      <option value="account">账号问题</option>
                      <option value="suggestion">功能建议</option>
                      <option value="other">其他</option>
                    </select>
                  </div>
                  <div>
                    <label style="font-size:0.78125rem;color:var(--ink-muted);display:block;margin-bottom:4px;">
                      相关题号或页码（选填）
                    </label>
                    <input
                      type="text"
                      placeholder="如：2024上半年第62题 或 P.275"
                      value={newRelatedUrl}
                      onInput={(e) => setNewRelatedUrl((e.target as HTMLInputElement).value)}
                      style="width:100%;height:38px;padding:0 12px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
                    />
                  </div>
                </div>

                <div>
                  <label style="font-size:0.78125rem;color:var(--ink-muted);display:block;margin-bottom:4px;">
                    标题
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={100}
                    placeholder="一句话说明问题"
                    value={newSubject}
                    onInput={(e) => setNewSubject((e.target as HTMLInputElement).value)}
                    style="width:100%;height:38px;padding:0 12px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
                  />
                </div>

                <div>
                  <label style="font-size:0.78125rem;color:var(--ink-muted);display:block;margin-bottom:4px;">
                    具体内容
                  </label>
                  <textarea
                    rows={5}
                    required
                    maxLength={2000}
                    placeholder="写下你的疑问或想法，核实后会在这里直接回复。"
                    value={newBody}
                    onInput={(e) => setNewBody((e.target as HTMLTextAreaElement).value)}
                    style="width:100%;padding:10px 12px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);line-height:1.65;"
                  />
                </div>

                <div style="display:flex;justify-content:flex-end;gap:8px;">
                  <button
                    type="button"
                    class="btn btn-secondary btn-sm"
                    onClick={() => setShowCreateForm(false)}
                  >
                    取消
                  </button>
                  <button type="submit" class="btn btn-primary btn-sm" disabled={submittingTicket}>
                    {submittingTicket ? "提交中…" : "提交"}
                  </button>
                </div>
              </form>
            </div>
          )}

          {tickets.length === 0 ? (
            <div class="card" style="text-align:center;padding:36px 24px;">
              <div style="font-size:1rem;font-weight:700;margin-bottom:6px;">还没有提问记录</div>
              <p style="margin:0 auto 14px;max-width:44ch;font-size:0.875rem;color:var(--ink-muted);">
                遇到题目看不懂、疑似错漏或网站建议，都可以留言。
              </p>
              {!showCreateForm && (
                <button type="button" class="btn btn-primary btn-sm" onClick={() => setShowCreateForm(true)}>
                  + 提问 / 反馈
                </button>
              )}
            </div>
          ) : (
            <div style="display:grid;gap:10px;">
              {tickets.map((t) => {
                const st = TKT_STATUS[t.status] || { label: t.status, cls: "badge-muted" };
                return (
                  <article
                    key={t.id}
                    class="card"
                    style={`cursor:pointer;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;border-color:${
                      t.unread_by_user === 1 ? "var(--brand)" : "var(--border-hairline)"
                    };`}
                    onClick={() => openTicketThread(t)}
                  >
                    <div style="min-width:0;flex:1;">
                      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
                        {t.unread_by_user === 1 && <span class="badge badge-err">新回复</span>}
                        <span class={`badge ${st.cls}`}>{st.label}</span>
                        <span class="badge badge-muted">{TKT_CAT[t.category] || t.category}</span>
                        <span class="mono" style="font-size:0.75rem;color:var(--ink-muted);">
                          {t.ticket_no}
                        </span>
                      </div>
                      <div style="font-size:0.96875rem;font-weight:700;color:var(--ink-primary);">
                        {t.subject}
                      </div>
                      <div style="font-size:0.78125rem;color:var(--ink-muted);margin-top:4px;">
                        共 {t.reply_count} 条对话 · 最近更新 {fmtTime(t.updated_at)}
                      </div>
                    </div>
                    <span style="color:var(--brand);font-size:0.84375rem;font-weight:600;white-space:nowrap;">
                      查看对话 →
                    </span>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Ticket Thread Modal */}
      {activeTicket && (
        <div
          class="modal-backdrop"
          onClick={(e) => e.target === e.currentTarget && setActiveTicket(null)}
        >
          <div class="modal-box" style="max-width:680px;padding:24px;max-height:86vh;overflow-y:auto;">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:14px;">
              <div>
                <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:6px;">
                  <span class={`badge ${(TKT_STATUS[activeTicket.status] || { cls: "badge-muted" }).cls}`}>
                    {(TKT_STATUS[activeTicket.status] || { label: activeTicket.status }).label}
                  </span>
                  <span class="badge badge-muted">{TKT_CAT[activeTicket.category] || activeTicket.category}</span>
                  <span class="mono" style="font-size:0.75rem;color:var(--ink-muted);">
                    {activeTicket.ticket_no}
                  </span>
                </div>
                <h3 class="serif" style="margin:0;font-size:1.1875rem;">{activeTicket.subject}</h3>
                {activeTicket.related_url && (
                  <div style="font-size:0.78125rem;color:var(--ink-muted);margin-top:4px;">
                    关联定位：{activeTicket.related_url}
                  </div>
                )}
              </div>
              <button type="button" class="btn btn-ghost btn-sm" onClick={() => setActiveTicket(null)}>
                关闭
              </button>
            </div>

            <div style="display:grid;gap:12px;padding:14px 0;border-top:1px solid var(--border-hairline);border-bottom:1px solid var(--border-hairline);max-height:46vh;overflow-y:auto;">
              {replies.map((r) => {
                const isAdmin = r.sender_role === "admin";
                return (
                  <div
                    key={r.id}
                    style={`padding:12px 14px;border-radius:12px;background:${
                      isAdmin ? "var(--brand-soft)" : "var(--bg-subtle)"
                    };border:1px solid ${isAdmin ? "var(--brand-ring)" : "var(--border-hairline)"};`}
                  >
                    <div style="display:flex;justify-content:space-between;align-items:center;font-size:0.75rem;margin-bottom:6px;">
                      <strong style={`color:${isAdmin ? "var(--brand)" : "var(--ink-primary)"};`}>
                        {isAdmin ? "站长回复" : r.sender_nickname || "我的提问"}
                      </strong>
                      <span class="mono" style="color:var(--ink-muted);">
                        {fmtTime(r.created_at)}
                      </span>
                    </div>
                    <div style="font-size:0.875rem;line-height:1.75;white-space:pre-wrap;color:var(--ink-primary);">
                      {r.body}
                    </div>
                  </div>
                );
              })}
            </div>

            {activeTicket.status !== "closed" ? (
              <form onSubmit={sendLearnerReply} style="display:grid;gap:10px;margin-top:14px;">
                <textarea
                  rows={3}
                  required
                  placeholder="补充说明或继续追问…"
                  value={replyText}
                  onInput={(e) => setReplyText((e.target as HTMLTextAreaElement).value)}
                  style="width:100%;padding:10px 12px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
                />
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                  <button type="button" class="btn btn-ghost btn-sm" onClick={closeActiveTicket}>
                    标记已解决并结单
                  </button>
                  <button type="submit" class="btn btn-primary btn-sm" disabled={replyBusy}>
                    {replyBusy ? "发送中…" : "发送留言"}
                  </button>
                </div>
              </form>
            ) : (
              <div style="margin-top:14px;font-size:0.8125rem;color:var(--ink-muted);text-align:center;">
                该工单已完结。如遇新的问题，欢迎随时提交新工单。
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
