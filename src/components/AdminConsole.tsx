import { useEffect, useRef, useState } from "preact/hooks";
import { formatStudentNumber, parseStudentNumber } from "@/lib/student-number";
import { formatBeijingTime, isWithinUtcHours, parseUtcMillis } from "@/lib/time";
import type { MemberReferral } from "@/lib/member-referrals";
import AdminMemberActivity from "./AdminMemberActivity";

const registrationSourceLabels = {
  mp_code: "公众号",
  miniapp: "小程序",
  mp_oauth: "公众号授权",
  open_qr: "微信开放平台扫码",
  dev_mock: "开发测试",
  unknown: "来源不明",
};
type RegistrationSource = keyof typeof registrationSourceLabels;
type OverviewSection = "users" | "activity" | "gx" | "rewards" | "orders" | "stats";
type DataPanel = OverviewSection | "docs" | "tickets";
type LoadStatus = "loading" | "ready" | "error";

interface AdminUser {
  id: string;
  nickname: string;
  student_number?: number | null;
  role: string;
  target_exam: string;
  points_balance: number;
  points_lifetime: number;
  gx_coins_balance?: number;
  gx_coins_lifetime?: number;
  checkin_streak: number;
  last_checkin_date?: string;
  login_id?: string | null;
  registration_source?: RegistrationSource;
  suspension_started_at?: number | null;
  suspension_until?: number | null;
  suspension_reason?: string | null;
  attempt_count: number;
  correct_count?: number;
  read_count?: number;
  view_count?: number;
  bookmark_count?: number;
  draft_count?: number;
  last_login_at?: string;
  last_active_at?: string;
  created_at: string;
}

interface RecentActivity {
  source: string;
  event_id: string;
  user_id: string;
  user_nickname: string | null;
  kind: string;
  detail: string;
  points_delta: number;
  created_at: string;
}

interface UserActivityDetail {
  user: AdminUser & { daily_goal?: number; updated_at?: string };
  referral: MemberReferral | null;
  identities: { provider: string; last_login_at: string; created_at: string }[];
  credential: { login_id: string; created_at: string } | null;
  ledger: {
    id: string;
    event_type: string;
    title: string;
    delta: number;
    balance_after: number;
    biz_date: string;
    created_at: string;
  }[];
  views?: {
    id: string;
    article_id: string;
    series: string;
    title: string;
    created_at: string;
  }[];
  attempts: {
    id: string;
    question_id: string;
    bank_type: string;
    chapter_code: string;
    is_correct: number;
    is_guessed: number;
    duration_ms: number;
    created_at: string;
  }[];
  bookmarks: { entity_type: string; entity_id: string; created_at: string }[];
  drafts: {
    target_type: string;
    target_id: string;
    part_no: number;
    self_score: number | null;
    content_len: number;
    updated_at: string;
  }[];
  tickets: {
    id: string;
    ticket_no: string;
    category: string;
    subject: string;
    status: string;
    created_at: string;
    updated_at: string;
  }[];
}

interface AdminReward {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  category: "digital" | "service" | "physical";
  points_cost: number;
  gx_coins_cost?: number;
  pay_mode?: "gx" | "points" | "both";
  stock: number;
  redeemed_count: number;
  requires_shipping: number;
  delivery_hint: string;
  is_active: number;
  sort_order: number;
}

interface AdminRedemption {
  id: string;
  voucher_code: string;
  user_id: string;
  user_nickname: string;
  reward_title: string;
  points_spent: number;
  gx_coins_spent?: number;
  status: string;
  contact_wechat: string;
  recipient_name: string;
  recipient_phone: string;
  shipping_address: string;
  note: string;
  fulfillment_note: string;
  created_at: string;
}

interface AdminArticleSummary {
  id: string;
  series: "study" | "notes" | "blog";
  number: number | null;
  slug: string;
  title: string;
  subject: string;
  summary: string;
  chapter_code: string;
  chapter_path: string;
  reading_time: string;
  version: string;
  published_url: string;
  published_date: string;
  textbook_ref: string;
  view_count?: number;
  unique_readers?: number;
}

interface ErrataItem {
  id: string;
  entity_type: string;
  entity_id: string;
  description: string;
  status: string;
  created_at: string;
}

interface AdminSiteMessage {
  id: string;
  recipient_user_id: string | null;
  recipient_nickname: string | null;
  category: "notice" | "update" | "exam" | "personal";
  title: string;
  body: string;
  link_url: string;
  is_pinned: number;
  is_published: number;
  read_count: number;
  read_count_24h: number;
  last_read_at: string | null;
  created_at: string;
}

type MessageScope = "all" | "broadcast" | "direct";

interface AdminMessageQuery {
  scope: MessageScope;
  page: number;
  pageSize: number;
}

interface AdminMessagePage {
  messages: AdminSiteMessage[];
  total: number;
  page: number;
  pageSize: number;
}

interface AdminTicketSummary {
  id: string;
  ticket_no: string;
  user_id: string;
  user_nickname: string;
  category: string;
  subject: string;
  related_url: string;
  status: "open" | "replied" | "closed";
  unread_by_admin: number;
  reply_count: number;
  created_at: string;
  updated_at: string;
}

interface AdminTicketReply {
  id: string;
  sender_id: string;
  sender_role: "learner" | "admin";
  sender_nickname: string;
  body: string;
  created_at: string;
}

const TKT_CAT_LABEL: Record<string, string> = {
  question: "题目疑问",
  content: "内容勘误",
  account: "账号学分",
  suggestion: "功能建议",
  other: "其他",
};

const ACTIVITY_META: Record<string, { label: string; cls: string }> = {
  content_limit: { label: "内容访问限流", cls: "badge-amber" },
  account_release: { label: "解除停用", cls: "badge-muted" },
  register: { label: "新注册", cls: "badge-ok" },
  gx_coin: { label: "GX 币", cls: "badge-amber" },
  view: { label: "浏览文档", cls: "badge-muted" },
  checkin: { label: "每日打卡", cls: "badge-brand" },
  read: { label: "完读文章", cls: "badge-brand" },
  attempt: { label: "答题作答", cls: "badge-amber" },
  review_pass: { label: "错题复测", cls: "badge-ok" },
  case_draft: { label: "案例草稿", cls: "badge-amber" },
  daily_goal: { label: "日目标达成", cls: "badge-ok" },
  partner_like: { label: "学习搭子点赞", cls: "badge-ok" },
  partner_details: { label: "查看学伴详情", cls: "badge-err" },
  profile: { label: "完善资料", cls: "badge-ok" },
  errata: { label: "提交勘误", cls: "badge-muted" },
  redeem: { label: "学分兑换", cls: "badge-err" },
  refund: { label: "退还学分", cls: "badge-muted" },
  admin: { label: "超管调分", cls: "badge-muted" },
  ticket: { label: "提交工单", cls: "badge-amber" },
};

function fmtTime(iso?: string | null): string {
  return formatBeijingTime(iso);
}

function isWithinHours(iso: string | undefined | null, hours: number): boolean {
  return isWithinUtcHours(iso, hours);
}

function PaginationBar({
  total,
  page,
  pageSize,
  disabled = false,
  onPageChange,
  onPageSizeChange,
}: {
  total: number;
  page: number;
  pageSize: number;
  disabled?: boolean;
  onPageChange: (p: number) => void;
  onPageSizeChange: (size: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const pages: number[] = [];
  const start = Math.max(1, safePage - 2);
  const end = Math.min(totalPages, start + 4);
  for (let p = Math.max(1, end - 4); p <= end; p++) {
    pages.push(p);
  }

  return (
    <nav aria-label="列表分页" style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;padding-top:12px;border-top:1px solid var(--border-hairline);font-size:0.78125rem;color:var(--ink-muted);">
      <div style="display:flex;align-items:center;gap:10px;">
        <span class="tabular">
          共 <strong style="color:var(--ink-primary);">{total}</strong> 条 · 第 {safePage} / {totalPages} 页
        </span>
        <select
          aria-label="每页条数"
          disabled={disabled}
          value={pageSize}
          onChange={(e) => onPageSizeChange(Number((e.target as HTMLSelectElement).value))}
          style="height:30px;padding:0 8px;border-radius:6px;border:1px solid var(--border-strong);background:var(--bg-canvas);font-size:0.75rem;color:var(--ink-secondary);"
        >
          <option value={15}>15 条/页</option>
          <option value={30}>30 条/页</option>
          <option value={50}>50 条/页</option>
        </select>
      </div>

      <div style="display:flex;flex-wrap:wrap;align-items:center;gap:4px;">
        <button
          type="button"
          class="btn btn-secondary btn-sm"
          disabled={disabled || safePage <= 1}
          onClick={() => onPageChange(1)}
        >
          首页
        </button>
        <button
          type="button"
          class="btn btn-secondary btn-sm"
          disabled={disabled || safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
        >
          上一页
        </button>
        {pages.map((p) => (
          <button
            key={p}
            type="button"
            class={`btn btn-sm ${p === safePage ? "btn-primary" : "btn-secondary"}`}
            style="min-width:32px;padding:0 8px;"
            aria-current={p === safePage ? "page" : undefined}
            disabled={disabled}
            onClick={() => onPageChange(p)}
          >
            {p}
          </button>
        ))}
        <button
          type="button"
          class="btn btn-secondary btn-sm"
          disabled={disabled || safePage >= totalPages}
          onClick={() => onPageChange(safePage + 1)}
        >
          下一页
        </button>
        <button
          type="button"
          class="btn btn-secondary btn-sm"
          disabled={disabled || safePage >= totalPages}
          onClick={() => onPageChange(totalPages)}
        >
          末页
        </button>
      </div>
    </nav>
  );
}

export default function AdminConsole() {
  const [tab, setTab] = useState<"users" | "activity" | "analytics" | "gx" | "inbox" | "rewards" | "orders" | "docs">("users");
  const [toast, setToast] = useState("");
  const [panelStatus, setPanelStatus] = useState<Partial<Record<DataPanel, LoadStatus>>>({});
  const pendingRequests = useRef<Partial<Record<DataPanel, AbortController>>>({});
  const nextStatsRequest = useRef(0);
  const appliedStatsRequest = useRef(0);
  const [stats, setStats] = useState({
    learner_count: 0,
    today_new_users: 0,
    week_new_users: 0,
    active_today: 0,
    active_7d: 0,
    total_attempts: 0,
    today_attempts: 0,
    total_reads: 0,
    total_article_views: 0,
    today_article_views: 0,
    total_points_issued: 0,
    total_gx_coins_issued: 0,
    total_gx_coins_balance: 0,
    pending_redemptions: 0,
    open_errata: 0,
    open_tickets: 0,
  });

  // Overview data
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [recentActivities, setRecentActivities] = useState<RecentActivity[]>([]);
  const [rewards, setRewards] = useState<AdminReward[]>([]);
  const [redemptions, setRedemptions] = useState<AdminRedemption[]>([]);
  const [errata, setErrata] = useState<ErrataItem[]>([]);
  const [gxSettlements, setGxSettlements] = useState<
    { biz_date: string; winners_count: number; total_coins: number; trigger_source: string; settled_at: string }[]
  >([]);
  const [gxLedger, setGxLedger] = useState<
    {
      id: string;
      user_id: string;
      user_nickname: string | null;
      event_type: string;
      delta: number;
      balance_after: number;
      title: string;
      biz_date: string;
      rank_no: number | null;
      daily_points: number | null;
      created_at: string;
    }[]
  >([]);
  const [settleDate, setSettleDate] = useState("");
  const [settleBusy, setSettleBusy] = useState(false);

  // GX Coin manual adjustment modal
  const [gxTarget, setGxTarget] = useState<AdminUser | null>(null);
  const [gxDelta, setGxDelta] = useState("1");
  const [gxReason, setGxReason] = useState("");

  // User search / filter / sort / pagination & activity detail modal
  const [userQuery, setUserQuery] = useState("");
  const [studentNumberLookup, setStudentNumberLookup] = useState<{ number: number; user: AdminUser | null; failed?: boolean } | null>(null);
  const normalizedUserQuery = userQuery.trim().toLowerCase();
  const searchedStudentNumber = parseStudentNumber(normalizedUserQuery);
  const lookupStudentNumber = searchedStudentNumber !== null && !users.some((u) => u.student_number === searchedStudentNumber)
    ? searchedStudentNumber : null;
  const matchingLookup = studentNumberLookup?.number === lookupStudentNumber ? studentNumberLookup : null;
  const [userFilter, setUserFilter] = useState<"all" | "learners" | "active_24h" | "studied" | "suspended">("all");
  const [userSourceFilter, setUserSourceFilter] = useState<"all" | RegistrationSource>("all");
  const [userSort, setUserSort] = useState<"active" | "newest" | "attempts" | "points">("active");
  const [userPage, setUserPage] = useState(1);
  const [userPageSize, setUserPageSize] = useState(15);
  const [releasingUserId, setReleasingUserId] = useState<string | null>(null);

  // Site-wide activity filter & pagination
  const [activityKindFilter, setActivityKindFilter] = useState<string>("");
  const [watermarkSample, setWatermarkSample] = useState("");
  const [watermarkResult, setWatermarkResult] = useState("");
  const [watermarkBusy, setWatermarkBusy] = useState(false);

  async function lookupWatermark(event: Event) {
    event.preventDefault();
    setWatermarkBusy(true);
    setWatermarkResult("");
    try {
      const res = await fetch("/api/v1/admin/content-watermark/lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sample: watermarkSample }),
      });
      const data = (await res.json()) as { account?: { id: string; nickname: string }; error?: string };
      setWatermarkResult(res.ok && data.account
        ? `匹配账号 ${data.account.nickname}（${data.account.id}）`
        : data.error || "查询失败，请稍后重试。");
    } catch {
      setWatermarkResult("查询失败，请稍后重试。");
    } finally {
      setWatermarkBusy(false);
    }
  }
  const [activityQuery, setActivityQuery] = useState("");
  const [activityPage, setActivityPage] = useState(1);
  const [activityPageSize, setActivityPageSize] = useState(15);

  const [activityDetail, setActivityDetail] = useState<UserActivityDetail | null>(null);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityModalTab, setActivityModalTab] = useState<"ledger" | "views" | "attempts" | "saved">("ledger");

  // Documents data
  const [docSeries, setDocSeries] = useState<string>("");
  const [docQuery, setDocQuery] = useState<string>("");
  const [articles, setArticles] = useState<AdminArticleSummary[]>([]);
  const [editingDoc, setEditingDoc] = useState<{
    id: string;
    series: "study" | "notes" | "blog";
    number: string;
    slug: string;
    title: string;
    subject: string;
    summary: string;
    chapterCode: string;
    chapterPath: string;
    readingTime: string;
    version: string;
    publishedUrl: string;
    bodyHtml: string;
    practiceQuestion: string;
    practiceAnswer: string;
    textbookRef: string;
  } | null>(null);

  // Reward editor
  const [editingReward, setEditingReward] = useState<{
    id: string;
    title: string;
    subtitle: string;
    description: string;
    category: "digital" | "service" | "physical";
    payMode: "gx" | "points" | "both";
    gxCoinsCost: number;
    pointsCost: number;
    stock: number;
    requiresShipping: boolean;
    deliveryHint: string;
    isActive: boolean;
    sortOrder: number;
  } | null>(null);

  // Points adjustment modal
  const [pointTarget, setPointTarget] = useState<AdminUser | null>(null);
  const [pointDelta, setPointDelta] = useState("100");
  const [pointReason, setPointReason] = useState("");

  // Site messages & support tickets state
  const [messageQuery, setMessageQuery] = useState<AdminMessageQuery>({ scope: "all", page: 1, pageSize: 15 });
  const [messageResult, setMessageResult] = useState<{ query: AdminMessageQuery; data: AdminMessagePage } | null>(null);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [messagesError, setMessagesError] = useState(false);
  const messageList = messageResult?.query.scope === messageQuery.scope && messageResult.query.pageSize === messageQuery.pageSize
    ? messageResult.data : null;
  const siteMessages = messageList?.messages;
  const messageTotals = siteMessages?.reduce((totals, message) => ({
    read: totals.read + message.read_count,
    recent: totals.recent + message.read_count_24h,
  }), { read: 0, recent: 0 });
  const [editingMsg, setEditingMsg] = useState<{
    id: string;
    recipientUserId: string;
    category: "notice" | "update" | "exam" | "personal";
    title: string;
    body: string;
    linkUrl: string;
    isPinned: boolean;
    isPublished: boolean;
  } | null>(null);
  const [adminTickets, setAdminTickets] = useState<AdminTicketSummary[]>([]);
  const [ticketStatusFilter, setTicketStatusFilter] = useState<string>("");
  const [activeAdminTicket, setActiveAdminTicket] = useState<AdminTicketSummary | null>(null);
  const [adminTicketReplies, setAdminTicketReplies] = useState<AdminTicketReply[]>([]);
  const [adminReplyText, setAdminReplyText] = useState("");
  const [adminReplyBusy, setAdminReplyBusy] = useState(false);

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(""), 3200);
  }

  async function loadPanel<T>(panel: DataPanel, url: string, apply: (data: T) => void) {
    pendingRequests.current[panel]?.abort();
    const controller = new AbortController();
    pendingRequests.current[panel] = controller;
    const wasReady = panelStatus[panel] === "ready";
    if (!wasReady) setPanelStatus((current) => ({ ...current, [panel]: "loading" }));
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) throw new Error("Admin data request failed");
      const data = (await res.json()) as T;
      if (controller.signal.aborted) return;
      apply(data);
      setPanelStatus((current) => ({ ...current, [panel]: "ready" }));
    } catch {
      if (controller.signal.aborted) return;
      if (wasReady) showToast("刷新失败，请稍后重试。");
      else setPanelStatus((current) => ({ ...current, [panel]: "error" }));
    } finally {
      if (pendingRequests.current[panel] === controller) delete pendingRequests.current[panel];
    }
  }

  function loadOverview(section: OverviewSection, refreshStats = false) {
    const params = new URLSearchParams({ section });
    if (refreshStats) params.set("stats", "1");
    const request = refreshStats || section === "stats" || section === "users" ? ++nextStatsRequest.current : 0;
    return loadPanel<Partial<{
      stats: typeof stats;
      users: AdminUser[];
      recent_activities: RecentActivity[];
      rewards: AdminReward[];
      redemptions: AdminRedemption[];
      errata: ErrataItem[];
      gx_settlements: typeof gxSettlements;
      gx_ledger: typeof gxLedger;
    }>>(section, `/api/v1/admin/overview?${params}`, (data) => {
      if (data.stats && request > appliedStatsRequest.current) {
        appliedStatsRequest.current = request;
        setStats(data.stats);
        setPanelStatus((current) => ({ ...current, stats: "ready" }));
      }
      if (data.users) setUsers(data.users);
      if (data.recent_activities) setRecentActivities(data.recent_activities);
      if (data.rewards) setRewards(data.rewards);
      if (data.redemptions) setRedemptions(data.redemptions);
      if (data.errata) setErrata(data.errata);
      if (data.gx_settlements) setGxSettlements(data.gx_settlements);
      if (data.gx_ledger) setGxLedger(data.gx_ledger);
    });
  }

  async function triggerGxSettlement(bizDate?: string) {
    if (settleBusy) return;
    setSettleBusy(true);
    try {
      const res = await fetch("/api/v1/admin/gx-coins/settle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(bizDate ? { bizDate } : {}),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        bizDate?: string;
        winnersCount?: number;
        newlyAwardedCount?: number;
        totalCoinsAwarded?: number;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        showToast(data.error || "结算失败");
        return;
      }
      showToast(
        `${data.bizDate} 结算完成：上榜 ${data.winnersCount ?? 0} 人，本次发放 ${data.totalCoinsAwarded ?? 0} GX 币，共 ${data.newlyAwardedCount ?? 0} 人`
      );
      loadOverview("gx", true);
    } finally {
      setSettleBusy(false);
    }
  }

  async function submitGxAdjust(e: Event) {
    e.preventDefault();
    if (!gxTarget) return;
    const delta = Number.parseInt(gxDelta, 10);
    const res = await fetch(`/api/v1/admin/users/${encodeURIComponent(gxTarget.id)}/gx-coins`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ delta, reason: gxReason }),
    });
    const data = (await res.json()) as { ok?: boolean; error?: string; balance?: number };
    if (!res.ok || !data.ok) {
      showToast(data.error || "GX 币调整失败");
      return;
    }
    showToast(`已调整 ${gxTarget.nickname} GX 币，当前余额 ${data.balance} 枚`);
    setGxTarget(null);
    loadOverview("users");
  }

  async function openUserActivity(userId: string) {
    setActivityLoading(true);
    setActivityModalTab("ledger");
    try {
      const res = await fetch(`/api/v1/admin/users/${encodeURIComponent(userId)}/activity`);
      if (!res.ok) {
        showToast("加载学伴活动记录失败");
        return;
      }
      const data = (await res.json()) as UserActivityDetail;
      setActivityDetail(data);
    } finally {
      setActivityLoading(false);
    }
  }

  function loadArticles(series = docSeries, q = docQuery) {
    const qs = new URLSearchParams();
    if (series) qs.set("series", series);
    if (q.trim()) qs.set("q", q.trim());
    return loadPanel<{ articles: AdminArticleSummary[] }>("docs", `/api/v1/admin/articles?${qs}`, (data) => {
      setArticles(data.articles || []);
    });
  }

  function loadTickets(status = ticketStatusFilter) {
    const qs = status ? `?status=${encodeURIComponent(status)}` : "";
    return loadPanel<{ tickets: AdminTicketSummary[] }>("tickets", `/api/v1/admin/tickets${qs}`, (data) => {
      setAdminTickets(data.tickets || []);
    });
  }

  useEffect(() => {
    return () => Object.values(pendingRequests.current).forEach((controller) => controller.abort());
  }, []);

  useEffect(() => {
    if (tab === "docs") void loadArticles();
    else if (tab === "inbox") void loadTickets();
    else if (tab !== "analytics") void loadOverview(tab);
  }, [tab]);

  useEffect(() => {
    if (tab !== "users" || lookupStudentNumber === null) return;
    const number = lookupStudentNumber;
    const controller = new AbortController();

    async function lookup() {
      try {
        const res = await fetch(`/api/v1/admin/users/by-student-number/${formatStudentNumber(number)}`, { signal: controller.signal });
        if (!res.ok) throw new Error("无法查询学号");
        const { user } = (await res.json()) as { user: AdminUser | null };
        if (!controller.signal.aborted) setStudentNumberLookup({ number, user });
      } catch {
        if (!controller.signal.aborted) setStudentNumberLookup({ number, user: null, failed: true });
      }
    }

    void lookup();
    return () => controller.abort();
  }, [tab, lookupStudentNumber, users]);

  useEffect(() => {
    if (tab !== "inbox") return;
    const controller = new AbortController();
    setMessagesLoading(true);
    setMessagesError(false);

    async function loadMessages() {
      try {
        const params = new URLSearchParams({
          scope: messageQuery.scope,
          page: String(messageQuery.page),
          pageSize: String(messageQuery.pageSize),
        });
        const res = await fetch(`/api/v1/admin/messages?${params}`, { signal: controller.signal });
        if (!res.ok) throw new Error("无法加载站内信统计");
        const data = (await res.json()) as AdminMessagePage;
        if (!controller.signal.aborted) setMessageResult({ query: messageQuery, data });
      } catch {
        if (!controller.signal.aborted) setMessagesError(true);
      } finally {
        if (!controller.signal.aborted) setMessagesLoading(false);
      }
    }

    void loadMessages();
    return () => controller.abort();
  }, [tab, messageQuery]);

  function refreshMessages(firstPage = false) {
    setMessageQuery((query) => {
      const currentPage = messageResult?.query === query ? messageResult.data.page : query.page;
      return { ...query, page: firstPage ? 1 : currentPage };
    });
  }

  async function saveSiteMessage(e: Event) {
    e.preventDefault();
    if (!editingMsg) return;
    const res = await fetch("/api/v1/admin/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: editingMsg.id || undefined,
        recipientUserId: editingMsg.recipientUserId || null,
        category: editingMsg.category,
        title: editingMsg.title.trim(),
        body: editingMsg.body.trim(),
        linkUrl: editingMsg.linkUrl.trim(),
        isPinned: editingMsg.isPinned,
        isPublished: editingMsg.isPublished,
      }),
    });
    const data = (await res.json()) as { ok?: boolean; error?: string };
    if (!res.ok || !data.ok) {
      showToast(data.error || "站内信发送失败");
      return;
    }
    showToast(editingMsg.recipientUserId ? "专属站内信已发送" : "全站站内信已统一发出");
    setEditingMsg(null);
    refreshMessages(!editingMsg.id);
  }

  async function deleteSiteMessage(id: string, title: string) {
    if (!confirm(`确认撤回并删除站内信「${title}」吗？`)) return;
    const res = await fetch(`/api/v1/admin/messages/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (res.ok) {
      showToast("站内信已撤回删除");
      refreshMessages();
    }
  }

  async function openAdminTicket(t: AdminTicketSummary, refreshUnread = true) {
    const res = await fetch(`/api/v1/tickets/${encodeURIComponent(t.id)}?viewer=admin`);
    if (!res.ok) {
      showToast("加载工单详情失败");
      return;
    }
    const data = (await res.json()) as { ticket: AdminTicketSummary; replies: AdminTicketReply[] };
    setActiveAdminTicket(data.ticket);
    setAdminTicketReplies(data.replies || []);
    setAdminReplyText("");
    if (refreshUnread && t.unread_by_admin === 1) {
      loadTickets();
      loadOverview("stats");
    }
  }

  async function sendAdminTicketReply(closeTicket = false) {
    if (!activeAdminTicket || !adminReplyText.trim() || adminReplyBusy) return;
    setAdminReplyBusy(true);
    try {
      const res = await fetch(`/api/v1/tickets/${encodeURIComponent(activeAdminTicket.id)}/reply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          body: adminReplyText.trim(),
          asAdmin: true,
          closeTicket,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        showToast(data.error || "回复失败");
        return;
      }
      showToast(closeTicket ? "已回复学伴并完结工单" : "已发送超管回复，学伴将收到提醒");
      await openAdminTicket(activeAdminTicket, false);
      loadTickets();
      loadOverview("stats");
    } finally {
      setAdminReplyBusy(false);
    }
  }

  async function closeAdminTicketDirectly(id: string) {
    const res = await fetch(`/api/v1/tickets/${encodeURIComponent(id)}/close`, { method: "POST" });
    if (res.ok) {
      showToast("工单已标记完结");
      if (activeAdminTicket?.id === id) {
        setActiveAdminTicket({ ...activeAdminTicket, status: "closed" });
      }
      loadTickets();
      loadOverview("stats");
    }
  }

  async function openEditDoc(id: string) {
    const res = await fetch(`/api/v1/admin/articles/${encodeURIComponent(id)}`);
    if (!res.ok) return;
    const data = (await res.json()) as { article: Record<string, unknown> };
    const a = data.article;
    setEditingDoc({
      id: String(a.id || ""),
      series: (a.series as "study" | "notes" | "blog") || "blog",
      number: a.number != null ? String(a.number) : "",
      slug: String(a.slug || ""),
      title: String(a.title || ""),
      subject: String(a.subject || ""),
      summary: String(a.summary || ""),
      chapterCode: String(a.chapter_code || ""),
      chapterPath: String(a.chapter_path || ""),
      readingTime: String(a.reading_time || ""),
      version: String(a.version || ""),
      publishedUrl: String(a.published_url || ""),
      bodyHtml: String(a.body_html || ""),
      practiceQuestion: String(a.practice_question || ""),
      practiceAnswer: String(a.practice_answer || ""),
      textbookRef: String(a.textbook_ref || ""),
    });
  }

  async function saveDoc(e: Event) {
    e.preventDefault();
    if (!editingDoc) return;
    const res = await fetch("/api/v1/admin/articles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...editingDoc,
        number: editingDoc.number.trim() ? Number(editingDoc.number) : null,
      }),
    });
    const data = (await res.json()) as { ok?: boolean; error?: string };
    if (!res.ok || !data.ok) {
      showToast(data.error || "保存文档失败");
      return;
    }
    showToast("文档已保存并同步全站检索索引");
    setEditingDoc(null);
    loadArticles();
  }

  async function deleteDoc(id: string, title: string) {
    if (!confirm(`确认永久删除文档「${title}」(${id}) 吗？`)) return;
    const res = await fetch(`/api/v1/admin/articles/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (res.ok) {
      showToast("文档已删除");
      loadArticles();
    }
  }

  async function changeUserRole(userId: string, role: string) {
    const res = await fetch(`/api/v1/admin/users/${encodeURIComponent(userId)}/role`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role }),
    });
    const data = (await res.json()) as { ok?: boolean; error?: string };
    if (!res.ok || !data.ok) {
      showToast(data.error || "角色修改失败");
      return;
    }
    showToast("人员角色已更新");
    loadOverview("users");
  }

  async function releaseSuspension(user: AdminUser) {
    const startedAt = user.suspension_started_at;
    const suspendedUntil = user.suspension_until;
    if (releasingUserId || !startedAt || !suspendedUntil) return;
    if (!confirm(`解除「${user.nickname}」的停用？确认后该账号可以重新登录。`)) return;

    setReleasingUserId(user.id);
    try {
      const res = await fetch(`/api/v1/admin/users/${encodeURIComponent(user.id)}/unsuspend`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ startedAt, suspendedUntil }),
      });
      if (res.status === 409) {
        showToast("停用状态已变化，正在刷新");
      } else if (!res.ok) {
        showToast("解除停用失败，请稍后重试");
        return;
      } else {
        setUsers((current) => current.map((u) =>
          u.id === user.id && u.suspension_started_at === startedAt && u.suspension_until === suspendedUntil
            ? { ...u, suspension_started_at: null, suspension_until: null, suspension_reason: null }
            : u
        ));
        showToast(`已解除「${user.nickname}」的停用`);
      }
      await loadOverview("users");
    } catch {
      showToast("无法确认解封结果，请刷新查看");
    } finally {
      setReleasingUserId(null);
    }
  }

  async function submitPointAdjust(e: Event) {
    e.preventDefault();
    if (!pointTarget) return;
    const res = await fetch(`/api/v1/admin/users/${encodeURIComponent(pointTarget.id)}/points`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ delta: Number(pointDelta), reason: pointReason.trim() }),
    });
    const data = (await res.json()) as { ok?: boolean; error?: string; balance?: number };
    if (!res.ok || !data.ok) {
      showToast(data.error || "调分失败");
      return;
    }
    showToast(`调分成功，当前学分结余 ${data.balance}`);
    setPointTarget(null);
    setPointReason("");
    loadOverview("users");
  }

  async function saveReward(e: Event) {
    e.preventDefault();
    if (!editingReward) return;
    const res = await fetch("/api/v1/admin/rewards", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(editingReward),
    });
    const data = (await res.json()) as { ok?: boolean; error?: string };
    if (!res.ok || !data.ok) {
      showToast(data.error || "保存礼品失败");
      return;
    }
    showToast("礼品配置已更新");
    setEditingReward(null);
    loadOverview("rewards");
  }

  async function handleOrder(id: string, status: "fulfilled" | "cancelled") {
    const note = prompt(status === "fulfilled" ? "填写发放说明/单号（选填）：" : "填写取消退分原因（选填）：") ?? "";
    const res = await fetch(`/api/v1/admin/redemptions/${encodeURIComponent(id)}/status`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status, fulfillmentNote: note }),
    });
    const data = (await res.json()) as { ok?: boolean; error?: string };
    if (!res.ok || !data.ok) {
      showToast(data.error || "操作失败");
      return;
    }
    showToast(status === "fulfilled" ? "已标记发放完成" : "已取消订单并退还学伴学分");
    loadOverview("orders", true);
  }

  async function handleErrata(id: string, status: "resolved" | "dismissed") {
    const res = await fetch(`/api/v1/admin/errata/${encodeURIComponent(id)}/status`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    if (res.ok) {
      showToast("勘误状态已更新");
      loadOverview("orders", true);
    }
  }

  function panelNotice(panel: DataPanel, retry: () => void) {
    return (
      <div role="status" style="padding:12px 0;color:var(--ink-muted);font-size:0.8125rem;">
        {panelStatus[panel] === "error" ? (
          <>加载失败。 <button type="button" class="btn btn-secondary btn-sm" onClick={retry}>重试</button></>
        ) : "正在加载…"}
      </div>
    );
  }

  const searchableUsers = matchingLookup?.user ? [...users, matchingLookup.user] : users;
  const filteredUsers = searchableUsers
    .filter((u) => {
      if (userSourceFilter !== "all" && (u.registration_source ?? "unknown") !== userSourceFilter) return false;
      if (userFilter === "learners" && u.role !== "learner") return false;
      if (userFilter === "active_24h" && !isWithinHours(u.last_active_at || u.created_at, 24)) return false;
      if (userFilter === "suspended" && !u.suspension_until) return false;
      if (
        userFilter === "studied" &&
        (u.attempt_count || 0) === 0 &&
        (u.read_count || 0) === 0 &&
        (u.view_count || 0) === 0 &&
        (u.draft_count || 0) === 0
      ) {
        return false;
      }
      if (normalizedUserQuery && (searchedStudentNumber === null || u.student_number !== searchedStudentNumber)) {
        const hay = `${u.nickname} ${u.id} ${u.login_id || ""} ${u.target_exam || ""}`.toLowerCase();
        if (!hay.includes(normalizedUserQuery)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (userSort === "newest") return (parseUtcMillis(b.created_at) ?? 0) - (parseUtcMillis(a.created_at) ?? 0);
      if (userSort === "attempts") return (b.attempt_count || 0) - (a.attempt_count || 0);
      if (userSort === "points") return (b.points_balance || 0) - (a.points_balance || 0);
      return (
        (parseUtcMillis(b.last_active_at || b.created_at) ?? 0) -
        (parseUtcMillis(a.last_active_at || a.created_at) ?? 0)
      );
    });

  const userTotalPages = Math.max(1, Math.ceil(filteredUsers.length / userPageSize));
  const safeUserPage = Math.min(userPage, userTotalPages);
  const pagedUsers = filteredUsers.slice((safeUserPage - 1) * userPageSize, safeUserPage * userPageSize);

  const filteredActivities = recentActivities.filter((act) => {
    if (activityKindFilter && act.kind !== activityKindFilter) return false;
    if (activityQuery.trim()) {
      const q = activityQuery.trim().toLowerCase();
      const hay = `${act.user_nickname || ""} ${act.user_id} ${act.detail}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  const activityTotalPages = Math.max(1, Math.ceil(filteredActivities.length / activityPageSize));
  const safeActivityPage = Math.min(activityPage, activityTotalPages);
  const pagedActivities = filteredActivities.slice(
    (safeActivityPage - 1) * activityPageSize,
    safeActivityPage * activityPageSize
  );
  const statsReady = panelStatus.stats === "ready";
  const panel = tab === "activity" || tab === "gx" || tab === "rewards" || tab === "orders" ? tab : null;

  return (
    <div style="display:grid;gap:20px;">
      {toast && (
        <div
          style="position:fixed;top:76px;right:24px;z-index:70;padding:12px 18px;border-radius:12px;background:var(--brand-solid);color:#fff;font-size:0.84375rem;font-weight:600;box-shadow:var(--shadow-md);"
        >
          {toast}
        </div>
      )}

      {/* KPI Strip — Focused on Registered Learners & On-Site Activity */}
      <div class="grid-4" aria-busy={!statsReady && panelStatus.users !== "error" && panelStatus.stats !== "error"}>
        <div class="card">
          <div style="font-size:0.78125rem;color:var(--ink-muted);">已登录学伴数</div>
          <div class="tabular" style="font-size:1.75rem;font-weight:700;margin-top:4px;">
            {statsReady ? stats.learner_count : "—"}
          </div>
          <div style="font-size:0.75rem;color:var(--ink-muted);margin-top:4px;">
            24h 新增 <strong style="color:var(--brand);">{statsReady ? `+${stats.today_new_users}` : "—"}</strong> · 近7日 {statsReady ? `+${stats.week_new_users}` : "—"}
          </div>
        </div>
        <div class="card">
          <div style="font-size:0.78125rem;color:var(--ink-muted);">24h / 近7日站内活跃人数</div>
          <div class="tabular" style="font-size:1.75rem;font-weight:700;margin-top:4px;color:var(--brand);">
            {statsReady ? stats.active_today : "—"} <span style="font-size:1rem;color:var(--ink-muted);font-weight:500;">/ {statsReady ? stats.active_7d : "—"}</span>
          </div>
        </div>
        <div class="card">
          <div style="font-size:0.78125rem;color:var(--ink-muted);">全站阅读 / 作答</div>
          <div class="tabular" style="font-size:1.75rem;font-weight:700;margin-top:4px;color:var(--accent-amber);">
            {statsReady ? stats.total_article_views : "—"} <span style="font-size:1rem;color:var(--ink-muted);font-weight:500;">/ {statsReady ? stats.total_attempts : "—"}</span>
          </div>
          <div style="font-size:0.75rem;color:var(--ink-muted);margin-top:4px;">
            24h 阅读 {statsReady ? stats.today_article_views : "—"} · 作答 {statsReady ? stats.today_attempts : "—"} · 完读 {statsReady ? stats.total_reads : "—"}
          </div>
        </div>
        <div class="card">
          <div style="font-size:0.78125rem;color:var(--ink-muted);">待处理工单 / 待核销 / 勘误</div>
          <div class="tabular" style="font-size:1.75rem;font-weight:700;margin-top:4px;color:var(--err);">
            {statsReady ? `${stats.open_tickets} / ${stats.pending_redemptions} / ${stats.open_errata}` : "— / — / —"}
          </div>
        </div>
      </div>

      {/* Main Module Tabs — Clean Underline Tab Bar */}
      <div
        role="tablist"
        aria-label="管理后台模块切换"
        style="display:flex;align-items:center;gap:4px;overflow-x:auto;border-bottom:1px solid var(--border-strong);padding-bottom:0;margin-bottom:-6px;"
      >
        {(
          [
            { key: "users", label: "注册人员", count: panelStatus.users === "ready" ? users.length : null },
            { key: "activity", label: "站内活动", count: panelStatus.activity === "ready" ? recentActivities.length : null },
            { key: "analytics", label: "数据分析", count: null },
            { key: "gx", label: "GX 币治理", count: statsReady ? stats.total_gx_coins_issued : null },
            { key: "inbox", label: "站内信与工单", count: statsReady ? stats.open_tickets : null },
            { key: "rewards", label: "商城商品配置", count: panelStatus.rewards === "ready" ? rewards.length : null },
            { key: "orders", label: "兑换核销与勘误", count: statsReady ? stats.pending_redemptions : null },
            { key: "docs", label: "文档管理", count: null },
          ] as const
        ).map((item) => {
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              role="tab"
              id={item.key === "analytics" ? "admin-analytics-tab" : undefined}
              aria-controls={item.key === "analytics" && active ? "admin-analytics-panel" : undefined}
              aria-selected={active}
              onClick={() => setTab(item.key)}
              style={`position:relative;border:0;background:transparent;padding:10px 14px 11px;font-size:0.875rem;font-weight:${
                active ? "700" : "500"
              };color:${
                active ? "var(--brand)" : "var(--ink-secondary)"
              };cursor:pointer;white-space:nowrap;display:inline-flex;align-items:center;gap:6px;border-bottom:2.5px solid ${
                active ? "var(--brand)" : "transparent"
              };margin-bottom:-1px;transition:color 0.15s,border-color 0.15s;`}
            >
              <span>{item.label}</span>
              {item.count !== null && (
                <span
                  class="tabular"
                  style={`font-size:0.71875rem;padding:1px 7px;border-radius:999px;font-weight:600;background:${
                    active ? "var(--brand-soft)" : "var(--bg-subtle)"
                  };color:${active ? "var(--brand)" : "var(--ink-muted)"};`}
                >
                  {item.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {tab === "analytics" && <AdminMemberActivity />}
      {panel && panelStatus[panel] !== "ready" && panelNotice(panel, () => loadOverview(panel))}

      {/* GX Coin Settlement */}
      {tab === "gx" && panelStatus.gx === "ready" && (
        <div style="display:grid;gap:20px;">
          <div class="card" style="display:grid;gap:14px;">
            <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;">
              <div>
                <h2 style="margin:0;font-size:1.0625rem;">GX 币日榜奖励</h2>
                <div style="font-size:0.78125rem;color:var(--ink-muted);margin-top:3px;">
                  每天 01:00（北京时间）向前一日学分榜前 20 名发放奖励，500 学分折合 1 GX 币，四舍五入到 0.1 GX 币。当前全站流通{" "}
                  <strong>{stats.total_gx_coins_balance ?? 0}</strong> 枚 / 累计发放{" "}
                  <strong>{stats.total_gx_coins_issued ?? 0}</strong> 枚。
                </div>
              </div>
              <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
                <input
                  type="date"
                  value={settleDate}
                  onInput={(e) => setSettleDate((e.target as HTMLInputElement).value)}
                  style="height:34px;padding:0 10px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);font-size:0.78125rem;"
                />
                <button
                  type="button"
                  class="btn btn-primary btn-sm"
                  disabled={settleBusy}
                  onClick={() => triggerGxSettlement(settleDate || undefined)}
                >
                  {settleBusy ? "结算中…" : settleDate ? `结算 ${settleDate}` : "结算昨日学分榜"}
                </button>
              </div>
            </div>

            {gxSettlements.length === 0 ? (
              <div style="font-size:0.8125rem;color:var(--ink-muted);">暂无历史结算记录（等待每日凌晨 01:00 自动执行或点击右侧手动结算）。</div>
            ) : (
              <div class="table-scroll">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>结算日期（北京时间）</th>
                      <th>获奖人数</th>
                      <th>发放 GX 币</th>
                      <th>触发来源</th>
                      <th>执行时间</th>
                    </tr>
                  </thead>
                  <tbody>
                    {gxSettlements.map((s) => (
                      <tr key={s.biz_date}>
                        <td class="mono" style="font-weight:700;">{s.biz_date}</td>
                        <td class="tabular">{s.winners_count} 人</td>
                        <td class="tabular" style="font-weight:700;color:var(--accent-amber);">+{s.total_coins} GX</td>
                        <td>
                          <span class={`badge ${s.trigger_source === "cron" ? "badge-ok" : "badge-brand"}`}>
                            {s.trigger_source === "cron" ? "自动结算" : "管理员触发"}
                          </span>
                        </td>
                        <td class="mono" style="font-size:0.75rem;color:var(--ink-muted);">{fmtTime(s.settled_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div class="card" style="display:grid;gap:12px;">
            <h2 style="margin:0;font-size:1.03125rem;">GX 币全站收支账本（最新 100 条）</h2>
            {gxLedger.length === 0 ? (
              <div style="font-size:0.8125rem;color:var(--ink-muted);">暂无 GX 币流水记录。</div>
            ) : (
              <div class="table-scroll">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>时间</th>
                      <th>学伴</th>
                      <th>说明</th>
                      <th>变动</th>
                      <th>结余</th>
                    </tr>
                  </thead>
                  <tbody>
                    {gxLedger.map((g) => (
                      <tr key={g.id}>
                        <td class="mono" style="font-size:0.75rem;color:var(--ink-muted);white-space:nowrap;">{fmtTime(g.created_at)}</td>
                        <td>
                          <button
                            type="button"
                            onClick={() => openUserActivity(g.user_id)}
                            style="border:0;background:none;padding:0;color:var(--brand);font-weight:600;cursor:pointer;"
                          >
                            {g.user_nickname || g.user_id}
                          </button>
                        </td>
                        <td style="font-size:0.8125rem;">{g.title}</td>
                        <td class="tabular" style={`font-weight:700;color:${g.delta >= 0 ? "var(--ok)" : "var(--err)"};`}>
                          {g.delta >= 0 ? `+${g.delta}` : g.delta} GX
                        </td>
                        <td class="tabular">{g.balance_after} GX</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB: In-Site Messages & Support Tickets */}
      {tab === "inbox" && (
        <div style="display:grid;gap:20px;">
          {/* Sub-panel A: Broadcast / Direct Site Messages */}
          <div class="card" style="display:grid;gap:14px;">
            <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;">
              <div>
                <h2 style="margin:0;font-size:1.0625rem;">超管统一站内信（全站群发 / 定向通知）</h2>
                <div style="font-size:0.78125rem;color:var(--ink-muted);margin-top:2px;">
                  发出后学伴右上角信封图标会亮起未读角标，可置顶重要版本更新或备考通知
                </div>
              </div>
              <button
                type="button"
                class="btn btn-primary btn-sm"
                onClick={() =>
                  setEditingMsg({
                    id: "",
                    recipientUserId: "",
                    category: "notice",
                    title: "",
                    body: "",
                    linkUrl: "",
                    isPinned: false,
                    isPublished: true,
                  })
                }
              >
                + 发送站内信
              </button>
            </div>

            <section aria-labelledby="message-read-stats" style="padding-block:12px;border-block:1px solid var(--border-hairline);">
              <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px 16px;">
                <h3 id="message-read-stats" style="font-size:0.9375rem;margin:0;">站内信阅读统计</h3>
                <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;">
                  <select
                    aria-label="筛选站内信接收范围"
                    value={messageQuery.scope}
                    style="min-height:34px;padding-inline:8px;border:1px solid var(--border-strong);border-radius:var(--radius-sm);background:var(--bg-canvas);color:var(--ink-primary);font:inherit;font-size:0.8125rem;"
                    onChange={(event) => {
                      const scope = event.currentTarget.value as MessageScope;
                      setMessageQuery((query) => ({ ...query, scope, page: 1 }));
                    }}
                  >
                    <option value="all">全部消息</option>
                    <option value="broadcast">全站群发</option>
                    <option value="direct">定向通知</option>
                  </select>
                  <button type="button" class="btn btn-secondary btn-sm" disabled={messagesLoading} onClick={() => refreshMessages()}>
                    {messagesLoading ? "加载中…" : "刷新统计"}
                  </button>
                </div>
              </div>
              <div aria-live="polite" style="display:grid;gap:6px;margin-top:8px;">
                {messageTotals && (
                  <div class="tabular" style="display:flex;flex-wrap:wrap;gap:6px 24px;font-size:0.8125rem;color:var(--ink-secondary);">
                    <span>本页累计已读 <strong>{messageTotals.read}</strong> 人次</span>
                    <span>本页近 24 小时新增 <strong>{messageTotals.recent}</strong> 人次</span>
                  </div>
                )}
                {messagesError && <p style="margin:0;color:var(--err);font-size:0.8125rem;">站内信加载失败，请点击刷新统计重试。</p>}
              </div>
              <p style="margin:6px 0 0;color:var(--ink-muted);font-size:0.75rem;">每条消息按已读账号去重，包含手动标为已读。</p>
            </section>

            {siteMessages?.length === 0 && (
              <p style="margin:0;color:var(--ink-muted);font-size:0.8125rem;">当前筛选下暂无站内信。</p>
            )}
            {siteMessages && siteMessages.length > 0 && (
              <div class="table-scroll" aria-busy={messagesLoading}>
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>类型 / 状态</th>
                      <th>接收范围</th>
                      <th>站内信标题</th>
                      <th>已读人数</th>
                      <th>近 24 小时新增</th>
                      <th>最近已读</th>
                      <th>发出时间</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {siteMessages.map((m) => (
                      <tr key={m.id}>
                        <td>
                          {m.is_pinned === 1 && <span class="badge badge-amber" style="margin-right:4px;">置顶</span>}
                          <span class={`badge ${m.is_published ? "badge-brand" : "badge-muted"}`}>
                            {m.is_published ? "已发出" : "草稿隐藏"}
                          </span>
                        </td>
                        <td>
                          {m.recipient_user_id ? (
                            <span class="badge badge-err">定向：{m.recipient_nickname || m.recipient_user_id}</span>
                          ) : (
                            <span class="badge badge-ok">全站统一群发</span>
                          )}
                        </td>
                        <td>
                          <strong>{m.title}</strong>
                          <div style="font-size:0.75rem;color:var(--ink-muted);max-width:340px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                            {m.body}
                          </div>
                        </td>
                        <td class="tabular">{m.read_count} 人</td>
                        <td class="tabular">{m.read_count_24h} 人</td>
                        <td class="mono" style="font-size:0.75rem;color:var(--ink-muted);" title={m.last_read_at ? "北京时间" : undefined}>
                          {fmtTime(m.last_read_at)}
                        </td>
                        <td class="mono" style="font-size:0.75rem;color:var(--ink-muted);">
                          {fmtTime(m.created_at)}
                        </td>
                        <td>
                          <div style="display:flex;gap:6px;">
                            <button
                              type="button"
                              class="btn btn-secondary btn-sm"
                              onClick={() =>
                                setEditingMsg({
                                  id: m.id,
                                  recipientUserId: m.recipient_user_id || "",
                                  category: m.category,
                                  title: m.title,
                                  body: m.body,
                                  linkUrl: m.link_url || "",
                                  isPinned: m.is_pinned === 1,
                                  isPublished: m.is_published === 1,
                                })
                              }
                            >
                              编辑
                            </button>
                            <button
                              type="button"
                              class="btn btn-ghost btn-sm"
                              style="color:var(--err);"
                              onClick={() => deleteSiteMessage(m.id, m.title)}
                            >
                              撤回
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {messageList && messageList.total > 0 && (
              <PaginationBar
                total={messageList.total}
                page={messageList.page}
                pageSize={messageList.pageSize}
                disabled={messagesLoading}
                onPageChange={(page) => {
                  if (page !== messageList.page) setMessageQuery((query) => ({ ...query, page }));
                }}
                onPageSizeChange={(pageSize) => setMessageQuery((query) => ({ ...query, pageSize, page: 1 }))}
              />
            )}
          </div>

          {/* Sub-panel B: Learner Support Tickets */}
          <div class="card" style="display:grid;gap:14px;">
            <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;">
              <div>
                <h2 style="margin:0;font-size:1.0625rem;">学伴提交工单列表</h2>
                <div style="font-size:0.78125rem;color:var(--ink-muted);margin-top:2px;">
                  点击「查看与回复」可阅读完整对话并一对一回复学伴
                </div>
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                {(
                  [
                    ["", "全部"],
                    ["open", "待处理"],
                    ["replied", "已回复"],
                    ["closed", "已完结"],
                  ] as const
                ).map(([code, label]) => (
                  <button
                    key={code}
                    type="button"
                    class={`pill-link ${ticketStatusFilter === code ? "active" : ""}`}
                    onClick={() => {
                      setTicketStatusFilter(code);
                      loadTickets(code);
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {panelStatus.tickets !== "ready" ? panelNotice("tickets", () => loadTickets()) : adminTickets.length === 0 ? (
              <div style="font-size:0.84375rem;color:var(--ink-muted);padding:12px 0;">
                当前筛选条件下暂无学伴提交的工单。
              </div>
            ) : (
              <div class="table-scroll">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>工单号 / 状态</th>
                      <th>提交学伴</th>
                      <th>类型</th>
                      <th>标题与关联定位</th>
                      <th>更新时间</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {adminTickets.map((t) => (
                      <tr key={t.id}>
                        <td>
                          <div class="mono" style="font-size:0.75rem;font-weight:700;">{t.ticket_no}</div>
                          <div style="margin-top:3px;display:flex;gap:4px;align-items:center;">
                            {t.unread_by_admin === 1 && <span class="badge badge-err">新消息</span>}
                            <span
                              class={`badge ${
                                t.status === "open"
                                  ? "badge-amber"
                                  : t.status === "replied"
                                  ? "badge-brand"
                                  : "badge-muted"
                              }`}
                            >
                              {t.status === "open" ? "待处理" : t.status === "replied" ? "已回复" : "已完结"}
                            </span>
                          </div>
                        </td>
                        <td>
                          <strong>{t.user_nickname || "学伴"}</strong>
                        </td>
                        <td>
                          <span class="badge badge-muted">{TKT_CAT_LABEL[t.category] || t.category}</span>
                        </td>
                        <td>
                          <strong>{t.subject}</strong>
                          {t.related_url && (
                            <div style="font-size:0.75rem;color:var(--ink-muted);">
                              关联：
                              <a
                                href={t.related_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                style="color:var(--brand);text-decoration:underline;"
                              >
                                {t.related_url} ↗
                              </a>
                            </div>
                          )}
                        </td>
                        <td class="mono" style="font-size:0.75rem;color:var(--ink-muted);">
                          {fmtTime(t.updated_at)}
                        </td>
                        <td>
                          <div style="display:flex;gap:6px;">
                            <button
                              type="button"
                              class="btn btn-primary btn-sm"
                              onClick={() => openAdminTicket(t)}
                            >
                              查看与回复 ({t.reply_count})
                            </button>
                            {t.status !== "closed" && (
                              <button
                                type="button"
                                class="btn btn-secondary btn-sm"
                                onClick={() => closeAdminTicketDirectly(t.id)}
                              >
                                结单
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 1: Document Management */}
      {tab === "docs" && (
        <div class="card" style="display:grid;gap:14px;">
          <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;">
            <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
              <select
                value={docSeries}
                onChange={(e) => {
                  const val = (e.target as HTMLSelectElement).value;
                  setDocSeries(val);
                  loadArticles(val, docQuery);
                }}
                style="height:36px;padding:0 10px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
              >
                <option value="">全部栏目</option>
                <option value="study">学习笔记</option>
                <option value="notes">教材改写版</option>
                <option value="blog">博客</option>
              </select>
              <input
                type="search"
                value={docQuery}
                onInput={(e) => setDocQuery((e.target as HTMLInputElement).value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") loadArticles(docSeries, docQuery);
                }}
                placeholder="搜索标题、主题或章节路径"
                style="height:36px;padding:0 12px;min-width:220px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
              />
              <button type="button" class="btn btn-secondary btn-sm" onClick={() => loadArticles(docSeries, docQuery)}>
                筛选
              </button>
            </div>
            <button
              type="button"
              class="btn btn-primary btn-sm"
              onClick={() =>
                setEditingDoc({
                  id: `blog-${Date.now().toString(36)}`,
                  series: "blog",
                  number: "",
                  slug: `post-${Date.now().toString(36)}`,
                  title: "",
                  subject: "",
                  summary: "",
                  chapterCode: "",
                  chapterPath: "博客",
                  readingTime: "5 分钟",
                  version: "1.0.0",
                  publishedUrl: "",
                  bodyHtml: "<p>在此输入正文 HTML 内容…</p>",
                  practiceQuestion: "",
                  practiceAnswer: "",
                  textbookRef: "",
                })
              }
            >
              + 新建文档
            </button>
          </div>

          {panelStatus.docs !== "ready" ? panelNotice("docs", () => loadArticles()) : <div class="table-scroll">
            <table class="data-table">
              <thead>
                <tr>
                  <th>栏目</th>
                  <th>编号/ID</th>
                  <th>标题 / 主题</th>
                  <th>阅读统计</th>
                  <th>章节路径</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {articles.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <span class="badge badge-brand">
                        {a.series === "study" ? "笔记" : a.series === "notes" ? "改写" : "博客"}
                      </span>
                    </td>
                    <td class="mono" style="font-size:0.75rem;">
                      {a.id}
                    </td>
                    <td>
                      <a href={`/${a.series}/${a.slug}/`} target="_blank" style="font-weight:600;color:var(--brand);">
                        {a.subject || a.title} ↗
                      </a>
                    </td>
                    <td class="tabular" style="font-size:0.78125rem;white-space:nowrap;">
                      <strong>{a.view_count ?? 0}</strong> 次
                      <span style="color:var(--ink-muted);"> ({a.unique_readers ?? 0} 人)</span>
                    </td>
                    <td style="font-size:0.78125rem;color:var(--ink-muted);">{a.chapter_path}</td>
                    <td style="white-space:nowrap;">
                      <button type="button" class="btn btn-secondary btn-sm" onClick={() => openEditDoc(a.id)}>
                        编辑
                      </button>{" "}
                      <button
                        type="button"
                        class="btn btn-ghost btn-sm"
                        style="color:var(--err);"
                        onClick={() => deleteDoc(a.id, a.subject || a.title)}
                      >
                        删除
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>}
        </div>
      )}

      {/* TAB: Site-wide Activity Feed (Paginated) */}
      {tab === "activity" && panelStatus.activity === "ready" && (
        <div class="card" style="display:grid;gap:14px;">
          <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;">
            <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
              <input
                type="search"
                value={activityQuery}
                onInput={(e) => {
                  setActivityQuery((e.target as HTMLInputElement).value);
                  setActivityPage(1);
                }}
                placeholder="搜索学伴昵称或活动内容"
                style="height:36px;padding:0 12px;min-width:200px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
              />
              {(
                [
                  ["", "全部活动"],
                  ["register", "新注册"],
                  ["view", "浏览文档"],
                  ["read", "完读文章"],
                  ["attempt", "答题作答"],
                  ["checkin", "每日打卡"],
                  ["ticket", "工单"],
                  ["content_limit", "内容访问限流"],
                ] as const
              ).map(([code, label]) => (
                <button
                  key={code}
                  type="button"
                  class={`pill-link ${activityKindFilter === code ? "active" : ""}`}
                  onClick={() => {
                    setActivityKindFilter(code);
                    setActivityPage(1);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <button type="button" class="btn btn-secondary btn-sm" onClick={() => loadOverview("activity", true)}>
              刷新
            </button>
          </div>
          <details style="padding:12px 0;border-bottom:1px solid var(--border-hairline);">
            <summary style="cursor:pointer;">查询内容水印</summary>
            <form onSubmit={lookupWatermark} style="display:grid;gap:8px;margin-top:10px;">
              <textarea
                rows={3}
                maxLength={20000}
                value={watermarkSample}
                aria-label="含水印的原始文本"
                placeholder="粘贴复制来的原始文本"
                onInput={(e) => setWatermarkSample(e.currentTarget.value)}
              />
              <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;">
                <button class="btn btn-secondary btn-sm" type="submit" disabled={watermarkBusy || !watermarkSample}>
                  {watermarkBusy ? "正在查询…" : "查询匹配账号"}
                </button>
                <span role="status">{watermarkResult}</span>
              </div>
            </form>
          </details>

          {filteredActivities.length === 0 ? (
            <div style="font-size:0.84375rem;color:var(--ink-muted);padding:16px 0;text-align:center;">
              当前筛选条件下暂无站内活动记录。
            </div>
          ) : (
            <>
              <div class="table-scroll">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>时间</th>
                      <th>学伴</th>
                      <th>活动类型</th>
                      <th>活动详情</th>
                      <th>学分变动</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedActivities.map((act) => {
                      const meta = ACTIVITY_META[act.kind] || { label: act.kind, cls: "badge-muted" };
                      return (
                        <tr key={act.event_id}>
                          <td class="mono" style="font-size:0.75rem;color:var(--ink-muted);white-space:nowrap;">
                            {fmtTime(act.created_at)}
                          </td>
                          <td style="white-space:nowrap;">
                            <button
                              type="button"
                              onClick={() => openUserActivity(act.user_id)}
                              style="border:0;background:none;padding:0;color:var(--brand);font-weight:600;cursor:pointer;text-decoration:underline;text-underline-offset:2px;"
                            >
                              {act.user_nickname || act.user_id}
                            </button>
                          </td>
                          <td>
                            <span class={`badge ${meta.cls}`}>{meta.label}</span>
                          </td>
                          <td style="font-size:0.8125rem;">{act.detail}</td>
                          <td class="tabular" style="white-space:nowrap;font-weight:600;">
                            {act.points_delta > 0 ? (
                              <span style="color:var(--ok);">+{act.points_delta}</span>
                            ) : act.points_delta < 0 ? (
                              <span style="color:var(--err);">{act.points_delta}</span>
                            ) : (
                              <span style="color:var(--ink-muted);">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <PaginationBar
                total={filteredActivities.length}
                page={safeActivityPage}
                pageSize={activityPageSize}
                onPageChange={setActivityPage}
                onPageSizeChange={(size) => {
                  setActivityPageSize(size);
                  setActivityPage(1);
                }}
              />
            </>
          )}
        </div>
      )}

      {/* TAB (DEFAULT): Registered Personnel (Paginated) */}
      {tab === "users" && (
        <div class="card" style="display:grid;gap:14px;">
          <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;">
            <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
              <input
                type="search"
                value={userQuery}
                onInput={(e) => {
                  setUserQuery((e.target as HTMLInputElement).value);
                  setUserPage(1);
                }}
                placeholder="搜索昵称、学号、ID、绑定账号或考期"
                style="height:36px;padding:0 12px;min-width:220px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
              />
              {(
                [
                  ["all", "全部人员"],
                  ["learners", "仅学伴"],
                  ["active_24h", "24h 活跃"],
                  ["studied", "有学习记录"],
                  ["suspended", "已停用"],
                ] as const
              ).map(([code, label]) => (
                <button
                  key={code}
                  type="button"
                  class={`pill-link ${userFilter === code ? "active" : ""}`}
                  onClick={() => {
                    setUserFilter(code);
                    setUserPage(1);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>

            <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
              <select
                aria-label="首次注册来源"
                value={userSourceFilter}
                onChange={(e) => {
                  setUserSourceFilter(e.currentTarget.value as typeof userSourceFilter);
                  setUserPage(1);
                }}
                style="height:34px;padding:0 10px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);font-size:0.78125rem;"
              >
                <option value="all">全部注册来源</option>
                {Object.entries(registrationSourceLabels).map(([source, label]) => (
                  <option key={source} value={source}>{label}</option>
                ))}
              </select>
              <select
                value={userSort}
                onChange={(e) => {
                  setUserSort((e.target as HTMLSelectElement).value as typeof userSort);
                  setUserPage(1);
                }}
                style="height:34px;padding:0 10px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);font-size:0.78125rem;"
              >
                <option value="active">按最近活跃排序</option>
                <option value="newest">按最新注册排序</option>
                <option value="attempts">按作答题数排序</option>
                <option value="points">按可用学分排序</option>
              </select>
              <button type="button" class="btn btn-secondary btn-sm" onClick={() => loadOverview("users")}>
                刷新
              </button>
            </div>
          </div>

          {matchingLookup?.failed && (
            <p role="status" style="margin:0;color:var(--err);font-size:0.8125rem;">学号查询失败，请点击刷新重试。</p>
          )}
          <div class="table-scroll">
            <table class="data-table">
              <thead>
                <tr>
                  <th>注册人员信息</th>
                  <th>注册 / 最近活跃</th>
                  <th>站内学习活动</th>
                  <th>GX 币 / 学分</th>
                  <th>角色</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {pagedUsers.map((u) => {
                  const registrationSource = u.registration_source ?? "unknown";
                  const suspensionUntil = u.suspension_until ? new Date(u.suspension_until * 1000).toISOString() : null;
                  const activeNow = isWithinHours(u.last_active_at || u.created_at, 24);
                  const acc =
                    u.attempt_count > 0
                      ? Math.round(((u.correct_count || 0) / u.attempt_count) * 100)
                      : null;
                  return (
                    <tr key={u.id}>
                      <td>
                        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                          <button
                            type="button"
                            onClick={() => openUserActivity(u.id)}
                            style="border:0;background:none;padding:0;font-weight:700;color:var(--ink-primary);cursor:pointer;text-align:left;"
                          >
                            {u.nickname}
                          </button>
                          <span
                            class={`badge ${registrationSource === "unknown" ? "badge-muted" : "badge-ok"}`}
                            title="首次注册来源"
                            style="font-size:0.6875rem;"
                          >
                            {registrationSourceLabels[registrationSource]}
                          </span>
                          {u.login_id && (
                            <span class="badge badge-muted" style="font-size:0.6875rem;">{u.login_id}</span>
                          )}
                        </div>
                        {u.student_number != null && (
                          <div class="tabular" style="font-size:0.75rem;color:var(--ink-secondary);margin-top:2px;">
                            学号 {formatStudentNumber(u.student_number)}
                          </div>
                        )}
                        <div class="mono" style="font-size:0.71875rem;color:var(--ink-muted);margin-top:2px;">
                          {u.target_exam || "未设考期"}
                        </div>
                        {suspensionUntil && (
                          <div style="font-size:0.75rem;color:var(--ink-secondary);margin-top:6px;">
                            <div><strong style="color:var(--err);">已停用</strong> · {u.suspension_reason || "未记录原因"}</div>
                            <div>北京时间 <time class="mono" dateTime={suspensionUntil}>{fmtTime(suspensionUntil)}:{suspensionUntil.slice(17, 19)}</time> 到期</div>
                            <button
                              type="button"
                              class="btn btn-secondary btn-sm"
                              style="margin-top:4px;"
                              disabled={releasingUserId !== null}
                              onClick={() => releaseSuspension(u)}
                            >
                              {releasingUserId === u.id ? "正在解除…" : "解除停用"}
                            </button>
                          </div>
                        )}
                      </td>
                      <td class="mono" style="font-size:0.75rem;white-space:nowrap;">
                        <div style="display:flex;align-items:center;gap:5px;">
                          {activeNow && (
                            <span
                              title="24小时内活跃"
                              style="width:7px;height:7px;border-radius:999px;background:var(--wechat);display:inline-block;"
                            />
                          )}
                          <span style={activeNow ? "color:var(--brand);font-weight:600;" : "color:var(--ink-secondary);"}>
                            活跃 {fmtTime(u.last_active_at || u.created_at)}
                          </span>
                        </div>
                        <div style="font-size:0.6875rem;color:var(--ink-muted);margin-top:2px;">
                          注册 {fmtTime(u.created_at)}
                        </div>
                      </td>
                      <td style="font-size:0.78125rem;">
                        <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
                          <span class="tabular">浏览 <strong>{u.view_count || 0}</strong></span>
                          <span style="color:var(--border-strong);">·</span>
                          <span class="tabular">
                            作答 <strong>{u.attempt_count}</strong>
                            {acc !== null && <span style="color:var(--ink-muted);"> ({acc}%)</span>}
                          </span>
                          <span style="color:var(--border-strong);">·</span>
                          <span class="tabular">完读 <strong>{u.read_count || 0}</strong></span>
                          <span style="color:var(--border-strong);">·</span>
                          <span class="tabular">收藏 <strong>{u.bookmark_count || 0}</strong></span>
                          {(u.draft_count || 0) > 0 && (
                            <>
                              <span style="color:var(--border-strong);">·</span>
                              <span class="tabular">草稿 <strong>{u.draft_count}</strong></span>
                            </>
                          )}
                        </div>
                        <div style="font-size:0.71875rem;color:var(--ink-muted);margin-top:2px;">
                          连签 {u.checkin_streak} 天{u.last_checkin_date ? `（最近 ${u.last_checkin_date}）` : ""}
                        </div>
                      </td>
                      <td class="tabular" style="white-space:nowrap;">
                        <div>
                          <strong style="color:var(--accent-amber);">{u.gx_coins_balance ?? 0} GX</strong>
                        </div>
                        <div style="font-size:0.71875rem;color:var(--ink-muted);margin-top:2px;">
                          ✦ {u.points_balance} ({u.points_lifetime})
                        </div>
                      </td>
                      <td>
                        <select
                          value={u.role}
                          onChange={(e) => changeUserRole(u.id, (e.target as HTMLSelectElement).value)}
                          style="height:30px;padding:0 8px;border-radius:6px;border:1px solid var(--border-strong);background:var(--bg-canvas);font-size:0.75rem;"
                        >
                          <option value="learner">学伴</option>
                          <option value="editor">编辑</option>
                          <option value="admin">超管</option>
                        </select>
                      </td>
                      <td style="white-space:nowrap;">
                        <div style="display:flex;gap:6px;">
                          <button
                            type="button"
                            class="btn btn-primary btn-sm"
                            onClick={() => openUserActivity(u.id)}
                          >
                            活动轨迹
                          </button>
                          <button
                            type="button"
                            class="btn btn-secondary btn-sm"
                            onClick={() => {
                              setGxTarget(u);
                              setGxDelta("1");
                              setGxReason("");
                            }}
                          >
                            调GX币
                          </button>
                          <button
                            type="button"
                            class="btn btn-secondary btn-sm"
                            onClick={() => {
                              setPointTarget(u);
                              setPointDelta("100");
                              setPointReason("");
                            }}
                          >
                            调分
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {panelStatus.users !== "ready" && pagedUsers.length === 0 && (
                  <tr><td colSpan={6} style="text-align:center;">{panelNotice("users", () => loadOverview("users"))}</td></tr>
                )}
                {panelStatus.users === "ready" && pagedUsers.length === 0 && (
                  <tr>
                    <td colSpan={6} style="text-align:center;color:var(--ink-muted);padding:20px;">
                      {lookupStudentNumber !== null && !matchingLookup ? "正在查询学号…" : "当前筛选条件下暂无匹配人员。"}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <PaginationBar
            total={filteredUsers.length}
            page={safeUserPage}
            pageSize={userPageSize}
            onPageChange={setUserPage}
            onPageSizeChange={(size) => {
              setUserPageSize(size);
              setUserPage(1);
            }}
          />
        </div>
      )}

      {/* TAB 3: Rewards Catalog Management */}
      {tab === "rewards" && panelStatus.rewards === "ready" && (
        <div class="card" style="display:grid;gap:14px;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <h2 style="margin:0;font-size:1.0625rem;">学分商城礼品目录</h2>
            <button
              type="button"
              class="btn btn-primary btn-sm"
              onClick={() =>
                setEditingReward({
                  id: "",
                  title: "",
                  subtitle: "",
                  description: "",
                  category: "digital",
                  payMode: "gx",
                  gxCoinsCost: 1,
                  pointsCost: 100,
                  stock: -1,
                  requiresShipping: false,
                  deliveryHint: "兑换后凭兑换码联系公众号领取。",
                  isActive: true,
                  sortOrder: 70,
                })
              }
            >
              + 新增礼品
            </button>
          </div>

          <div class="table-scroll">
            <table class="data-table">
              <thead>
                <tr>
                  <th>礼品名称</th>
                  <th>分类</th>
                  <th>商城标价</th>
                  <th>库存 / 已兑</th>
                  <th>状态</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {rewards.map((r) => {
                  const mode = r.pay_mode || "gx";
                  const priceLabel =
                    mode === "gx"
                      ? `${r.gx_coins_cost ?? 1} GX 币`
                      : mode === "both"
                      ? `${r.gx_coins_cost ?? 1} GX + ${r.points_cost} 分`
                      : `${r.points_cost} 学分`;
                  return (
                    <tr key={r.id}>
                      <td>
                        <strong>{r.title}</strong>
                        <div style="font-size:0.75rem;color:var(--ink-muted);">{r.subtitle}</div>
                      </td>
                      <td>{r.category}</td>
                      <td class="tabular" style="font-weight:700;color:var(--accent-amber);white-space:nowrap;">
                        {priceLabel}
                      </td>
                      <td class="tabular">
                        {r.stock < 0 ? "无限" : r.stock} / {r.redeemed_count}
                      </td>
                      <td>
                        <span class={`badge ${r.is_active ? "badge-ok" : "badge-muted"}`}>
                          {r.is_active ? "已上架" : "已下架"}
                        </span>
                      </td>
                      <td>
                        <button
                          type="button"
                          class="btn btn-secondary btn-sm"
                          onClick={() =>
                            setEditingReward({
                              id: r.id,
                              title: r.title,
                              subtitle: r.subtitle,
                              description: r.description,
                              category: r.category,
                              payMode: r.pay_mode || "gx",
                              gxCoinsCost: r.gx_coins_cost ?? 1,
                              pointsCost: r.points_cost,
                              stock: r.stock,
                              requiresShipping: Boolean(r.requires_shipping),
                              deliveryHint: r.delivery_hint,
                              isActive: Boolean(r.is_active),
                              sortOrder: r.sort_order,
                            })
                          }
                        >
                          编辑
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: Redemptions & Errata */}
      {tab === "orders" && panelStatus.orders === "ready" && (
        <div style="display:grid;gap:20px;">
          <div class="card">
            <h2 style="margin:0 0 12px;font-size:1.0625rem;">礼品兑换核销订单</h2>
            {redemptions.length === 0 ? (
              <p style="margin:0;color:var(--ink-muted);font-size:0.875rem;">暂无兑换订单。</p>
            ) : (
              <div class="table-scroll">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>凭证码 / 礼品</th>
                      <th>学伴 / 联系微信</th>
                      <th>收件信息 / 备注</th>
                      <th>状态</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {redemptions.map((o) => (
                      <tr key={o.id}>
                        <td>
                          <div class="mono" style="font-weight:700;color:var(--brand);">
                            {o.voucher_code}
                          </div>
                          <div style="font-size:0.8125rem;">
                            {o.reward_title} (
                            {(o.gx_coins_spent ?? 0) > 0 ? `-${o.gx_coins_spent} GX币` : ""}
                            {(o.gx_coins_spent ?? 0) > 0 && o.points_spent > 0 ? " " : ""}
                            {o.points_spent > 0 ? `-${o.points_spent}分` : ""}
                            )
                          </div>
                        </td>
                        <td>
                          <div>{o.user_nickname || o.user_id}</div>
                          <div class="mono" style="font-size:0.75rem;color:var(--ink-muted);">
                            微信：{o.contact_wechat}
                          </div>
                        </td>
                        <td style="font-size:0.78125rem;">
                          {o.shipping_address ? `${o.recipient_name} ${o.recipient_phone} · ${o.shipping_address}` : "虚拟/服务免邮"}
                          {o.note && <div style="color:var(--ink-muted);">备注：{o.note}</div>}
                          {o.fulfillment_note && <div style="color:var(--ok);">处理：{o.fulfillment_note}</div>}
                        </td>
                        <td>
                          <span
                            class={`badge ${
                              o.status === "fulfilled"
                                ? "badge-ok"
                                : o.status === "pending"
                                ? "badge-amber"
                                : "badge-muted"
                            }`}
                          >
                            {o.status === "fulfilled" ? "已发放" : o.status === "pending" ? "待处理" : "已取消退分"}
                          </span>
                        </td>
                        <td style="white-space:nowrap;">
                          {o.status === "pending" && (
                            <>
                              <button
                                type="button"
                                class="btn btn-primary btn-sm"
                                onClick={() => handleOrder(o.id, "fulfilled")}
                              >
                                标记已发
                              </button>{" "}
                              <button
                                type="button"
                                class="btn btn-ghost btn-sm"
                                style="color:var(--err);"
                                onClick={() => handleOrder(o.id, "cancelled")}
                              >
                                取消退分
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div class="card">
            <h2 style="margin:0 0 12px;font-size:1.0625rem;">读者勘误反馈</h2>
            {errata.length === 0 ? (
              <p style="margin:0;color:var(--ink-muted);font-size:0.875rem;">暂无勘误记录。</p>
            ) : (
              <div class="table-scroll">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>对象</th>
                      <th>勘误描述</th>
                      <th>状态</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {errata.map((e) => (
                      <tr key={e.id}>
                        <td class="mono" style="font-size:0.75rem;">
                          {e.entity_type} / {e.entity_id}
                        </td>
                        <td style="font-size:0.84375rem;">{e.description}</td>
                        <td>
                          <span class="badge badge-muted">{e.status}</span>
                        </td>
                        <td style="white-space:nowrap;">
                          {e.status === "open" && (
                            <>
                              <button
                                type="button"
                                class="btn btn-primary btn-sm"
                                onClick={() => handleErrata(e.id, "resolved")}
                              >
                                已采纳
                              </button>{" "}
                              <button
                                type="button"
                                class="btn btn-ghost btn-sm"
                                onClick={() => handleErrata(e.id, "dismissed")}
                              >
                                忽略
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal: Edit Document */}
      {editingDoc && (
        <div class="modal-backdrop" onClick={(e) => e.target === e.currentTarget && setEditingDoc(null)}>
          <div class="modal-box" style="max-width:760px;max-height:85vh;overflow-y:auto;padding:24px;">
            <form onSubmit={saveDoc} style="display:grid;gap:12px;">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <h3 class="serif" style="margin:0;">编辑文档：{editingDoc.id}</h3>
                <button type="button" class="btn btn-ghost btn-sm" onClick={() => setEditingDoc(null)}>✕</button>
              </div>
              <div class="grid-3">
                <div>
                  <label style="font-size:0.75rem;color:var(--ink-muted);">栏目</label>
                  <select
                    value={editingDoc.series}
                    onChange={(e) => setEditingDoc({ ...editingDoc, series: (e.target as HTMLSelectElement).value as "study" | "notes" | "blog" })}
                    style="width:100%;height:36px;padding:0 8px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
                  >
                    <option value="study">学习笔记</option>
                    <option value="notes">教材改写版</option>
                    <option value="blog">博客</option>
                  </select>
                </div>
                <div>
                  <label style="font-size:0.75rem;color:var(--ink-muted);">路由 Slug</label>
                  <input
                    type="text"
                    required
                    value={editingDoc.slug}
                    onInput={(e) => setEditingDoc({ ...editingDoc, slug: (e.target as HTMLInputElement).value })}
                    style="width:100%;height:36px;padding:0 10px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
                  />
                </div>
                <div>
                  <label style="font-size:0.75rem;color:var(--ink-muted);">章节号（如 9）</label>
                  <input
                    type="text"
                    value={editingDoc.chapterCode}
                    onInput={(e) => setEditingDoc({ ...editingDoc, chapterCode: (e.target as HTMLInputElement).value })}
                    style="width:100%;height:36px;padding:0 10px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
                  />
                </div>
              </div>
              <div class="grid-2">
                <div>
                  <label style="font-size:0.75rem;color:var(--ink-muted);">完整标题</label>
                  <input
                    type="text"
                    required
                    value={editingDoc.title}
                    onInput={(e) => setEditingDoc({ ...editingDoc, title: (e.target as HTMLInputElement).value })}
                    style="width:100%;height:36px;padding:0 10px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
                  />
                </div>
                <div>
                  <label style="font-size:0.75rem;color:var(--ink-muted);">主题简称</label>
                  <input
                    type="text"
                    value={editingDoc.subject}
                    onInput={(e) => setEditingDoc({ ...editingDoc, subject: (e.target as HTMLInputElement).value })}
                    style="width:100%;height:36px;padding:0 10px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
                  />
                </div>
              </div>
              <div class="grid-2">
                <div>
                  <label style="font-size:0.75rem;color:var(--ink-muted);">章节路径</label>
                  <input
                    type="text"
                    value={editingDoc.chapterPath}
                    onInput={(e) => setEditingDoc({ ...editingDoc, chapterPath: (e.target as HTMLInputElement).value })}
                    style="width:100%;height:36px;padding:0 10px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
                  />
                </div>
                <div>
                  <label style="font-size:0.75rem;color:var(--ink-muted);">公众号原文链接（选填）</label>
                  <input
                    type="url"
                    value={editingDoc.publishedUrl}
                    onInput={(e) => setEditingDoc({ ...editingDoc, publishedUrl: (e.target as HTMLInputElement).value })}
                    style="width:100%;height:36px;padding:0 10px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
                  />
                </div>
              </div>
              <div>
                <label style="font-size:0.75rem;color:var(--ink-muted);">摘要</label>
                <textarea
                  rows={2}
                  value={editingDoc.summary}
                  onInput={(e) => setEditingDoc({ ...editingDoc, summary: (e.target as HTMLTextAreaElement).value })}
                  style="width:100%;padding:8px 10px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
                />
              </div>
              <div>
                <label style="font-size:0.75rem;color:var(--ink-muted);">正文 HTML</label>
                <textarea
                  rows={8}
                  value={editingDoc.bodyHtml}
                  onInput={(e) => setEditingDoc({ ...editingDoc, bodyHtml: (e.target as HTMLTextAreaElement).value })}
                  style="width:100%;padding:8px 10px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);font-family:var(--font-mono);font-size:0.78125rem;"
                />
              </div>
              <div>
                <label style="font-size:0.75rem;color:var(--ink-muted);">第四版教材定位说明</label>
                <input
                  type="text"
                  value={editingDoc.textbookRef}
                  onInput={(e) => setEditingDoc({ ...editingDoc, textbookRef: (e.target as HTMLInputElement).value })}
                  style="width:100%;height:36px;padding:0 10px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
                />
              </div>
              <div style="display:flex;justify-content:flex-end;gap:10px;">
                <button type="button" class="btn btn-secondary btn-sm" onClick={() => setEditingDoc(null)}>取消</button>
                <button type="submit" class="btn btn-primary btn-sm">保存文档并生效</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Edit Reward */}
      {editingReward && (
        <div class="modal-backdrop" onClick={(e) => e.target === e.currentTarget && setEditingReward(null)}>
          <div class="modal-box" style="padding:24px;">
            <form onSubmit={saveReward} style="display:grid;gap:12px;">
              <h3 class="serif" style="margin:0;">{editingReward.id ? "编辑礼品" : "新增礼品"}</h3>
              <input
                type="text"
                required
                placeholder="礼品名称"
                value={editingReward.title}
                onInput={(e) => setEditingReward({ ...editingReward, title: (e.target as HTMLInputElement).value })}
                style="width:100%;height:38px;padding:0 12px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
              />
              <input
                type="text"
                placeholder="副标题亮点"
                value={editingReward.subtitle}
                onInput={(e) => setEditingReward({ ...editingReward, subtitle: (e.target as HTMLInputElement).value })}
                style="width:100%;height:38px;padding:0 12px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
              />
              <textarea
                rows={3}
                placeholder="礼品详情说明"
                value={editingReward.description}
                onInput={(e) => setEditingReward({ ...editingReward, description: (e.target as HTMLTextAreaElement).value })}
                style="width:100%;padding:8px 12px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
              />
              <div class="grid-2">
                <div>
                  <label style="font-size:0.75rem;color:var(--ink-muted);">分类</label>
                  <select
                    value={editingReward.category}
                    onChange={(e) => setEditingReward({ ...editingReward, category: (e.target as HTMLSelectElement).value as "digital" | "service" | "physical" })}
                    style="width:100%;height:36px;padding:0 8px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
                  >
                    <option value="digital">电子资料</option>
                    <option value="service">人工服务</option>
                    <option value="physical">实体礼品</option>
                  </select>
                </div>
                <div>
                  <label style="font-size:0.75rem;color:var(--ink-muted);">支付货币</label>
                  <select
                    value={editingReward.payMode}
                    onChange={(e) => setEditingReward({ ...editingReward, payMode: (e.target as HTMLSelectElement).value as "gx" | "points" | "both" })}
                    style="width:100%;height:36px;padding:0 8px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
                  >
                    <option value="gx">GX 币购物（推荐）</option>
                    <option value="points">纯学分兑换</option>
                    <option value="both">GX 币 + 学分双币</option>
                  </select>
                </div>
              </div>
              <div class="grid-3">
                <div>
                  <label style="font-size:0.75rem;color:var(--ink-muted);">所需 GX 币</label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={editingReward.gxCoinsCost}
                    onInput={(e) => setEditingReward({ ...editingReward, gxCoinsCost: Number((e.target as HTMLInputElement).value) })}
                    style="width:100%;height:36px;padding:0 10px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
                  />
                </div>
                <div>
                  <label style="font-size:0.75rem;color:var(--ink-muted);">所需学分（纯学分/双币时生效）</label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={editingReward.pointsCost}
                    onInput={(e) => setEditingReward({ ...editingReward, pointsCost: Number((e.target as HTMLInputElement).value) })}
                    style="width:100%;height:36px;padding:0 10px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
                  />
                </div>
                <div>
                  <label style="font-size:0.75rem;color:var(--ink-muted);">库存 (-1 无限)</label>
                  <input
                    type="number"
                    min={-1}
                    required
                    value={editingReward.stock}
                    onInput={(e) => setEditingReward({ ...editingReward, stock: Number((e.target as HTMLInputElement).value) })}
                    style="width:100%;height:36px;padding:0 10px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
                  />
                </div>
              </div>
              <input
                type="text"
                placeholder="发放/核销指引说明"
                value={editingReward.deliveryHint}
                onInput={(e) => setEditingReward({ ...editingReward, deliveryHint: (e.target as HTMLInputElement).value })}
                style="width:100%;height:38px;padding:0 12px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
              />
              <div style="display:flex;gap:18px;font-size:0.84375rem;">
                <label style="display:flex;align-items:center;gap:6px;">
                  <input
                    type="checkbox"
                    checked={editingReward.requiresShipping}
                    onChange={(e) => setEditingReward({ ...editingReward, requiresShipping: (e.target as HTMLInputElement).checked })}
                  />
                  需填写收货地址
                </label>
                <label style="display:flex;align-items:center;gap:6px;">
                  <input
                    type="checkbox"
                    checked={editingReward.isActive}
                    onChange={(e) => setEditingReward({ ...editingReward, isActive: (e.target as HTMLInputElement).checked })}
                  />
                  上架展示
                </label>
              </div>
              <div style="display:flex;justify-content:flex-end;gap:10px;">
                <button type="button" class="btn btn-secondary btn-sm" onClick={() => setEditingReward(null)}>取消</button>
                <button type="submit" class="btn btn-primary btn-sm">保存礼品</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Manual GX Coin Adjustment */}
      {gxTarget && (
        <div class="modal-backdrop" onClick={(e) => e.target === e.currentTarget && setGxTarget(null)}>
          <div class="modal-box" style="max-width:420px;padding:24px;">
            <form onSubmit={submitGxAdjust} style="display:grid;gap:12px;">
              <h3 class="serif" style="margin:0;">调整 GX 币 · {gxTarget.nickname}</h3>
              <div style="font-size:0.8125rem;color:var(--ink-muted);">
                当前可用 GX 币：<strong>{gxTarget.gx_coins_balance ?? 0}</strong> 枚（正数发放，负数扣减）
              </div>
              <input
                type="number"
                required
                value={gxDelta}
                onInput={(e) => setGxDelta((e.target as HTMLInputElement).value)}
                placeholder="例如 1 或 -1"
                style="width:100%;height:38px;padding:0 12px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
              />
              <input
                type="text"
                required
                value={gxReason}
                onInput={(e) => setGxReason((e.target as HTMLInputElement).value)}
                placeholder="填写发放/扣减原因（记入 GX 币流水）"
                style="width:100%;height:38px;padding:0 12px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
              />
              <div style="display:flex;justify-content:flex-end;gap:10px;">
                <button type="button" class="btn btn-secondary btn-sm" onClick={() => setGxTarget(null)}>取消</button>
                <button type="submit" class="btn btn-primary btn-sm">确认调整</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Manual Points Adjustment */}
      {pointTarget && (
        <div class="modal-backdrop" onClick={(e) => e.target === e.currentTarget && setPointTarget(null)}>
          <div class="modal-box" style="max-width:420px;padding:24px;">
            <form onSubmit={submitPointAdjust} style="display:grid;gap:12px;">
              <h3 class="serif" style="margin:0;">调整学分 · {pointTarget.nickname}</h3>
              <div style="font-size:0.8125rem;color:var(--ink-muted);">
                当前可用学分：<strong>{pointTarget.points_balance}</strong>（正数加分，负数扣分）
              </div>
              <input
                type="number"
                required
                value={pointDelta}
                onInput={(e) => setPointDelta((e.target as HTMLInputElement).value)}
                placeholder="例如 100 或 -50"
                style="width:100%;height:38px;padding:0 12px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
              />
              <input
                type="text"
                required
                value={pointReason}
                onInput={(e) => setPointReason((e.target as HTMLInputElement).value)}
                placeholder="填写调分原因（会记入学伴学分流水）"
                style="width:100%;height:38px;padding:0 12px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
              />
              <div style="display:flex;justify-content:flex-end;gap:10px;">
                <button type="button" class="btn btn-secondary btn-sm" onClick={() => setPointTarget(null)}>取消</button>
                <button type="submit" class="btn btn-primary btn-sm">确认调整</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Compose / Edit Site Message */}
      {editingMsg && (
        <div class="modal-backdrop" onClick={(e) => e.target === e.currentTarget && setEditingMsg(null)}>
          <div class="modal-box" style="max-width:600px;padding:24px;max-height:88vh;overflow-y:auto;">
            <form onSubmit={saveSiteMessage} style="display:grid;gap:12px;">
              <h3 class="serif" style="margin:0;">
                {editingMsg.id ? "编辑站内信" : "发送站内信（统一群发 / 指定学伴）"}
              </h3>

              <div class="grid-2">
                <div>
                  <label style="font-size:0.75rem;color:var(--ink-muted);display:block;margin-bottom:4px;">发送范围</label>
                  <select
                    value={editingMsg.recipientUserId}
                    onChange={(e) =>
                      setEditingMsg({ ...editingMsg, recipientUserId: (e.target as HTMLSelectElement).value })
                    }
                    style="width:100%;height:38px;padding:0 10px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
                  >
                    <option value="">全站全体学伴统一群发</option>
                    {users.map((u) => (
                      <option key={u.id} value={u.id}>
                        指定学伴：{u.nickname} ({u.id.slice(0, 10)})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label style="font-size:0.75rem;color:var(--ink-muted);display:block;margin-bottom:4px;">消息分类</label>
                  <select
                    value={editingMsg.category}
                    onChange={(e) =>
                      setEditingMsg({
                        ...editingMsg,
                        category: (e.target as HTMLSelectElement).value as typeof editingMsg.category,
                      })
                    }
                    style="width:100%;height:38px;padding:0 10px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
                  >
                    <option value="notice">系统通知</option>
                    <option value="update">内容更新公告</option>
                    <option value="exam">备考提醒</option>
                    <option value="personal">专属通知</option>
                  </select>
                </div>
              </div>

              <input
                type="text"
                required
                maxLength={120}
                placeholder="站内信标题（例如：学习笔记与改写版已更新至 v1.0.3）"
                value={editingMsg.title}
                onInput={(e) => setEditingMsg({ ...editingMsg, title: (e.target as HTMLInputElement).value })}
                style="width:100%;height:38px;padding:0 12px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
              />

              <textarea
                rows={6}
                required
                maxLength={4000}
                placeholder="输入站内信正文内容（支持多段落换行）"
                value={editingMsg.body}
                onInput={(e) => setEditingMsg({ ...editingMsg, body: (e.target as HTMLTextAreaElement).value })}
                style="width:100%;padding:10px 12px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);line-height:1.7;"
              />

              <input
                type="text"
                placeholder="可选跳转链接（例如 /study/65/ 或 https://rkgx.cc/learn/）"
                value={editingMsg.linkUrl}
                onInput={(e) => setEditingMsg({ ...editingMsg, linkUrl: (e.target as HTMLInputElement).value })}
                style="width:100%;height:38px;padding:0 12px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
              />

              <div style="display:flex;gap:18px;font-size:0.84375rem;">
                <label style="display:flex;align-items:center;gap:6px;">
                  <input
                    type="checkbox"
                    checked={editingMsg.isPinned}
                    onChange={(e) => setEditingMsg({ ...editingMsg, isPinned: (e.target as HTMLInputElement).checked })}
                  />
                  置顶展示
                </label>
                <label style="display:flex;align-items:center;gap:6px;">
                  <input
                    type="checkbox"
                    checked={editingMsg.isPublished}
                    onChange={(e) =>
                      setEditingMsg({ ...editingMsg, isPublished: (e.target as HTMLInputElement).checked })
                    }
                  />
                  立即对外发出
                </label>
              </div>

              <div style="display:flex;justify-content:flex-end;gap:10px;">
                <button type="button" class="btn btn-secondary btn-sm" onClick={() => setEditingMsg(null)}>
                  取消
                </button>
                <button type="submit" class="btn btn-primary btn-sm">
                  {editingMsg.id ? "保存修改" : "确认发出"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Admin Ticket Conversation & Reply */}
      {activeAdminTicket && (
        <div
          class="modal-backdrop"
          onClick={(e) => e.target === e.currentTarget && setActiveAdminTicket(null)}
        >
          <div class="modal-box" style="max-width:680px;padding:24px;max-height:88vh;overflow-y:auto;">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:14px;">
              <div>
                <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:6px;">
                  <span class="mono" style="font-size:0.75rem;font-weight:700;">{activeAdminTicket.ticket_no}</span>
                  <span class="badge badge-muted">
                    学伴：{activeAdminTicket.user_nickname || activeAdminTicket.user_id}
                  </span>
                  <span class="badge badge-muted">
                    {TKT_CAT_LABEL[activeAdminTicket.category] || activeAdminTicket.category}
                  </span>
                </div>
                <h3 class="serif" style="margin:0;font-size:1.1875rem;">{activeAdminTicket.subject}</h3>
                {activeAdminTicket.related_url && (
                  <div style="font-size:0.78125rem;color:var(--ink-muted);margin-top:4px;">
                    关联位置：{activeAdminTicket.related_url}
                  </div>
                )}
              </div>
              <button type="button" class="btn btn-ghost btn-sm" onClick={() => setActiveAdminTicket(null)}>
                关闭
              </button>
            </div>

            <div style="display:grid;gap:12px;padding:14px 0;border-top:1px solid var(--border-hairline);border-bottom:1px solid var(--border-hairline);max-height:44vh;overflow-y:auto;">
              {adminTicketReplies.map((r) => {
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
                        {isAdmin ? `超管 (${r.sender_nickname || "管理员"})` : `学伴 (${r.sender_nickname || "提问者"})`}
                      </strong>
                      <span class="mono" style="color:var(--ink-muted);">
                        {fmtTime(r.created_at)}
                      </span>
                    </div>
                    <div style="font-size:0.875rem;line-height:1.75;white-space:pre-wrap;">{r.body}</div>
                  </div>
                );
              })}
            </div>

            <div style="display:grid;gap:10px;margin-top:14px;">
              <textarea
                rows={4}
                placeholder="输入给该学伴的工单回复内容…"
                value={adminReplyText}
                onInput={(e) => setAdminReplyText((e.target as HTMLTextAreaElement).value)}
                style="width:100%;padding:10px 12px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
              />
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                {activeAdminTicket.status !== "closed" ? (
                  <button
                    type="button"
                    class="btn btn-ghost btn-sm"
                    onClick={() => closeAdminTicketDirectly(activeAdminTicket.id)}
                  >
                    直接完结工单
                  </button>
                ) : (
                  <span style="font-size:0.78125rem;color:var(--ink-muted);">该工单当前已完结（发送回复可重新通知学伴）</span>
                )}
                <div style="display:flex;gap:8px;">
                  <button
                    type="button"
                    class="btn btn-secondary btn-sm"
                    disabled={adminReplyBusy || !adminReplyText.trim()}
                    onClick={() => sendAdminTicketReply(true)}
                  >
                    回复并结单
                  </button>
                  <button
                    type="button"
                    class="btn btn-primary btn-sm"
                    disabled={adminReplyBusy || !adminReplyText.trim()}
                    onClick={() => sendAdminTicketReply(false)}
                  >
                    {adminReplyBusy ? "发送中…" : "发送回复"}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Modal: Per-User Activity Detail */}
      {(activityLoading || activityDetail) && (
        <div
          class="modal-backdrop"
          onClick={(e) => e.target === e.currentTarget && !activityLoading && setActivityDetail(null)}
        >
          <div class="modal-box" style="max-width:740px;padding:24px;max-height:88vh;overflow-y:auto;">
            {activityLoading && !activityDetail ? (
              <div style="padding:36px;text-align:center;color:var(--ink-muted);">正在加载该学伴的站内活动记录…</div>
            ) : (
              activityDetail && (
                <div style="display:grid;gap:16px;">
                  <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;">
                    <div>
                      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                        <h3 class="serif" style="margin:0;font-size:1.25rem;">
                          {activityDetail.user.nickname}
                        </h3>
                        <span class="badge badge-brand">{activityDetail.user.role}</span>
                        {activityDetail.identities.length > 0 && <span class="badge badge-ok">微信已绑定</span>}
                        {activityDetail.credential && (
                          <span class="badge badge-muted">账号：{activityDetail.credential.login_id}</span>
                        )}
                      </div>
                      <div class="mono" style="font-size:0.75rem;color:var(--ink-muted);margin-top:4px;">
                        ID：{activityDetail.user.id} · 注册于 {fmtTime(activityDetail.user.created_at)} · 目标考期：{activityDetail.user.target_exam}
                      </div>
                      <div style="font-size:0.8125rem;color:var(--ink-secondary);margin-top:6px;">
                        推荐人：{activityDetail.referral?.referrer_name ?? (activityDetail.referral?.referred_at ? "已注销" : "尚未绑定")}
                        {activityDetail.referral?.referrer_id && `（${activityDetail.referral.referrer_id}）`}
                        {" · "}已推荐 {activityDetail.referral?.referral_count ?? 0} 人
                      </div>
                    </div>
                    <button type="button" class="btn btn-ghost btn-sm" onClick={() => setActivityDetail(null)}>
                      关闭
                    </button>
                  </div>

                  {/* Summary metrics */}
                  <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:10px;">
                    <div style="padding:10px 12px;border-radius:10px;background:var(--bg-subtle);">
                      <div style="font-size:0.71875rem;color:var(--ink-muted);">可用 / 累计学分</div>
                      <div class="tabular" style="font-size:1.0625rem;font-weight:700;color:var(--accent-amber);margin-top:2px;">
                        {activityDetail.user.points_balance} / {activityDetail.user.points_lifetime}
                      </div>
                    </div>
                    <div style="padding:10px 12px;border-radius:10px;background:var(--bg-subtle);">
                      <div style="font-size:0.71875rem;color:var(--ink-muted);">最近作答记录</div>
                      <div class="tabular" style="font-size:1.0625rem;font-weight:700;color:var(--brand);margin-top:2px;">
                        {activityDetail.attempts.length} 条
                      </div>
                    </div>
                    <div style="padding:10px 12px;border-radius:10px;background:var(--bg-subtle);">
                      <div style="font-size:0.71875rem;color:var(--ink-muted);">收藏 / 草稿</div>
                      <div class="tabular" style="font-size:1.0625rem;font-weight:700;margin-top:2px;">
                        {activityDetail.bookmarks.length} / {activityDetail.drafts.length}
                      </div>
                    </div>
                    <div style="padding:10px 12px;border-radius:10px;background:var(--bg-subtle);">
                      <div style="font-size:0.71875rem;color:var(--ink-muted);">连续打卡</div>
                      <div class="tabular" style="font-size:1.0625rem;font-weight:700;margin-top:2px;">
                        {activityDetail.user.checkin_streak} 天
                      </div>
                    </div>
                  </div>

                  {/* Sub-tabs */}
                  <div style="display:flex;gap:8px;flex-wrap:wrap;border-bottom:1px solid var(--border-hairline);padding-bottom:10px;">
                    <button
                      type="button"
                      class={`pill-link ${activityModalTab === "ledger" ? "active" : ""}`}
                      onClick={() => setActivityModalTab("ledger")}
                    >
                      学习与学分动态 ({activityDetail.ledger.length})
                    </button>
                    <button
                      type="button"
                      class={`pill-link ${activityModalTab === "views" ? "active" : ""}`}
                      onClick={() => setActivityModalTab("views")}
                    >
                      文档阅读记录 ({activityDetail.views?.length ?? 0})
                    </button>
                    <button
                      type="button"
                      class={`pill-link ${activityModalTab === "attempts" ? "active" : ""}`}
                      onClick={() => setActivityModalTab("attempts")}
                    >
                      答题作答明细 ({activityDetail.attempts.length})
                    </button>
                    <button
                      type="button"
                      class={`pill-link ${activityModalTab === "saved" ? "active" : ""}`}
                      onClick={() => setActivityModalTab("saved")}
                    >
                      收藏 / 草稿 / 工单 ({activityDetail.bookmarks.length + activityDetail.drafts.length + activityDetail.tickets.length})
                    </button>
                  </div>

                  {activityModalTab === "views" && (
                    <div style="display:grid;gap:8px;">
                      {(activityDetail.views || []).length === 0 ? (
                        <div style="font-size:0.8125rem;color:var(--ink-muted);padding:12px 0;">暂无文档浏览记录。</div>
                      ) : (
                        (activityDetail.views || []).map((v) => (
                          <div
                            key={v.id}
                            style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:8px 12px;border-radius:9px;background:var(--bg-subtle);font-size:0.8125rem;"
                          >
                            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                              <span class="badge badge-brand">
                                {v.series === "study" ? "笔记" : v.series === "notes" ? "改写" : "博客"}
                              </span>
                              <span>{v.title || v.article_id}</span>
                            </div>
                            <span class="mono" style="font-size:0.71875rem;color:var(--ink-muted);white-space:nowrap;">
                              {fmtTime(v.created_at)}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  )}

                  {activityModalTab === "ledger" && (
                    <div style="display:grid;gap:8px;">
                      {activityDetail.ledger.length === 0 ? (
                        <div style="font-size:0.8125rem;color:var(--ink-muted);padding:12px 0;">暂无学习或学分动态。</div>
                      ) : (
                        activityDetail.ledger.map((item) => {
                          const meta = ACTIVITY_META[item.event_type] || { label: item.event_type, cls: "badge-muted" };
                          return (
                            <div
                              key={item.id}
                              style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:8px 12px;border-radius:9px;background:var(--bg-subtle);font-size:0.8125rem;"
                            >
                              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                                <span class={`badge ${meta.cls}`}>{meta.label}</span>
                                <span>{item.title}</span>
                              </div>
                              <div style="display:flex;align-items:center;gap:10px;white-space:nowrap;">
                                <strong class="tabular" style={`color:${item.delta >= 0 ? "var(--ok)" : "var(--err)"};`}>
                                  {item.delta >= 0 ? `+${item.delta}` : item.delta}
                                </strong>
                                <span class="mono" style="font-size:0.71875rem;color:var(--ink-muted);">
                                  {fmtTime(item.created_at)}
                                </span>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}

                  {activityModalTab === "attempts" && (
                    <div class="table-scroll">
                      {activityDetail.attempts.length === 0 ? (
                        <div style="font-size:0.8125rem;color:var(--ink-muted);padding:12px 0;">该学伴暂未提交过作答。</div>
                      ) : (
                        <table class="data-table">
                          <thead>
                            <tr>
                              <th>时间</th>
                              <th>题目 ID</th>
                              <th>题库 / 章节</th>
                              <th>结果</th>
                              <th>耗时</th>
                            </tr>
                          </thead>
                          <tbody>
                            {activityDetail.attempts.map((a) => (
                              <tr key={a.id}>
                                <td class="mono" style="font-size:0.71875rem;color:var(--ink-muted);white-space:nowrap;">
                                  {fmtTime(a.created_at)}
                                </td>
                                <td class="mono" style="font-size:0.75rem;">{a.question_id}</td>
                                <td style="font-size:0.75rem;color:var(--ink-secondary);">
                                  {a.bank_type} {a.chapter_code ? `· ${a.chapter_code}` : ""}
                                </td>
                                <td>
                                  <span class={`badge ${a.is_correct ? "badge-ok" : "badge-err"}`}>
                                    {a.is_correct ? "正确" : "错误"}
                                  </span>
                                  {a.is_guessed === 1 && (
                                    <span class="badge badge-amber" style="margin-left:4px;">蒙对</span>
                                  )}
                                </td>
                                <td class="tabular" style="font-size:0.75rem;color:var(--ink-muted);">
                                  {a.duration_ms > 0 ? `${Math.round(a.duration_ms / 1000)}s` : "—"}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  )}

                  {activityModalTab === "saved" && (
                    <div style="display:grid;gap:14px;">
                      <div>
                        <div style="font-size:0.8125rem;font-weight:700;margin-bottom:6px;">
                          收藏记录 ({activityDetail.bookmarks.length})
                        </div>
                        {activityDetail.bookmarks.length === 0 ? (
                          <div style="font-size:0.78125rem;color:var(--ink-muted);">暂无收藏。</div>
                        ) : (
                          <div style="display:flex;flex-wrap:wrap;gap:6px;">
                            {activityDetail.bookmarks.map((b, i) => (
                              <span key={i} class="badge badge-muted">
                                {b.entity_type}: {b.entity_id}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <div>
                        <div style="font-size:0.8125rem;font-weight:700;margin-bottom:6px;">
                          案例/论文草稿 ({activityDetail.drafts.length})
                        </div>
                        {activityDetail.drafts.length === 0 ? (
                          <div style="font-size:0.78125rem;color:var(--ink-muted);">暂无草稿。</div>
                        ) : (
                          <div style="display:grid;gap:6px;">
                            {activityDetail.drafts.map((d, i) => (
                              <div
                                key={i}
                                style="padding:7px 10px;border-radius:8px;background:var(--bg-subtle);font-size:0.78125rem;display:flex;justify-content:space-between;"
                              >
                                <span>
                                  {d.target_type} · {d.target_id}（{d.content_len} 字）
                                </span>
                                <span class="mono" style="color:var(--ink-muted);">{fmtTime(d.updated_at)}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div>
                        <div style="font-size:0.8125rem;font-weight:700;margin-bottom:6px;">
                          提交工单 ({activityDetail.tickets.length})
                        </div>
                        {activityDetail.tickets.length === 0 ? (
                          <div style="font-size:0.78125rem;color:var(--ink-muted);">暂无工单。</div>
                        ) : (
                          <div style="display:grid;gap:6px;">
                            {activityDetail.tickets.map((t) => (
                              <div
                                key={t.id}
                                style="padding:7px 10px;border-radius:8px;background:var(--bg-subtle);font-size:0.78125rem;display:flex;justify-content:space-between;"
                              >
                                <span>
                                  [{t.ticket_no}] {t.subject}
                                </span>
                                <span class="mono" style="color:var(--ink-muted);">{fmtTime(t.updated_at)}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )
            )}
          </div>
        </div>
      )}
    </div>
  );
}
