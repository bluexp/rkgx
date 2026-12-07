import { useEffect, useRef, useState } from "preact/hooks";
import type { JSX } from "preact";
import { DEVELOPER_CONSOLE_PATH, DEVELOPER_LIMITS, type DeveloperConsoleState, type DeveloperKey } from "@/lib/developer-api";
import DeveloperAgentPrompt from "@/components/DeveloperAgentPrompt";

const dateTime = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Shanghai" });
const loginHref = "/login/?next=%2Fdevelopers%2F";

async function consoleRequest<T>(path = "", options?: RequestInit): Promise<T> {
  const response = await fetch(`${DEVELOPER_CONSOLE_PATH}${path}`, { ...options, cache: "no-store" });
  if (response.status === 401) throw new Error("请重新登录网站后继续。");
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const message = body && typeof body === "object" && "message" in body ? body.message : null;
    throw new Error(typeof message === "string" ? message : "请求未完成，请稍后重试。");
  }
  return response.json();
}

export default function DeveloperConsole({ agentPrompt }: { agentPrompt: string }) {
  const [state, setState] = useState<DeveloperConsoleState | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [name, setName] = useState("");
  const [newCredential, setNewCredential] = useState<{ key: DeveloperKey; token: string } | null>(null);
  const [pendingRevoke, setPendingRevoke] = useState<string | null>(null);
  const tokenField = useRef<HTMLInputElement>(null);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (error) {
      setError(error instanceof Error ? error.message : "请求未完成，请稍后重试。");
    } finally {
      setBusy(false);
    }
  }

  async function refresh() {
    setState(await consoleRequest<DeveloperConsoleState>());
  }

  useEffect(() => {
    void run(refresh);
    const clearCredential = () => setNewCredential(null);
    window.addEventListener("pagehide", clearCredential);
    return () => window.removeEventListener("pagehide", clearCredential);
  }, []);

  useEffect(() => {
    if (newCredential) tokenField.current?.focus();
  }, [newCredential]);

  async function create(event: JSX.TargetedSubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || newCredential) return;
    await run(async () => {
      const created = await consoleRequest<{ key: DeveloperKey; token: string }>("/keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim() }),
      });
      setState((current) => current && { ...current, keys: [created.key, ...current.keys] });
      setName("");
      setNewCredential(created);
      setNotice("密钥已创建，智能体提示词已就绪。");
    });
  }

  async function revoke(key: DeveloperKey) {
    await run(async () => {
      await consoleRequest(`/keys/${encodeURIComponent(key.id)}`, { method: "DELETE" });
      setState((current) => current && { ...current, keys: current.keys.filter(({ id }) => id !== key.id) });
      setPendingRevoke(null);
      if (newCredential?.key.id === key.id) setNewCredential(null);
      setNotice(`密钥「${key.name}」已撤销。`);
    });
  }

  async function copyToken() {
    if (!newCredential) return;
    try {
      await navigator.clipboard.writeText(newCredential.token);
      setNotice("密钥已复制。");
    } catch {
      tokenField.current?.focus();
      tokenField.current?.select();
      setNotice("已选中密钥，请手动复制。");
    }
  }

  return (
    <div>
      {!state && busy && <p role="status">正在读取开发者账号…</p>}
      {error && (
        <p class="developer-error" role="alert">
          {error} {error === "请重新登录网站后继续。" && <a href={loginHref}>前往登录</a>}
        </p>
      )}
      <p class="developer-notice" role="status" hidden={!notice}>{notice}</p>
      {!state && !busy && (
        <button type="button" class="btn btn-secondary" onClick={() => void run(refresh)}>重新加载</button>
      )}
      {state && !state.registeredAt && (
        <>
          <p>使用当前网站账号开通开发者权限。开通后即可创建 API 密钥。</p>
          <button type="button" class="btn btn-primary" disabled={busy} onClick={() => void run(async () => {
            setState(await consoleRequest<DeveloperConsoleState>("/register", { method: "POST" }));
            setNotice("开发者账号已开通。");
          })}>{busy ? "正在开通…" : "注册开发者"}</button>
        </>
      )}
      {state?.registeredAt && (
        <>
          <div class="developer-key-heading">
            <h3>API 密钥</h3>
            <span class="tabular">{state.keys.length} / {DEVELOPER_LIMITS.keys} 把</span>
          </div>
          {newCredential && (
            <div class="developer-credential">
              <label for="developer-new-token">新密钥 · 此处仅显示一次</label>
              <input ref={tokenField} id="developer-new-token" type="text" value={newCredential.token} readOnly spellcheck={false} autocomplete="off" />
              <div class="developer-actions">
                <button type="button" class="btn btn-primary btn-sm" onClick={() => void copyToken()}>复制密钥</button>
                <button type="button" class="btn btn-secondary btn-sm" onClick={() => {
                  setNewCredential(null);
                  setNotice("");
                }}>收起密钥</button>
              </div>
            </div>
          )}
          {!newCredential && state.keys.length < DEVELOPER_LIMITS.keys && (
            <form class="developer-key-form" onSubmit={create}>
              <label for="developer-key-name">密钥名称</label>
              <div class="developer-actions">
                <input id="developer-key-name" value={name} onInput={(event) => setName(event.currentTarget.value)}
                  required maxlength={40} placeholder="例如 备考智能体" autocomplete="off" />
                <button type="submit" class="btn btn-primary" disabled={busy || !name.trim()}>创建密钥</button>
              </div>
            </form>
          )}
          <DeveloperAgentPrompt prompt={agentPrompt} expanded={Boolean(newCredential)} />
          {state.keys.length === 0 ? <p class="developer-empty">还没有 API 密钥。</p> : (
            <ul class="developer-keys">
              {state.keys.map((key) => (
                <li key={key.id}>
                  <div class="developer-key-meta">
                    <strong>{key.name}</strong>
                    <code>{key.prefix}…</code>
                    <time dateTime={key.createdAt}>{dateTime.format(new Date(key.createdAt))}</time>
                  </div>
                  {pendingRevoke === key.id ? (
                    <div class="developer-actions">
                      <button type="button" class="btn btn-secondary btn-sm developer-danger" disabled={busy}
                        onClick={() => void revoke(key)} aria-label={`确认撤销 ${key.name}`}>确认撤销</button>
                      <button type="button" class="btn btn-secondary btn-sm" disabled={busy}
                        onClick={() => setPendingRevoke(null)}>取消</button>
                    </div>
                  ) : (
                    <button type="button" class="btn btn-secondary btn-sm developer-danger" disabled={busy}
                      onClick={() => setPendingRevoke(key.id)} aria-label={`撤销 ${key.name}`}>撤销</button>
                  )}
                </li>
              ))}
            </ul>
          )}
          <div class="developer-usage">
            <div>
              <div class="developer-count"><strong class="tabular">{state.dayCount}</strong><span> / {DEVELOPER_LIMITS.day}</span></div>
              <p>今日已用次数 · 北京时间 00:00 重置</p>
            </div>
            <button type="button" class="btn btn-secondary btn-sm" disabled={busy} onClick={() => void run(async () => {
              await refresh();
              setNotice("用量和密钥列表已刷新。");
            })}>刷新用量</button>
          </div>
        </>
      )}
      {!state?.registeredAt && <DeveloperAgentPrompt prompt={agentPrompt} />}
    </div>
  );
}
