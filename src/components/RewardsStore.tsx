import { useEffect, useRef, useState } from "preact/hooks";
import { formatBeijingTime } from "@/lib/time";
import { GX_PUBLICATIONS } from "@/lib/gx-publication-options";
import type { GxExchangeResult } from "@/lib/gx-exchange";
import Icon from "./Icon";
import "./RewardsStore.css";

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
  accountId: string | null;
  pointsPerGx: number;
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
  if (gx > 0 && pts > 0) return `${gx} GX 币 + ${pts} 学分`;
  if (gx > 0) return `${gx} GX 币`;
  return `${pts} 学分`;
}

const CAT_LABEL: Record<string, string> = {
  digital: "电子资料",
  service: "辅导服务",
  physical: "实体礼品",
};

const STATUS_LABEL: Record<string, { label: string; color: string }> = {
  pending: { label: "待发放", color: "var(--accent-amber)" },
  fulfilled: { label: "已发放", color: "var(--brand)" },
  cancelled: { label: "已取消", color: "var(--ink-muted)" },
};

export default function RewardsStore(props: Props) {
  const [balance, setBalance] = useState(props.initialBalance);
  const [lifetime, setLifetime] = useState(props.initialLifetime);
  const [gxBalance, setGxBalance] = useState(props.initialGxBalance);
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

  const [exchangeAmount, setExchangeAmount] = useState("1");
  const [exchangeBusy, setExchangeBusy] = useState(false);
  const [exchangeError, setExchangeError] = useState("");
  const [exchangeSuccess, setExchangeSuccess] = useState("");
  const [exchangeNeedsRetry, setExchangeNeedsRetry] = useState(false);
  const pendingExchange = useRef<{ requestId: string; amount: number } | null>(null);
  const exchangeInFlight = useRef(false);
  const maxExchange = Math.floor(balance / props.pointsPerGx);
  const amount = Number(exchangeAmount);
  const canExchange = Number.isSafeInteger(amount) && amount > 0 && amount <= maxExchange;

  useEffect(() => {
    const headerGx = document.querySelector("[data-wallet-gx]");
    const headerPoints = document.querySelector("[data-wallet-points]");
    if (headerGx) headerGx.textContent = `${gxBalance} GX`;
    if (headerPoints) headerPoints.textContent = String(balance);
  }, [balance, gxBalance]);

  async function submitExchange(e: Event) {
    e.preventDefault();
    if (!props.accountId || (!canExchange && !pendingExchange.current) ||
        exchangeInFlight.current || checkinBusy || redeemBusy) return;
    exchangeInFlight.current = true;
    setExchangeBusy(true);
    setExchangeError("");
    setExchangeSuccess("");
    try {
      pendingExchange.current ??= { requestId: crypto.randomUUID(), amount };
      const response = await fetch("/api/v1/rewards/exchange-gx", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId: props.accountId, ...pendingExchange.current }),
      });
      if (response.status >= 500) throw new Error("Exchange result unavailable");
      const data = await response.json() as GxExchangeResult;
      pendingExchange.current = null;
      setExchangeNeedsRetry(false);
      if (typeof data.balance === "number") setBalance(data.balance);
      if (typeof data.gxBalance === "number") setGxBalance(data.gxBalance);
      if (!data.ok) {
        setExchangeError(data.error || "兑换失败，请稍后重试。");
        return;
      }
      setLedger((current) => [data.pointsEntry, ...current.filter((row) => row.id !== data.pointsEntry.id)]);
      setGxLedger((current) => [data.gxEntry, ...current.filter((row) => row.id !== data.gxEntry.id)]);
      setExchangeAmount("1");
      setExchangeSuccess(`兑换成功，已到账 ${data.gxEntry.delta} GX。`);
    } catch {
      setExchangeNeedsRetry(Boolean(pendingExchange.current));
      setExchangeError("暂时无法确认兑换结果，请重试。");
    } finally {
      exchangeInFlight.current = false;
      setExchangeBusy(false);
    }
  }

  async function doCheckin() {
    if (!props.isLoggedIn) {
      window.location.href = "/login/?next=/rewards/";
      return;
    }
    if (checkedIn || checkinBusy || exchangeInFlight.current) return;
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
            ? `已签到 +${data.awarded} 分（满 7 天额外 +${data.bonusAwarded} 分）`
            : `已签到 +${gained} 分`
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
    if (!activeReward || redeemBusy || exchangeInFlight.current) return;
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
      const nextGx = data.gxBalance ?? Math.max(0, Number((gxBalance - spentGx).toFixed(1)));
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
            title: `商城兑换：${activeReward.title}`,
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

  const tabBtnStyle = (active: boolean) =>
    `position:relative;padding:10px 2px 12px;border:0;background:transparent;font-size:0.90625rem;font-weight:${
      active ? "800" : "500"
    };color:${active ? "var(--ink-primary)" : "var(--ink-muted)"};cursor:pointer;white-space:nowrap;`;

  const thStyle =
    "padding:8px 12px 10px;text-align:left;font-size:0.78125rem;font-weight:600;color:var(--ink-muted);border-bottom:1px solid var(--border-hairline);white-space:nowrap;";
  const tdStyle =
    "padding:13px 12px;font-size:0.84375rem;border-bottom:1px solid var(--border-hairline);";

  return (
    <div>
      {/* Minimal Open-Canvas Top Summary */}
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-end;gap:16px;margin-bottom:22px;">
        <div>
          {props.isLoggedIn ? (
            <>
              <div style="display:flex;flex-wrap:wrap;align-items:baseline;gap:18px;">
                <div>
                  <span class="tabular" style="font-size:2rem;font-weight:800;color:var(--accent-amber);letter-spacing:-0.02em;">
                    {gxBalance}
                  </span>
                  <span style="font-size:0.84375rem;font-weight:600;color:var(--accent-amber);margin-left:5px;">GX 币</span>
                </div>
                <div>
                  <span class="tabular" style="font-size:2rem;font-weight:800;color:var(--ink-primary);letter-spacing:-0.02em;">
                    {balance}
                  </span>
                  <span style="font-size:0.84375rem;font-weight:600;color:var(--ink-secondary);margin-left:5px;">学分</span>
                </div>
              </div>
              <div class="tabular" style="font-size:0.8125rem;color:var(--ink-muted);margin-top:4px;">
                今日 +{todayEarned} 分 · 累计 {lifetime} 分 · 连续签到 {streak} 天
                {checkinMsg && <span style="margin-left:10px;color:var(--brand);font-weight:600;">{checkinMsg}</span>}
              </div>
            </>
          ) : (
            <>
              <h1 style="margin:0;font-size:1.625rem;font-weight:800;letter-spacing:-0.02em;">GX 币商城与学分</h1>
              <div style="font-size:0.84375rem;color:var(--ink-muted);margin-top:4px;">
                登录后每日签到、看笔记、做题即可累积学分与 GX 币
              </div>
            </>
          )}
        </div>

        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:12px;">
          <button
            type="button"
            class={`btn btn-sm ${checkedIn ? "btn-secondary" : "btn-primary"}`}
            disabled={checkedIn || checkinBusy || exchangeBusy}
            onClick={doCheckin}
          >
            {!props.isLoggedIn
              ? "微信登录签到"
              : checkedIn
              ? "今日已签到"
              : checkinBusy
              ? "签到中…"
              : "每日签到 +10 分"}
          </button>
          <a
            href="/rewards/rules/"
            style="font-size:0.84375rem;font-weight:600;color:var(--ink-secondary);text-decoration:underline;text-underline-offset:3px;"
          >
            学分规则
          </a>
        </div>
      </div>

      <section class="market-exchange" aria-labelledby="exchange-heading">
        <div>
          <h2 id="exchange-heading">学分换 GX</h2>
          <p class="tabular">{props.pointsPerGx} 学分兑换 1 GX</p>
        </div>
        {!props.isLoggedIn ? (
          <a class="btn btn-secondary btn-sm" href="/login/?next=/rewards/">登录后兑换</a>
        ) : (
          <form class="market-exchange-form" onSubmit={submitExchange}>
            {(maxExchange > 0 || exchangeNeedsRetry) ? (
              <>
                <div class="market-exchange-controls">
                  <label class="market-quantity">
                    <span>兑换数量</span>
                    <input type="number" min="1" step="1" inputMode="numeric" value={exchangeAmount}
                      disabled={exchangeBusy || exchangeNeedsRetry}
                      onInput={(e) => { setExchangeAmount(e.currentTarget.value); setExchangeError(""); setExchangeSuccess(""); }} />
                  </label>
                  <button class="btn btn-primary btn-sm" type="submit"
                    disabled={(!canExchange && !exchangeNeedsRetry) || exchangeBusy || checkinBusy || redeemBusy}>
                    {exchangeBusy ? "兑换中…" : exchangeNeedsRetry ? "重试确认" : "确认兑换"}
                  </button>
                </div>
                <p class="tabular">
                  {canExchange && !exchangeNeedsRetry
                    ? `扣除 ${amount * props.pointsPerGx} 学分 · 兑换后剩 ${balance - amount * props.pointsPerGx} 学分、${Number((gxBalance + amount).toFixed(1))} GX`
                    : `当前可兑换 ${maxExchange} GX`}
                </p>
              </>
            ) : (
              <p>再积累 {props.pointsPerGx - balance} 学分即可兑换</p>
            )}
            {exchangeSuccess && <p role="status" class="market-exchange-success">{exchangeSuccess}</p>}
            {exchangeError && <p role="alert" class="market-exchange-error">{exchangeError}</p>}
          </form>
        )}
      </section>

      <nav class="market-use-links" aria-label="GX 币用途">
        {Object.entries(GX_PUBLICATIONS).map(([kind, option]) => (
          <a key={kind} href={`/rewards/${kind}/`}>
            <span><strong>{option.label}</strong><small>{option.action} · {option.cost} GX</small></span>
            <Icon name="chevron-right" />
          </a>
        ))}
      </nav>

      {/* Editorial Underline Tabs */}
      <div
        role="tablist"
        style="display:flex;gap:24px;overflow-x:auto;border-bottom:1px solid var(--border-hairline);margin-bottom:20px;"
      >
        {(
          [
            ["catalog", `商城 (${rewards.length})`],
            ["orders", `兑换订单 (${redemptions.length})`],
            ["gx_ledger", `GX 币明细 (${gxLedger.length})`],
            ["ledger", `学分明细 (${ledger.length})`],
          ] as const
        ).map(([key, label]) => {
          const active = tab === key;
          return (
            <button key={key} type="button" role="tab" aria-selected={active} style={tabBtnStyle(active)} onClick={() => setTab(key)}>
              {label}
              {active && (
                <span
                  style="position:absolute;left:0;right:0;bottom:-1px;height:2.5px;border-radius:999px;background:var(--brand);"
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Tab 1: Reward Catalog */}
      {tab === "catalog" && (
        <div>
          {rewards.length > 0 && (
            <div style="display:flex;flex-wrap:wrap;gap:16px;margin-bottom:16px;font-size:0.8125rem;">
              {(
                [
                  ["all", "全部"],
                  ["digital", "电子资料"],
                  ["service", "辅导服务"],
                  ["physical", "实体礼品"],
                ] as const
              ).map(([code, label]) => {
                const active = catFilter === code;
                return (
                  <button
                    key={code}
                    type="button"
                    onClick={() => setCatFilter(code)}
                    style={`padding:2px 0;border:0;background:transparent;cursor:pointer;font-weight:${
                      active ? "700" : "500"
                    };color:${active ? "var(--brand)" : "var(--ink-muted)"};`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          )}

          {visibleRewards.length === 0 ? (
            <div style="padding:32px 0;font-size:0.875rem;color:var(--ink-muted);">
              兑换礼品正在筹备上新，日常学习获得的学分与 GX 币长期保留。
            </div>
          ) : (
            <div style="border-top:1px solid var(--border-hairline);">
              {visibleRewards.map((item) => {
                const catLabel = CAT_LABEL[item.category] || item.category;
                const soldOut = item.stock === 0;
                const { gx, pts } = getCostParts(item);
                const canAfford = props.isLoggedIn && gxBalance >= gx && balance >= pts;
                const shortageText = gx > gxBalance ? `差 ${Number((gx - gxBalance).toFixed(1))} GX 币` : `差 ${pts - balance} 分`;
                return (
                  <div
                    key={item.id}
                    style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:16px;padding:16px 2px;border-bottom:1px solid var(--border-hairline);"
                  >
                    <div style="max-width:620px;min-width:220px;flex:1;">
                      <div style="display:flex;align-items:center;gap:8px;font-size:0.75rem;color:var(--ink-muted);margin-bottom:4px;">
                        <span>{catLabel}</span>
                        <span>·</span>
                        <span class="tabular">{item.stock < 0 ? "库存充足" : `剩余 ${item.stock} 份`}</span>
                      </div>
                      <div style="font-size:1rem;font-weight:700;color:var(--ink-primary);">{item.title}</div>
                      {item.description && (
                        <div style="font-size:0.84375rem;color:var(--ink-secondary);margin-top:3px;line-height:1.6;">
                          {item.description}
                        </div>
                      )}
                    </div>

                    <div style="display:flex;align-items:center;gap:14px;flex-shrink:0;">
                      <div class="tabular" style="font-size:0.9375rem;font-weight:700;color:var(--accent-amber);">
                        {formatCostText(gx, pts)}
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
                        {soldOut ? "已兑完" : !props.isLoggedIn ? "登录后兑换" : canAfford ? "兑换" : shortageText}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Tab 2: My Redemptions */}
      {tab === "orders" && (
        <div>
          {!props.isLoggedIn ? (
            <p style="margin:0;padding:24px 0;font-size:0.875rem;color:var(--ink-muted);">
              请先 <a href="/login/?next=/rewards/" style="color:var(--brand);text-decoration:underline;">微信登录</a> 查看兑换订单。
            </p>
          ) : redemptions.length === 0 ? (
            <p style="margin:0;padding:24px 0;font-size:0.875rem;color:var(--ink-muted);">暂无兑换订单。</p>
          ) : (
            <div style="overflow-x:auto;">
              <table style="width:100%;border-collapse:collapse;">
                <thead>
                  <tr>
                    <th style={thStyle}>礼品名称</th>
                    <th style={thStyle}>凭证码</th>
                    <th style={thStyle}>消耗</th>
                    <th style={thStyle}>状态</th>
                    <th style={thStyle}>时间</th>
                  </tr>
                </thead>
                <tbody>
                  {redemptions.map((r) => {
                    const st = STATUS_LABEL[r.status] || { label: r.status, color: "var(--ink-muted)" };
                    return (
                      <tr key={r.id}>
                        <td style={tdStyle}>
                          <strong>{r.reward_title}</strong>
                        </td>
                        <td class="tabular" style={`${tdStyle}font-weight:700;color:var(--brand);`}>
                          {r.voucher_code}
                        </td>
                        <td class="tabular" style={tdStyle}>
                          {formatCostText(r.gx_coins_spent || 0, r.points_spent || 0)}
                        </td>
                        <td style={`${tdStyle}font-weight:600;color:${st.color};`}>{st.label}</td>
                        <td class="tabular" style={`${tdStyle}font-size:0.78125rem;color:var(--ink-muted);white-space:nowrap;`}>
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
        <div>
          {!props.isLoggedIn ? (
            <p style="margin:0;padding:24px 0;font-size:0.875rem;color:var(--ink-muted);">
              请先 <a href="/login/?next=/rewards/" style="color:var(--brand);text-decoration:underline;">微信登录</a> 查看 GX 币明细。
            </p>
          ) : gxLedger.length === 0 ? (
            <p style="margin:0;padding:24px 0;font-size:0.875rem;color:var(--ink-muted);">暂无 GX 币收支记录。</p>
          ) : (
            <div style="overflow-x:auto;">
              <table style="width:100%;border-collapse:collapse;">
                <thead>
                  <tr>
                    <th style={thStyle}>说明</th>
                    <th style={thStyle}>变动</th>
                    <th style={thStyle}>结余</th>
                    <th style={thStyle}>时间</th>
                  </tr>
                </thead>
                <tbody>
                  {gxLedger.map((row) => (
                    <tr key={row.id}>
                      <td style={tdStyle}>{row.title}</td>
                      <td
                        class="tabular"
                        style={`${tdStyle}font-weight:700;color:${row.delta >= 0 ? "var(--ok)" : "var(--err)"};white-space:nowrap;`}
                      >
                        {row.delta >= 0 ? `+${row.delta}` : row.delta} GX
                      </td>
                      <td class="tabular" style={`${tdStyle}white-space:nowrap;`}>
                        {row.balance_after} GX
                      </td>
                      <td class="tabular" style={`${tdStyle}font-size:0.78125rem;color:var(--ink-muted);white-space:nowrap;`}>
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
        <div>
          {!props.isLoggedIn ? (
            <p style="margin:0;padding:24px 0;font-size:0.875rem;color:var(--ink-muted);">
              请先 <a href="/login/?next=/rewards/" style="color:var(--brand);text-decoration:underline;">微信登录</a> 查看学分明细。
            </p>
          ) : ledger.length === 0 ? (
            <p style="margin:0;padding:24px 0;font-size:0.875rem;color:var(--ink-muted);">暂无学分记录。</p>
          ) : (
            <div style="overflow-x:auto;">
              <table style="width:100%;border-collapse:collapse;">
                <thead>
                  <tr>
                    <th style={thStyle}>说明</th>
                    <th style={thStyle}>变动</th>
                    <th style={thStyle}>结余</th>
                    <th style={thStyle}>时间</th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.map((row) => (
                    <tr key={row.id}>
                      <td style={tdStyle}>{row.title}</td>
                      <td
                        class="tabular"
                        style={`${tdStyle}font-weight:700;color:${row.delta >= 0 ? "var(--ok)" : "var(--err)"};white-space:nowrap;`}
                      >
                        {row.delta >= 0 ? `+${row.delta}` : row.delta}
                      </td>
                      <td class="tabular" style={`${tdStyle}white-space:nowrap;`}>
                        {row.balance_after}
                      </td>
                      <td class="tabular" style={`${tdStyle}font-size:0.78125rem;color:var(--ink-muted);white-space:nowrap;`}>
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
                <h3 class="serif" style="margin:0 0 8px;font-size:1.3125rem;">
                  {redeemSuccess.rewardTitle}
                </h3>
                <p style="margin:0 0 14px;font-size:0.84375rem;color:var(--ink-secondary);">
                  {activeReward.delivery_hint}
                </p>
                <div style="padding:14px;border-radius:12px;background:var(--bg-subtle);border:1px dashed var(--brand);margin-bottom:16px;">
                  <div style="font-size:0.75rem;color:var(--ink-muted);">专属兑换凭证码</div>
                  <div class="mono" style="font-size:1.5rem;font-weight:700;color:var(--brand);margin-top:4px;">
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
                  查看兑换订单
                </button>
              </div>
            ) : (
              <form onSubmit={submitRedeem} style="display:grid;gap:14px;">
                <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;">
                  <div>
                    <h3 class="serif" style="margin:0;font-size:1.1875rem;">
                      确认兑换：{activeReward.title}
                    </h3>
                    <div style="font-size:0.8125rem;color:var(--ink-muted);margin-top:4px;">
                      消耗{" "}
                      <strong style="color:var(--accent-amber);">
                        {formatCostText(getCostParts(activeReward).gx, getCostParts(activeReward).pts)}
                      </strong>{" "}
                      · 当前可用 <strong>{gxBalance} GX 币</strong> / <strong>{balance} 学分</strong>
                    </div>
                  </div>
                  <button type="button" class="btn btn-ghost btn-sm" onClick={() => setActiveReward(null)}>
                    ✕
                  </button>
                </div>

                <div style="font-size:0.8125rem;padding:10px 12px;border-radius:8px;background:var(--bg-subtle);color:var(--ink-secondary);">
                  {activeReward.delivery_hint}
                </div>

                <div>
                  <label style="display:block;font-size:0.78125rem;color:var(--ink-muted);margin-bottom:4px;">
                    联系微信号（必填）
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={40}
                    value={contactWechat}
                    onInput={(e) => setContactWechat((e.target as HTMLInputElement).value)}
                    placeholder="填写微信号，便于发放资料或核销"
                    style="width:100%;height:38px;padding:0 12px;border-radius:10px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
                  />
                </div>

                {activeReward.requires_shipping === 1 && (
                  <>
                    <div class="grid-2">
                      <div>
                        <label style="display:block;font-size:0.78125rem;color:var(--ink-muted);margin-bottom:4px;">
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
                        <label style="display:block;font-size:0.78125rem;color:var(--ink-muted);margin-bottom:4px;">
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
                      <label style="display:block;font-size:0.78125rem;color:var(--ink-muted);margin-bottom:4px;">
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
                  <label style="display:block;font-size:0.78125rem;color:var(--ink-muted);margin-bottom:4px;">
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
                  <div style="font-size:0.8125rem;color:var(--err);background:var(--err-soft);padding:10px 12px;border-radius:8px;">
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
                      ? "正在兑换…"
                      : `确认兑换（${formatCostText(getCostParts(activeReward).gx, getCostParts(activeReward).pts)}）`}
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
