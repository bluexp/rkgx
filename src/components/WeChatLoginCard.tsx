import { useEffect, useState } from "preact/hooks";
import WeChatLoginDemo from "./WeChatLoginDemo";

interface Props {
  nextUrl: string;
  accountName: string;
  inWeChat: boolean;
  mpOAuthEnabled: boolean;
  openQrEnabled: boolean;
  devMockEnabled: boolean;
  errorCode?: string | null;
}

const ERROR_TEXT: Record<string, string> = {
  invalid_state: "微信授权已过期，请重新登录。",
  wechat_not_configured: "请使用下方微信验证码登录。",
  wechat_token_failed: "登录验证失败，请稍后重试。",
  account_suspended: "账号暂时停用，请在停用期结束后重新登录。",
};

export default function WeChatLoginCard({
  nextUrl,
  accountName,
  inWeChat,
  mpOAuthEnabled,
  openQrEnabled,
  devMockEnabled,
  errorCode,
}: Props) {
  const [tab, setTab] = useState<"wechat" | "password">("wechat");
  const [resetFlow, setResetFlow] = useState(false);
  const [showDemo, setShowDemo] = useState(false);

  // WeChat 6-digit code state
  const [code, setCode] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(300);
  const [pollStatus, setPollStatus] = useState<"loading" | "pending" | "expired" | "done" | "error" | "suspended">("loading");
  const [copied, setCopied] = useState(false);

  // Username/Email + Password state (login-only; bound by WeChat-verified learners in /me/)
  const [loginId, setLoginId] = useState("");
  const [password, setPassword] = useState("");
  const [pwError, setPwError] = useState("");
  const [pwBusy, setPwBusy] = useState(false);
  const [busy, setBusy] = useState(false);

  const oauthMode = inWeChat ? "mp" : "open";
  const oauthReady = inWeChat ? mpOAuthEnabled : openQrEnabled;

  async function generateCode() {
    setPollStatus("loading");
    setCopied(false);
    try {
      const res = await fetch("/api/v1/auth/wechat/code/create", { method: "POST" });
      const data = (await res.json()) as { code?: string; expiresInSeconds?: number };
      if (data.code) {
        setCode(data.code);
        setSecondsLeft(data.expiresInSeconds || 300);
        setPollStatus("pending");
      } else {
        setPollStatus("error");
      }
    } catch {
      setPollStatus("error");
    }
  }

  useEffect(() => {
    if (!oauthReady && tab === "wechat" && !code) {
      generateCode();
    }
  }, [oauthReady, tab]);

  useEffect(() => {
    if (tab !== "wechat" || pollStatus !== "pending") return;
    const t = setInterval(() => {
      setSecondsLeft((s) => {
        if (s <= 1) {
          setPollStatus("expired");
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [tab, pollStatus]);

  useEffect(() => {
    if (tab !== "wechat" || !code || pollStatus !== "pending") return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch("/api/v1/auth/wechat/code/poll", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code }),
        });
        const data = (await res.json()) as { status?: string };
        if (data.status === "authenticated") {
          setPollStatus("done");
          window.location.href = resetFlow ? "/me/profile/?reset=1#account-security" : nextUrl || "/";
        } else if (data.status === "suspended") {
          setPollStatus("suspended");
        } else if (data.status === "expired" || data.status === "consumed") {
          setPollStatus((status) => status === "suspended" ? status : "expired");
        } else if (data.status === "rate_limited" || data.status === "invalid") {
          setPollStatus("error");
        }
      } catch {}
    }, 2200);
    return () => clearInterval(timer);
  }, [tab, code, pollStatus, nextUrl, resetFlow]);

  async function copyCode() {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  async function submitPasswordAuth(e: Event) {
    e.preventDefault();
    if (pwBusy) return;
    setPwError("");
    setPwBusy(true);
    try {
      const res = await fetch("/api/v1/auth/password/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ loginId: loginId.trim(), password }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string; message?: string };
      if (!res.ok || !data.ok) {
        setPwError(data.message || data.error || "账号或密码错误");
        return;
      }
      window.location.href = nextUrl || "/";
    } catch {
      setPwError("网络异常，请稍后重试");
    } finally {
      setPwBusy(false);
    }
  }

  async function handleDevMockLogin() {
    setBusy(true);
    try {
      const res = await fetch("/api/v1/auth/wechat/dev-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nickname: "高项备考测试号" }),
      });
      if (res.ok) window.location.href = nextUrl || "/";
    } finally {
      setBusy(false);
    }
  }

  const mm = String(Math.floor(secondsLeft / 60));
  const ss = String(secondsLeft % 60).padStart(2, "0");
  const demoVisible = showDemo && tab === "wechat" && !oauthReady;
  const authError = pollStatus === "suspended" ? ERROR_TEXT.account_suspended : errorCode && ERROR_TEXT[errorCode];
  const canRefreshCode = pollStatus === "expired" || pollStatus === "error" || pollStatus === "suspended";

  return (
    <div
      style={
        demoVisible
          ? "max-width:790px;margin:0 auto;display:grid;grid-template-columns:repeat(auto-fit,minmax(310px,380px));justify-content:center;align-items:start;gap:22px;"
          : "max-width:380px;margin:0 auto;"
      }
    >
      <div
        class="card"
        style={`max-width:380px;width:100%;margin:0 auto;padding:28px 26px;text-align:center;border-top:3px solid ${
          tab === "wechat" ? "var(--wechat)" : "var(--brand)"
        };`}
      >
      {/* Clean 2-tab switcher */}
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:4px;padding:4px;border-radius:12px;background:var(--bg-subtle);margin-bottom:22px;">
        <button
          type="button"
          onClick={() => setTab("wechat")}
          style={`height:34px;border:0;border-radius:9px;font-size:13.5px;font-weight:600;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px;transition:all 0.15s;${
            tab === "wechat"
              ? "background:var(--bg-surface);color:var(--ink-primary);box-shadow:var(--shadow-xs);"
              : "background:transparent;color:var(--ink-muted);"
          }`}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M9.5 4C5.36 4 2 6.84 2 10.35c0 1.98 1.07 3.75 2.75 4.92l-.68 2.06 2.38-1.2c.96.3 1.99.47 3.05.47.34 0 .67-.02 1-.06-.21-.56-.33-1.17-.33-1.8 0-3.25 3.07-5.88 6.85-5.88.29 0 .58.02.86.05C17.16 6.08 13.68 4 9.5 4Z"
              fill={tab === "wechat" ? "#07c160" : "currentColor"}
            />
            <path
              d="M17.02 10.1c-3.3 0-5.98 2.26-5.98 5.05s2.68 5.05 5.98 5.05c.84 0 1.64-.15 2.37-.42l1.86.95-.52-1.63c1.38-.92 2.27-2.34 2.27-3.95 0-2.79-2.68-5.05-5.98-5.05Z"
              fill={tab === "wechat" ? "#07c160" : "currentColor"}
            />
          </svg>
          <span>微信登录</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setTab("password");
            setPwError("");
          }}
          style={`height:34px;border:0;border-radius:9px;font-size:13.5px;font-weight:600;cursor:pointer;transition:all 0.15s;${
            tab === "password"
              ? "background:var(--bg-surface);color:var(--ink-primary);box-shadow:var(--shadow-xs);"
              : "background:transparent;color:var(--ink-muted);"
          }`}
        >
          账号密码
        </button>
      </div>

      {authError && (
        <div role="alert" style="margin-bottom:16px;padding:10px 12px;border-radius:10px;background:var(--err-soft);color:var(--err);font-size:13px;">
          {authError}
        </div>
      )}

      {tab === "wechat" ? (
        <div>
          <p style="margin:0 0 18px;font-size:13px;color:var(--ink-muted);">
            {resetFlow
              ? "微信验证后自动进入个人中心重置密码"
              : "保存学习进度、收藏与错题本"}
          </p>

          {oauthReady ? (
            <a
              href={`/api/v1/auth/wechat/start?mode=${oauthMode}&next=${encodeURIComponent(nextUrl)}`}
              class="btn btn-wechat"
              style="width:100%;min-height:44px;font-size:15px;"
            >
              {inWeChat ? "微信一键登录" : "微信扫码登录"}
            </a>
          ) : (
            <div style="display:flex;flex-direction:column;align-items:center;">
              <div style="background:#ffffff;padding:10px;border-radius:12px;border:1px solid var(--border-hairline);line-height:0;">
                <img
                  src="/media/wechat-qr.jpg"
                  alt={`公众号「${accountName}」二维码`}
                  width="180"
                  height="180"
                  style="width:180px;height:180px;border-radius:4px;display:block;"
                />
              </div>

              <div style="width:100%;margin:14px 0 12px;text-align:left;font-size:12.5px;color:var(--ink-secondary);line-height:1.65;display:grid;gap:4px;">
                <div>
                  <strong style="color:var(--ink-primary);">① </strong>
                  {inWeChat ? "长按识别" : "微信扫码"}进入公众号「{accountName}」
                  <span style="color:var(--ink-muted);">（已关注直接进对话）</span>
                </div>
                <div>
                  <strong style="color:var(--ink-primary);">② </strong>
                  在公众号对话框<strong style="color:var(--wechat);">发送下方 6 位数字</strong>即可自动登录
                </div>
              </div>

              <div style="width:100%;padding:10px 14px;border-radius:12px;background:rgba(7,193,96,0.06);border:1px solid rgba(7,193,96,0.22);display:flex;align-items:center;justify-content:space-between;gap:10px;">
                <div
                  class="mono tabular"
                  style={`font-size:24px;font-weight:700;letter-spacing:0.18em;padding-left:4px;color:${
                    canRefreshCode ? "var(--ink-muted)" : "var(--wechat)"
                  };`}
                >
                  {pollStatus === "loading" ? "······" : code || "------"}
                </div>

                {canRefreshCode ? (
                  <button type="button" class="btn btn-wechat btn-sm" onClick={generateCode}>
                    刷新
                  </button>
                ) : (
                  <button type="button" class="btn btn-wechat btn-sm" onClick={copyCode} disabled={!code}>
                    {copied ? "已复制" : "复制"}
                  </button>
                )}
              </div>

              <div style="margin-top:12px;font-size:12px;color:var(--ink-muted);display:flex;align-items:center;justify-content:center;gap:6px;">
                {pollStatus === "pending" && (
                  <>
                    <span style="width:6px;height:6px;border-radius:999px;background:var(--wechat);display:inline-block;" />
                    <span class="tabular">等待发送 6 位数字（{mm}:{ss}）· 每次重登需发最新数字</span>
                  </>
                )}
                {pollStatus === "expired" && <span>数字已过期，点击刷新获取新数字</span>}
                {pollStatus === "error" && <span>获取失败，请点击刷新</span>}
                {pollStatus === "done" && <span style="color:var(--wechat);font-weight:600;">验证成功，正在进入…</span>}
              </div>

              <div style="margin-top:10px;">
                <button
                  type="button"
                  onClick={() => setShowDemo((v) => !v)}
                  style="border:0;background:none;padding:4px 8px;font-size:12.5px;color:var(--brand);cursor:pointer;display:inline-flex;align-items:center;gap:5px;"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                    <circle cx="12" cy="12" r="10" />
                    <polygon points="10 8 16 12 10 16 10 8" fill="currentColor" stroke="none" />
                  </svg>
                  <span style="text-decoration:underline;text-underline-offset:3px;">
                    {showDemo ? "收起扫码登录演示" : "不会登录？查看扫码登录演示"}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      ) : (
        /* TAB 2: Optional Username / Email + Password (WeChat-verified learners bind in /me/) */
        <form onSubmit={submitPasswordAuth} style="display:grid;gap:12px;text-align:left;">
          <p style="margin:0 0 4px;font-size:13px;color:var(--ink-muted);text-align:center;">
            使用在个人中心绑定的自定义账号密码登录
          </p>

          <div>
            <label style="display:block;font-size:12.5px;color:var(--ink-secondary);margin-bottom:5px;">
              用户名或邮箱
            </label>
            <input
              type="text"
              required
              autoComplete="username"
              placeholder="输入您设置的用户名或邮箱"
              value={loginId}
              onInput={(e) => setLoginId((e.target as HTMLInputElement).value)}
              style="width:100%;height:40px;padding:0 12px;border-radius:10px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
            />
          </div>

          <div>
            <label style="display:block;font-size:12.5px;color:var(--ink-secondary);margin-bottom:5px;">
              密码
            </label>
            <input
              type="password"
              required
              minLength={6}
              autoComplete="current-password"
              placeholder="输入登录密码"
              value={password}
              onInput={(e) => setPassword((e.target as HTMLInputElement).value)}
              style="width:100%;height:40px;padding:0 12px;border-radius:10px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
            />
          </div>

          {pwError && (
            <div style="padding:9px 12px;border-radius:9px;background:var(--err-soft);color:var(--err);font-size:12.5px;">
              {pwError}
            </div>
          )}

          <button type="submit" class="btn btn-primary" style="width:100%;margin-top:4px;" disabled={pwBusy}>
            {pwBusy ? "登录中…" : "登录"}
          </button>

          <p style="margin:4px 0 0;font-size:12px;color:var(--ink-muted);text-align:center;line-height:1.6;">
            首次使用请先通过左侧
            <button
              type="button"
              onClick={() => {
                setResetFlow(false);
                setTab("wechat");
              }}
              style="border:0;background:none;color:var(--wechat);font-weight:600;cursor:pointer;padding:0 3px;"
            >
              微信登录
            </button>
            ·
            <button
              type="button"
              onClick={() => {
                setResetFlow(true);
                setTab("wechat");
              }}
              style="border:0;background:none;color:var(--brand);font-weight:600;cursor:pointer;padding:0 3px;"
            >
              忘记密码？微信验证找回
            </button>
          </p>
        </form>
      )}

      {devMockEnabled && (
        <button
          type="button"
          class="btn btn-secondary"
          style="width:100%;margin-top:14px;"
          disabled={busy}
          onClick={handleDevMockLogin}
        >
          {busy ? "登录中…" : "本地开发模拟登录"}
        </button>
      )}
      </div>

      {demoVisible && (
        <WeChatLoginDemo
          accountName={accountName}
          code={code}
          onClose={() => setShowDemo(false)}
        />
      )}
    </div>
  );
}
