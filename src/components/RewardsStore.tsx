import { useState } from "preact/hooks";
import { formatBeijingTime } from "@/lib/time";

export interface RewardItem {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  category: "digital" | "service" | "physical";
  points_cost: number;
  gx_coins_cost: number;
  pay_mode: "gx" | "points" | "both";
  stock: number;
  redeemed_count: number;
  requires_shipping: number;
  delivery_hint: string;
}

export interface LedgerEntry {
  id: string;
  event_type: string;
  delta: number;
  balance_after: number;
  title: string;
  created_at: string;
}

export interface GxLedgerEntry {
  id: string;
  event_type: string;
  delta: number;
  balance_after: number;
  title: string;
  biz_date: string;
  rank_no: number | null;
  created_at: string;
}

export interface RedemptionEntry {
  id: string;
  voucher_code: string;
  reward_title: string;
  points_spent: number;
  gx_coins_spent: number;
  status: "pending" | "fulfilled" | "cancelled";
  contact_wechat: string;
  created_at: string;
}

interface Props {
  isLoggedIn: boolean;
  initialBalance: number;
  initialLifetime: number;
  initialGxBalance: number;
  initialGxLifetime: number;
  initialStreak: number;
  checkedInToday: boolean;
  todayEarned: number;
  rewards: RewardItem[];
  ledger: LedgerEntry[];
  gxLedger: GxLedgerEntry[];
  redemptions: RedemptionEntry[];
}

function getCostParts(item: RewardItem) {
  const mode = item.pay_mode || "gx";
  return {
    mode,
    gx: mode === "gx" || mode === "both" ? Math.max(0, item.gx_coins_cost || 0) : 0,
    pts: mode === "points" || mode === "both" ? Math.max(0, item.points_cost || 0) : 0,
  };
}

function formatCostText(gx: number, pts: number) {
  if (gx > 0 && pts > 0) return `${gx} GX 币 + ${pts} 积分`;
  if (gx > 0) return `${gx} GX 币`;
  return `${pts} 积分`;
}

const CAT_LABEL: Record<string, { label: string; cls: string }> = {
  digital: { label: "电子精排资料", cls: "badge-brand" },
  service: { label: "1对1 辅导服务", cls: "badge-amber" },
  physical: { label: "实体包邮好礼", cls: "badge-ok" },
};

const STATUS_LABEL: Record<string, { label: string; cls: string }> = {
  pending: { label: "待核销/发货", cls: "badge-amber" },
  fulfilled: { label: "已发放", cls: "badge-ok" },
  cancelled: { label: "已取消退分", cls: "badge-muted" },
};

export default function RewardsStore(props: Props) {
  const [balance, setBalance] = useState(props.initialBalance);
  const [lifetime, setLifetime] = useState(props.initialLifetime);
  const [gxBalance, setGxBalance] = useState(props.initialGxBalance);
  const [gxLifetime] = useState(props.initialGxLifetime);
  const [streak, setStreak] = useState(props.initialStreak);
  const [checkedIn, setCheckedIn] = useState(props.checkedInToday);
  const [todayEarned, setTodayEarned] = useState(props.todayEarned);
  const [checkinMsg, setCheckinMsg] = useState("");
  const [checkinBusy, setCheckinBusy] = useState(false);

  const [tab, setTab] = useState<"catalog" | "orders" | "gx_ledger" | "ledger">("catalog");
  const [catFilter, setCatFilter] = useState<"all" | "digital" | "service" | "physical">("all");
  const [rewards, setRewards] = useState(props.rewards);
  const [redemptions, setRedemptions] = useState(props.redemptions);
  const [ledger, setLedger] = useState(props.ledger);
  const [gxLedger, setGxLedger] = useState(props.gxLedger);

  // Redeem modal state
  const [activeReward, setActiveReward] = useState<RewardItem | null>(null);
  const [contactWechat, setContactWechat] = useState("");
  const [recipientName, setRecipientName] = useState("");
  const [recipientPhone, setRecipientPhone] = useState("");
  const [shippingAddress, setShippingAddress] = useState("");
  const [note, setNote] = useState("");
  const [redeemBusy, setRedeemBusy] = useState(false);
  const [redeemError, setRedeemError] = useState("");
  const [redeemSuccess, setRedeemSuccess] = useState<{ voucherCode: string; rewardTitle: string } | null>(null);

  async function doCheckin() {
    if (!props.isLoggedIn) {
      window.location.href = "/login/?next=/rewards/";
      return;
    }
    if (checkedIn || checkinBusy) return;
    setCheckinBusy(true);
    try {
      const res = await fetch("/api/v1/points/checkin", { method: "POST" });
      const data = (await res.json()) as {
        ok?: boolean;
        awarded?: number;
        bonusAwarded?: number;
        streak?: number;
        balance?: number;
      };
      if (res.ok && data.ok) {
        const gained = (data.awarded || 0) + (data.bonusAwarded || 0);
        setCheckedIn(true);
        if (typeof data.balance === "number") setBalance(data.balance);
        setLifetime((v) => v + gained);
        setTodayEarned((v) => v + gained);
        if (typeof data.streak === "number") setStreak(data.streak);
        setCheckinMsg(
          data.bonusAwarded
            ? `签到成功！+${data.awarded} 分 + 连续 7 天额外奖励 +${data.bonusAwarded} 分`
            : `签到成功！+${gained} 积分已入账`
        );
        if (gained > 0) {
          setLedger((prev) => [
            {
              id: `local-${Date.now()}`,
              event_type: "checkin",
              delta: gained,
              balance_after: data.balance ?? balance + gained,
              title: `每日签到（连续第 ${data.streak || 1} 天）`,
              created_at: new Date().toISOString(),
            },
            ...prev,
          ]);
        }
      }
    } finally {
      setCheckinBusy(false);
    }
  }

  async function submitRedeem(e: Event) {
    e.preventDefault();
    if (!activeReward || redeemBusy) return;
    setRedeemBusy(true);
    setRedeemError("");
    try {
      const res = await fetch("/api/v1/rewards/redeem", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rewardId: activeReward.id,
          contactWechat: contactWechat.trim(),
          recipientName: recipientName.trim(),
          recipientPhone: recipientPhone.trim(),
          shippingAddress: shippingAddress.trim(),
          note: note.trim(),
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        voucherCode?: string;
        balance?: number;
        gxBalance?: number;
        pointsSpent?: number;
        gxCoinsSpent?: number;
        rewardTitle?: string;
        redemptionId?: string;
      };
      if (!res.ok || !data.ok) {
        setRedeemError(data.error || "兑换失败，请稍后重试");
        return;
      }
      const { gx, pts } = getCostParts(activeReward);
      const spentPts = data.pointsSpent ?? pts;
      const spentGx = data.gxCoinsSpent ?? gx;
      const nextPts = data.balance ?? Math.max(0, balance - spentPts);
      const nextGx = data.gxBalance ?? Math.max(0, gxBalance - spentGx);
      setBalance(nextPts);
      setGxBalance(nextGx);
      setRedeemSuccess({ voucherCode: data.voucherCode!, rewardTitle: data.rewardTitle || activeReward.title });
      setRewards((prev) =>
        prev.map((r) =>
          r.id === activeReward.id
            ? { ...r, stock: r.stock > 0 ? r.stock - 1 : r.stock, redeemed_count: r.redeemed_count + 1 }
            : r
        )
      );
      setRedemptions((prev) => [
        {
          id: data.redemptionId || `rdm-${Date.now()}`,
          voucher_code: data.voucherCode!,
          reward_title: data.rewardTitle || activeReward.title,
          points_spent: spentPts,
          gx_coins_spent: spentGx,
          status: "pending",
          contact_wechat: contactWechat.trim(),
          created_at: new Date().toISOString(),
        },
        ...prev,
      ]);
      if (spentPts > 0) {
        setLedger((prev) => [
          {
            id: `rdm-l-${Date.now()}`,
            event_type: "redeem",
            delta: -spentPts,
            balance_after: nextPts,
            title: `商城兑换：${activeReward.title}`,
            created_at: new Date().toISOString(),
          },
          ...prev,
        ]);
      }
      if (spentGx > 0) {
        setGxLedger((prev) => [
          {
            id: `rdm-gx-${Date.now()}`,
            event_type: "spend",
            delta: -spentGx,
            balance_after: nextGx,
            title: `商城购物：${activeReward.title}`,
            biz_date: "",
            rank_no: null,
            created_at: new Date().toISOString(),
          },
          ...prev,
        ]);
      }
    } catch {
      setRedeemError("网络异常，请重试");
    } finally {
      setRedeemBusy(false);
    }
  }

  const visibleRewards = catFilter === "all" ? rewards : rewards.filter((r) => r.category === catFilter);

  return (
    <div style="display:grid;gap:24px;">
      {/* Dual-Currency Hero Banner (Points + GX Coins) */}
      <div class="hero-card" style="padding:30px 28px;">
        <div>
          <span class="badge badge-brand" style="margin-bottom:10px;">积分 + GX 币 · 双币治理体系</span>
          <h1 class="hero-title" style="font-size:clamp(24px,3.2vw,34px);margin-bottom:10px;">
            {props.isLoggedIn ? (
              <>
                可用 <span class="tabular" style="text-decoration:underline;text-underline-offset:4px;">{gxBalance}</span> GX 币
                <span style="font-size:18px;font-weight:500;opacity:0.8;margin-left:10px;">· {balance} 积分</span>
              </>
            ) : (
              "GX 币商城 & 学习积分"
            )}
          </h1>
          <p class="hero-desc" style="margin-bottom:18px;">
            日常签到、读笔记、刷题累积<strong>学习积分</strong>；次日凌晨 01:00 自动结算，前 5 名（当日积分需超 500）每人发放 <strong>1 枚 GX 币</strong>，直接用于商城购物。
          </p>
          <div class="hero-cta">
            <button
              type="button"
              class="btn btn-hero-main"
              disabled={checkedIn || checkinBusy}
              onClick={doCheckin}
            >
              {!props.isLoggedIn
                ? "微信登录开启双币体系"
                : checkedIn
                ? `✓ 今日已签到（连续 ${streak} 天）`
                : checkinBusy
                ? "签到中…"
                : "每日签到 +10 积分"}
            </button>
            <a href="/leaderboard/" class="btn btn-hero-ghost">
              查看每日积分榜 →
            </a>
          </div>
          {checkinMsg && (
            <div style="margin-top:12px;font-size:13.5px;color:var(--hero-ink);font-weight:700;">{checkinMsg}</div>
          )}
        </div>

        <div class="hero-metrics">
          <div class="metric-box">
            <div class="metric-val tabular" style="color:var(--accent-amber);">
              {props.isLoggedIn ? `${gxBalance}` : "--"}
            </div>
            <div class="metric-lbl">可用 GX 币（累计 {props.isLoggedIn ? gxLifetime : "--"}）</div>
          </div>
          <div class="metric-box">
            <div class="metric-val tabular">{props.isLoggedIn ? todayEarned : "--"}</div>
            <div class="metric-lbl">今日获得积分</div>
          </div>
          <div class="metric-box">
            <div class="metric-val tabular">{props.isLoggedIn ? lifetime : "--"}</div>
            <div class="metric-lbl">累计学习积分</div>
          </div>
          <div class="metric-box">
            <div class="metric-val tabular">{props.isLoggedIn ? `${streak} 天` : `${rewards.length} 件`}</div>
            <div class="metric-lbl">{props.isLoggedIn ? "连续签到" : "在架商品"}</div>
          </div>
        </div>
      </div>

      {/* Dual-Currency Governance Rules */}
      <div class="card">
        <h2 style="margin:0 0 12px;font-size:17px;">积分 + GX 币双币规则</h2>
        <div
          style="padding:12px 16px;border-radius:12px;background:var(--accent-amber-soft);border:1px solid rgba(161,77,28,0.18);margin-bottom:14px;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;"
        >
          <div style="font-size:13.5px;color:var(--ink-primary);">
            <strong>🪙 GX 币自动发放：</strong>次日凌晨 <strong>01:00</strong> 自动结算，前 5 名每人发放 <strong>1 枚 GX 币</strong>（当日积分需超 500）并发送站内信通知，直接用于下方商城购物。
          </div>
          <a href="/leaderboard/" style="font-size:13px;font-weight:700;color:var(--accent-amber);white-space:nowrap;">
            去冲每日 Top 5 →
          </a>
        </div>
        <div class="grid-3">
          <div style="padding:12px 14px;border-radius:10px;background:var(--bg-subtle);">
            <div style="display:flex;justify-content:space-between;font-weight:700;font-size:14px;">
              <span>每日签到</span>
              <span style="color:var(--accent-amber);">+10 分/天</span>
            </div>
            <div style="font-size:12.5px;color:var(--ink-muted);margin-top:4px;">每连续签到满 7 天额外奖励 +20 积分</div>
          </div>
          <div style="padding:12px 14px;border-radius:10px;background:var(--bg-subtle);">
            <div style="display:flex;justify-content:space-between;font-weight:700;font-size:14px;">
              <span>学完笔记 / 改写版</span>
              <span style="color:var(--accent-amber);">+10 分/篇</span>
            </div>
            <div style="font-size:12.5px;color:var(--ink-muted);margin-top:4px;">篇末点击「标记已学完」，每日上限 100 分</div>
          </div>
          <div style="padding:12px 14px;border-radius:10px;background:var(--bg-subtle);">
            <div style="display:flex;justify-content:space-between;font-weight:700;font-size:14px;">
              <span>独立作答客观题</span>
              <span style="color:var(--accent-amber);">+5 / +2 分</span>
            </div>
            <div style="font-size:12.5px;color:var(--ink-muted);margin-top:4px;">首答正确 +5 分，认真作答 +2 分，每日上限 150 分</div>
          </div>
          <div style="padding:12px 14px;border-radius:10px;background:var(--bg-subtle);">
            <div style="display:flex;justify-content:space-between;font-weight:700;font-size:14px;">
              <span>通过到期错题复测</span>
              <span style="color:var(--accent-amber);">+8 分/题</span>
            </div>
            <div style="font-size:12.5px;color:var(--ink-muted);margin-top:4px;">攻克次日 / 第 7 天待复测题，真学会多得分</div>
          </div>
          <div style="padding:12px 14px;border-radius:10px;background:var(--bg-subtle);">
            <div style="display:flex;justify-content:space-between;font-weight:700;font-size:14px;">
              <span>撰写下午案例草稿</span>
              <span style="color:var(--accent-amber);">+15 分/题</span>
            </div>
            <div style="font-size:12.5px;color:var(--ink-muted);margin-top:4px;">在案例工作台输入 ≥30 字解题要点自动奖励</div>
          </div>
          <div style="padding:12px 14px;border-radius:10px;background:var(--bg-subtle);">
            <div style="display:flex;justify-content:space-between;font-weight:700;font-size:14px;">
              <span>达成每日做题目标</span>
              <span style="color:var(--accent-amber);">+20 分/天</span>
            </div>
            <div style="font-size:12.5px;color:var(--ink-muted);margin-top:4px;">完成个人中心设定的每日题数自动发放</div>
          </div>
        </div>
      </div>

      {/* Tabs: Catalog / My Orders / GX Ledger / Points Ledger */}
      <div class="filter-bar" style="margin-bottom:0;">
        <button
          type="button"
          class={`pill-link ${tab === "catalog" ? "active" : ""}`}
          onClick={() => setTab("catalog")}
        >
          GX 币商城 ({rewards.length})
        </button>
        <button
          type="button"
          class={`pill-link ${tab === "orders" ? "active" : ""}`}
          onClick={() => setTab("orders")}
        >
          我的购物订单 ({redemptions.length})
        </button>
        <button
          type="button"
          class={`pill-link ${tab === "gx_ledger" ? "active" : ""}`}
          onClick={() => setTab("gx_ledger")}
        >
          GX 币明细 ({gxLedger.length})
        </button>
        <button
          type="button"
          class={`pill-link ${tab === "ledger" ? "active" : ""}`}
          onClick={() => setTab("ledger")}
        >
          积分明细 ({ledger.length})
        </button>
      </div>

      {/* Tab 1: Reward Catalog */}
      {tab === "catalog" && (
        <div>
          <div class="filter-bar" style="margin-bottom:16px;">
            {(
              [
                ["all", "全部礼品"],
                ["digital", "电子资料"],
                ["service", "人工精批服务"],
                ["physical", "实体包邮好礼"],
              ] as const
            ).map(([code, label]) => (
              <button
                key={code}
                type="button"
                class={`pill-link ${catFilter === code ? "active" : ""}`}
                onClick={() => setCatFilter(code)}
              >
                {label}
              </button>
            ))}
          </div>

          {visibleRewards.length === 0 ? (
            <div class="card" style="text-align:center;padding:36px 24px;color:var(--ink-secondary);">
              <div style="font-size:16px;font-weight:700;color:var(--ink-primary);margin-bottom:6px;">
                兑换礼品正在筹备上新中
              </div>
              <p style="margin:0 auto;max-width:46ch;font-size:14px;line-height:1.7;color:var(--ink-muted);">
                当前暂无上架礼品。您通过每日签到、阅读笔记、章节刷题、间隔复测与案例练习获得的积分均持续累计保留，礼品上新后即可直接兑换。
              </p>
            </div>
          ) : (
            <div class="grid-3">
              {visibleRewards.map((item) => {
                const cat = CAT_LABEL[item.category] || { label: item.category, cls: "badge-muted" };
                const soldOut = item.stock === 0;
                const { gx, pts } = getCostParts(item);
                const canAfford = props.isLoggedIn && gxBalance >= gx && balance >= pts;
                const shortageText =
                  gx > gxBalance
                    ? `还差 ${gx - gxBalance} GX 币`
                    : `还差 ${pts - balance} 积分`;
                return (
                  <article key={item.id} class="card" style="display:flex;flex-direction:column;">
                    <div class="card-kicker">
                      <span class={`badge ${cat.cls}`}>{cat.label}</span>
                      <span class="mono" style="font-size:12px;">
                        {item.stock < 0 ? "充足" : `剩余 ${item.stock} 份`}
                      </span>
                    </div>
                    <h3 class="card-title" style="font-size:17px;">
                      {item.title}
                    </h3>
                    <div style="font-size:12.5px;color:var(--brand);font-weight:600;margin-bottom:8px;">
                      {item.subtitle}
                    </div>
                    <p class="card-desc">{item.description}</p>
                    <div class="card-foot" style="margin-top:16px;">
                      <div>
                        {gx > 0 && (
                          <>
                            <strong class="tabular" style="font-size:20px;color:var(--accent-amber);">
                              🪙 {gx}
                            </strong>
                            <span style="font-size:12px;margin-left:3px;font-weight:600;color:var(--accent-amber);">GX 币</span>
                          </>
                        )}
                        {gx > 0 && pts > 0 && <span style="margin:0 4px;color:var(--ink-muted);">+</span>}
                        {pts > 0 && (
                          <>
                            <strong class="tabular" style="font-size:17px;color:var(--brand);">
                              {pts}
                            </strong>
                            <span style="font-size:12px;margin-left:3px;">积分</span>
                          </>
                        )}
                      </div>
                      <button
                        type="button"
                        class={`btn btn-sm ${soldOut ? "btn-secondary" : canAfford ? "btn-primary" : "btn-secondary"}`}
                        disabled={soldOut}
                        onClick={() => {
                          if (!props.isLoggedIn) {
                            window.location.href = "/login/?next=/rewards/";
                            return;
                          }
                          setActiveReward(item);
                          setRedeemError("");
                          setRedeemSuccess(null);
                        }}
                      >
                        {soldOut
                          ? "已兑完"
                          : !props.isLoggedIn
                          ? "登录后购买"
                          : canAfford
                          ? "立即兑换"
                          : shortageText}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Tab 2: My Redemptions */}
      {tab === "orders" && (
        <div class="card">
          {!props.isLoggedIn ? (
            <p style="margin:0;color:var(--ink-muted);">
              请先<a href="/login/?next=/rewards/" style="color:var(--brand);text-decoration:underline;">微信登录</a>查看您的兑换记录与兑换码。
            </p>
          ) : redemptions.length === 0 ? (
            <p style="margin:0;color:var(--ink-muted);">暂无兑换记录，去商城挑选您的第一份学习礼品吧！</p>
          ) : (
            <div class="table-scroll">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>礼品名称</th>
                    <th>兑换凭证码</th>
                    <th>实付消耗</th>
                    <th>状态</th>
                    <th>兑换时间</th>
                  </tr>
                </thead>
                <tbody>
                  {redemptions.map((r) => {
                    const st = STATUS_LABEL[r.status] || { label: r.status, cls: "badge-muted" };
                    return (
                      <tr key={r.id}>
                        <td>
                          <strong>{r.reward_title}</strong>
                        </td>
                        <td class="mono" style="font-weight:700;color:var(--brand);">
                          {r.voucher_code}
                        </td>
                        <td class="tabular">{formatCostText(r.gx_coins_spent || 0, r.points_spent || 0)}</td>
                        <td>
                          <span class={`badge ${st.cls}`}>{st.label}</span>
                        </td>
                        <td class="mono" style="font-size:12px;">
                          {formatBeijingTime(r.created_at)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab 3: GX Coin Ledger */}
      {tab === "gx_ledger" && (
        <div class="card">
          {!props.isLoggedIn ? (
            <p style="margin:0;color:var(--ink-muted);">
              请先<a href="/login/?next=/rewards/" style="color:var(--brand);text-decoration:underline;">微信登录</a>查看 GX 币收支明细。
            </p>
          ) : gxLedger.length === 0 ? (
            <p style="margin:0;color:var(--ink-muted);">
              暂无 GX 币记录。每天 01:00 系统自动为前一日积分榜前 5 名发放 1 枚 GX 币！
            </p>
          ) : (
            <div class="table-scroll">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>明细说明</th>
                    <th>变动</th>
                    <th>结余</th>
                    <th>时间</th>
                  </tr>
                </thead>
                <tbody>
                  {gxLedger.map((row) => (
                    <tr key={row.id}>
                      <td>{row.title}</td>
                      <td
                        class="tabular"
                        style={`font-weight:700;color:${row.delta >= 0 ? "var(--ok)" : "var(--err)"};`}
                      >
                        {row.delta >= 0 ? `+${row.delta}` : row.delta} GX
                      </td>
                      <td class="tabular">{row.balance_after} GX</td>
                      <td class="mono" style="font-size:12px;">
                        {formatBeijingTime(row.created_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab 4: Points Ledger */}
      {tab === "ledger" && (
        <div class="card">
          {!props.isLoggedIn ? (
            <p style="margin:0;color:var(--ink-muted);">
              请先<a href="/login/?next=/rewards/" style="color:var(--brand);text-decoration:underline;">微信登录</a>查看积分流水。
            </p>
          ) : ledger.length === 0 ? (
            <p style="margin:0;color:var(--ink-muted);">暂无积分流水，点击上方「每日签到」或开始做题即可获得积分！</p>
          ) : (
            <div class="table-scroll">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>明细说明</th>
                    <th>变动</th>
                    <th>结余</th>
                    <th>时间</th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.map((row) => (
                    <tr key={row.id}>
                      <td>{row.title}</td>
                      <td
                        class="tabular"
                        style={`font-weight:700;color:${row.delta >= 0 ? "var(--ok)" : "var(--err)"};`}
                      >
                        {row.delta >= 0 ? `+${row.delta}` : row.delta}
                      </td>
                      <td class="tabular">{row.balance_after}</td>
                      <td class="mono" style="font-size:12px;">
                        {formatBeijingTime(row.created_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Redemption Modal */}
      {activeReward && (
        <div
          class="modal-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setActiveReward(null);
          }}
        >
          <div class="modal-box" style="padding:24px;">
            {redeemSuccess ? (
              <div style="text-align:center;">
                <div class="badge badge-ok" style="margin-bottom:10px;">
                  兑换成功
                </div>
                <h3 class="serif" style="margin:0 0 8px;font-size:21px;">
                  {redeemSuccess.rewardTitle}
                </h3>
                <p style="margin:0 0 14px;font-size:13.5px;color:var(--ink-secondary);">
                  {activeReward.delivery_hint}
                </p>
                <div style="padding:14px;border-radius:12px;background:var(--bg-subtle);border:1px dashed var(--brand);margin-bottom:16px;">
                  <div style="font-size:12px;color:var(--ink-muted);">您的专属兑换凭证码</div>
                  <div class="mono" style="font-size:24px;font-weight:700;color:var(--brand);margin-top:4px;">
                    {redeemSuccess.voucherCode}
                  </div>
                </div>
                <button
                  type="button"
                  class="btn btn-primary"
                  onClick={() => {
                    setActiveReward(null);
                    setTab("orders");
                  }}
                >
                  查看我的兑换记录
                </button>
              </div>
            ) : (
              <form onSubmit={submitRedeem} style="display:grid;gap:14px;">
                <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;">
                  <div>
                    <h3 class="serif" style="margin:0;font-size:19px;">
                      确认兑换：{activeReward.title}
                    </h3>
                    <div style="font-size:13px;color:var(--ink-muted);margin-top:4px;">
                      消耗{" "}
                      <strong style="color:var(--accent-amber);">
                        {formatCostText(getCostParts(activeReward).gx, getCostParts(activeReward).pts)}
                      </strong>{" "}
                      · 当前可用 <strong>{gxBalance} GX 币</strong> / <strong>{balance} 积分</strong>
                    </div>
                  </div>
                  <button type="button" class="btn btn-ghost btn-sm" onClick={() => setActiveReward(null)}>
                    ✕
                  </button>
                </div>

                <div style="font-size:13px;padding:10px 12px;border-radius:8px;background:var(--bg-subtle);color:var(--ink-secondary);">
                  {activeReward.delivery_hint}
                </div>

                <div>
                  <label style="display:block;font-size:12.5px;color:var(--ink-muted);margin-bottom:4px;">
                    联系微信号（用于核销发放，必填）
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={40}
                    value={contactWechat}
                    onInput={(e) => setContactWechat((e.target as HTMLInputElement).value)}
                    placeholder="填写您的微信号，便于发放电子资料或核销服务"
                    style="width:100%;height:38px;padding:0 12px;border-radius:10px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
                  />
                </div>

                {activeReward.requires_shipping === 1 && (
                  <>
                    <div class="grid-2">
                      <div>
                        <label style="display:block;font-size:12.5px;color:var(--ink-muted);margin-bottom:4px;">
                          收件人姓名（必填）
                        </label>
                        <input
                          type="text"
                          required
                          maxLength={30}
                          value={recipientName}
                          onInput={(e) => setRecipientName((e.target as HTMLInputElement).value)}
                          style="width:100%;height:38px;padding:0 12px;border-radius:10px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
                        />
                      </div>
                      <div>
                        <label style="display:block;font-size:12.5px;color:var(--ink-muted);margin-bottom:4px;">
                          收件手机号（必填）
                        </label>
                        <input
                          type="tel"
                          required
                          maxLength={20}
                          value={recipientPhone}
                          onInput={(e) => setRecipientPhone((e.target as HTMLInputElement).value)}
                          style="width:100%;height:38px;padding:0 12px;border-radius:10px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
                        />
                      </div>
                    </div>
                    <div>
                      <label style="display:block;font-size:12.5px;color:var(--ink-muted);margin-bottom:4px;">
                        详细收货地址（必填）
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={200}
                        value={shippingAddress}
                        onInput={(e) => setShippingAddress((e.target as HTMLInputElement).value)}
                        placeholder="省/市/区 + 街道门牌号"
                        style="width:100%;height:38px;padding:0 12px;border-radius:10px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
                      />
                    </div>
                  </>
                )}

                <div>
                  <label style="display:block;font-size:12.5px;color:var(--ink-muted);margin-bottom:4px;">
                    备注（选填）
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    value={note}
                    onInput={(e) => setNote((e.target as HTMLInputElement).value)}
                    placeholder="如接收邮箱或特殊要求"
                    style="width:100%;height:38px;padding:0 12px;border-radius:10px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
                  />
                </div>

                {redeemError && (
                  <div style="font-size:13px;color:var(--err);background:var(--err-soft);padding:10px 12px;border-radius:8px;">
                    {redeemError}
                  </div>
                )}

                <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:4px;">
                  <button type="button" class="btn btn-secondary btn-sm" onClick={() => setActiveReward(null)}>
                    取消
                  </button>
                  <button
                    type="submit"
                    class="btn btn-primary btn-sm"
                    disabled={
                      redeemBusy ||
                      gxBalance < getCostParts(activeReward).gx ||
                      balance < getCostParts(activeReward).pts
                    }
                  >
                    {redeemBusy
                      ? "正在支付兑换…"
                      : `确认支付 ${formatCostText(getCostParts(activeReward).gx, getCostParts(activeReward).pts)}`}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
