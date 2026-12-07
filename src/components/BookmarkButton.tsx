import { useState } from "preact/hooks";

interface Props {
  entityType: "article" | "question" | "case";
  entityId: string;
  isLoggedIn: boolean;
  initialBookmarked?: boolean;
}

export default function BookmarkButton({
  entityType,
  entityId,
  isLoggedIn,
  initialBookmarked = false,
}: Props) {
  const [bookmarked, setBookmarked] = useState(initialBookmarked);
  const [busy, setBusy] = useState(false);

  async function toggle() {
    if (busy) return;
    if (!isLoggedIn) {
      const next = encodeURIComponent(window.location.pathname + window.location.search);
      window.location.href = `/login/?next=${next}`;
      return;
    }
    const optimistic = !bookmarked;
    setBookmarked(optimistic);
    setBusy(true);
    try {
      const res = await fetch("/api/v1/bookmarks/toggle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entityType, entityId }),
      });
      if (!res.ok) {
        setBookmarked(!optimistic);
        return;
      }
      const data = (await res.json()) as { bookmarked?: boolean };
      if (typeof data.bookmarked === "boolean") {
        setBookmarked(data.bookmarked);
      }
    } catch {
      setBookmarked(!optimistic);
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={busy}
      aria-pressed={bookmarked}
      title={bookmarked ? "取消收藏" : "收藏到个人中心"}
      class="icon-btn"
      style={
        bookmarked
          ? "height:30px;padding:0 11px;font-size:0.78125rem;background:var(--accent-amber-soft);color:var(--accent-amber);border-color:rgba(161,77,28,0.24);font-weight:600;"
          : "height:30px;padding:0 11px;font-size:0.78125rem;"
      }
    >
      <span style="font-size:0.84375rem;line-height:1;">{bookmarked ? "★" : "☆"}</span>
      <span>{bookmarked ? "已收藏" : "收藏"}</span>
    </button>
  );
}
