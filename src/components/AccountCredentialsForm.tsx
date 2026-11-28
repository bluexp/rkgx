import { useState } from "preact/hooks";
import Icon from "./Icon";

interface Props {
  initialLoginId: string;
  defaultOpen?: boolean;
}

export default function AccountCredentialsForm({ initialLoginId, defaultOpen = false }: Props) {
  const [open, setOpen] = useState(defaultOpen);
  const [loginId, setLoginId] = useState(initialLoginId);
  const [password, setPassword] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  async function save(e: Event) {
    e.preventDefault();
    setMsg(null);
    if (password.length < 6) {
      setMsg({ type: "err", text: "密码至少需要 6 位" });
      return;
    }
    if (password !== confirmPw) {
      setMsg({ type: "err", text: "两次输入的密码不一致" });
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/v1/me/credentials", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ loginId: loginId.trim(), password }),
      });
      const data = (await res.json()) as { ok?: boolean; loginId?: string; error?: string };
      if (!res.ok || !data.ok) {
        setMsg({ type: "err", text: data.error || "保存失败，请重试" });
        return;
      }
      setLoginId(data.loginId || loginId.trim());
      setPassword("");
      setConfirmPw("");
      setMsg({ type: "ok", text: "已保存！以后换设备可直接用该账号密码登录" });
    } catch {
      setMsg({ type: "err", text: "网络异常，请稍后重试" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div style="margin-top:10px;padding-top:10px;border-top:1px solid var(--border-hairline);">
      <button type="button" class="btn btn-ghost btn-sm ic-inline" style="padding-left:0;" onClick={() => setOpen((v) => !v)}>
        {open ? (
          <>
            <Icon name="chevron-up" size={15} />
            <span>收起密码设置</span>
          </>
        ) : initialLoginId ? (
          <>
            <Icon name="key" size={14} />
            <span>登录账号：{initialLoginId}（修改）</span>
          </>
        ) : (
          <>
            <Icon name="key" size={14} />
            <span>设置账号密码（方便在电脑上直接登录）</span>
          </>
        )}
      </button>

      {open && (
        <form onSubmit={save} style="width:100%;margin-top:12px;display:grid;gap:12px;">
          <div class="grid-3">
            <div>
              <label for="cred-id" style="display:block;font-size:12.5px;color:var(--ink-muted);margin-bottom:5px;">
                登录用户名或邮箱
              </label>
              <input
                id="cred-id"
                type="text"
                required
                placeholder="例如 ben 或邮箱"
                value={loginId}
                onInput={(e) => setLoginId((e.target as HTMLInputElement).value)}
                style="width:100%;height:38px;padding:0 12px;border-radius:10px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
              />
            </div>
            <div>
              <label for="cred-pw" style="display:block;font-size:12.5px;color:var(--ink-muted);margin-bottom:5px;">
                设置登录密码（至少 6 位）
              </label>
              <input
                id="cred-pw"
                type="password"
                required
                minLength={6}
                placeholder="输入新密码"
                value={password}
                onInput={(e) => setPassword((e.target as HTMLInputElement).value)}
                style="width:100%;height:38px;padding:0 12px;border-radius:10px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
              />
            </div>
            <div>
              <label for="cred-pw2" style="display:block;font-size:12.5px;color:var(--ink-muted);margin-bottom:5px;">
                再次确认密码
              </label>
              <input
                id="cred-pw2"
                type="password"
                required
                minLength={6}
                placeholder="再次输入密码"
                value={confirmPw}
                onInput={(e) => setConfirmPw((e.target as HTMLInputElement).value)}
                style="width:100%;height:38px;padding:0 12px;border-radius:10px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
              />
            </div>
          </div>

          <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
            <button type="submit" class="btn btn-primary btn-sm" disabled={saving}>
              {saving ? "保存中…" : "保存账号密码"}
            </button>
            {msg && (
              <span style={`font-size:13px;color:${msg.type === "ok" ? "var(--ok)" : "var(--err)"};`}>
                {msg.text}
              </span>
            )}
          </div>
        </form>
      )}
    </div>
  );
}
