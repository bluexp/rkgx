import { useState } from "preact/hooks";

export default function AdminLoginForm() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function onSubmit(e: Event) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/v1/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: username.trim(), password }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setError(data.error || "登录失败，请检查用户名与密码");
        return;
      }
      window.location.href = "/admin/";
    } catch {
      setError("网络请求失败，请稍后重试");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} class="card" style="max-width:420px;margin:0 auto;padding:32px 26px;display:grid;gap:16px;">
      <div style="text-align:center;">
        <span class="badge badge-brand" style="margin-bottom:10px;">
          xxxtxmgls.com 管理后台
        </span>
        <h1 class="serif" style="margin:0 0 6px;font-size:24px;">
          超级管理员登录
        </h1>
        <p style="margin:0;font-size:13px;color:var(--ink-muted);">
          用于管理全站文档、学伴账号与学分兑换系统
        </p>
      </div>

      <div>
        <label for="adm-user" style="display:block;font-size:13px;color:var(--ink-secondary);margin-bottom:5px;">
          管理员用户名
        </label>
        <input
          id="adm-user"
          type="text"
          required
          autoComplete="username"
          value={username}
          onInput={(e) => setUsername((e.target as HTMLInputElement).value)}
          placeholder="请输入管理员账号"
          style="width:100%;height:42px;padding:0 14px;border-radius:10px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
        />
      </div>

      <div>
        <label for="adm-pass" style="display:block;font-size:13px;color:var(--ink-secondary);margin-bottom:5px;">
          管理员密码
        </label>
        <input
          id="adm-pass"
          type="password"
          required
          autoComplete="current-password"
          value={password}
          onInput={(e) => setPassword((e.target as HTMLInputElement).value)}
          placeholder="请输入密码"
          style="width:100%;height:42px;padding:0 14px;border-radius:10px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
        />
      </div>

      {error && (
        <div style="padding:10px 12px;border-radius:8px;background:var(--err-soft);color:var(--err);font-size:13px;">
          {error}
        </div>
      )}

      <button type="submit" class="btn btn-primary" disabled={busy} style="width:100%;min-height:44px;">
        {busy ? "验证中…" : "登录管理后台"}
      </button>

      <div style="text-align:center;font-size:12.5px;color:var(--ink-muted);">
        普通学伴请前往 <a href="/login/" style="color:var(--brand);text-decoration:underline;">微信扫码登录</a>
      </div>
    </form>
  );
}
