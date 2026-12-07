import { useState } from "preact/hooks";
import { PERSONAL_NOTE_MAX_LENGTH } from "@/lib/personal-article-notes";

interface Props {
  accountId: string;
  articleId: string;
  text: string;
  revision: number;
}

export default function PersonalNoteEditor(props: Props) {
  const [saved, setSaved] = useState({ text: props.text, revision: props.revision });
  const [draft, setDraft] = useState(props.text);
  const [editing, setEditing] = useState(!props.revision);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const length = [...draft].length;

  async function save(text: string) {
    if (busy || [...text].length > PERSONAL_NOTE_MAX_LENGTH) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(`/api/v1/personal-notes/${encodeURIComponent(props.articleId)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", "X-Rkgx-Note-Account": props.accountId },
        body: JSON.stringify({ text, revision: saved.revision }),
      });
      const data = await response.json<{ revision?: number; message?: string }>().catch(() => null);
      if (!response.ok || typeof data?.revision !== "number") {
        setMessage(data?.message || "保存失败，请重试。");
        return;
      }
      setSaved({ text, revision: data.revision });
      setDraft(text);
      setEditing(false);
      setMessage(text ? "已保存" : "个人文字为空");
    } catch {
      setMessage("保存失败，请重试。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section class="personal-note-section" aria-labelledby="personal-note-text-heading">
      <h2 id="personal-note-text-heading">个人文字</h2>
      {editing ? (
        <form onSubmit={(event) => { event.preventDefault(); void save(draft); }}>
          <textarea
            aria-labelledby="personal-note-text-heading"
            aria-describedby="personal-note-length"
            rows={6}
            disabled={busy}
            value={draft}
            onInput={(event) => setDraft(event.currentTarget.value)}
          />
          <div class="personal-note-actions">
            <button type="submit" class="btn btn-primary btn-sm" disabled={busy || length > PERSONAL_NOTE_MAX_LENGTH}>
              {busy ? "保存中…" : "保存"}
            </button>
            <button type="button" class="btn btn-secondary btn-sm" disabled={busy} onClick={() => {
              setDraft(saved.text);
              setEditing(false);
              setMessage("");
            }}>取消</button>
            <span class={length > PERSONAL_NOTE_MAX_LENGTH ? "note-length note-length-over" : "note-length"} id="personal-note-length">
              {length} / {PERSONAL_NOTE_MAX_LENGTH} 字
            </span>
          </div>
        </form>
      ) : (
        <>
          {saved.text ? <p class="personal-note-text">{saved.text}</p> : <p class="personal-note-muted">暂无个人文字</p>}
          <div class="personal-note-actions">
            <button type="button" class="btn btn-secondary btn-sm" disabled={busy} onClick={() => {
              setEditing(true);
              setMessage("");
            }}>{saved.text ? "编辑文字" : "添加文字"}</button>
            {saved.text && <button type="button" class="btn btn-secondary btn-sm note-clear" disabled={busy} onClick={() => {
              if (window.confirm("清空这篇笔记的个人文字？")) void save("");
            }}>清空文字</button>}
          </div>
        </>
      )}
      <p class="personal-note-feedback" role="status">{message}</p>
    </section>
  );
}
