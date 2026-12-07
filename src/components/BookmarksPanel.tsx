import { useEffect, useState } from "preact/hooks";

interface BookmarkItem {
  entityType: "article" | "question" | "case";
  entityId: string;
  category: "study" | "notes" | "blog" | "question" | "case";
  title: string;
  subtitle: string;
  url: string;
  createdAt: string;
}

const CAT_BADGE: Record<string, { label: string; cls: string }> = {
  study: { label: "学习笔记", cls: "badge-brand" },
  notes: { label: "教材改写版", cls: "badge-amber" },
  blog: { label: "博客", cls: "badge-muted" },
  question: { label: "习题", cls: "badge-ok" },
  case: { label: "下午案例", cls: "badge-amber" },
};

export default function BookmarksPanel() {
  const [items, setItems] = useState<BookmarkItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<"all" | "study" | "notes" | "question" | "case">("all");

  useEffect(() => {
    fetch("/api/v1/bookmarks")
      .then((r) => r.json() as Promise<{ items?: BookmarkItem[] }>)
      .then((d) => setItems(d.items || []))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  async function removeItem(item: BookmarkItem) {
    setItems((prev) =>
      prev.filter((x) => !(x.entityType === item.entityType && x.entityId === item.entityId))
    );
    await fetch("/api/v1/bookmarks/toggle", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entityType: item.entityType, entityId: item.entityId }),
    });
  }

  const visible =
    filter === "all" ? items : items.filter((item) => item.category === filter);

  return (
    <div class="card" style="margin-bottom:28px;">
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;margin-bottom:14px;">
        <h2 style="margin:0;font-size:1.125rem;">我的收藏 ({items.length})</h2>
        <div style="display:flex;flex-wrap:wrap;gap:6px;">
          {(
            [
              ["all", "全部"],
              ["study", "学习笔记"],
              ["notes", "教材改写版"],
              ["question", "习题"],
              ["case", "下午案例"],
            ] as const
          ).map(([code, label]) => (
            <button
              key={code}
              type="button"
              class={`pill-link ${filter === code ? "active" : ""}`}
              style="padding:4px 11px;font-size:0.78125rem;"
              onClick={() => setFilter(code)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <p style="margin:0;font-size:0.84375rem;color:var(--ink-muted);">正在加载收藏记录…</p>
      ) : visible.length === 0 ? (
        <p style="margin:0;font-size:0.84375rem;color:var(--ink-muted);">
          {items.length === 0
            ? "还没有收藏。看笔记或做题时点右上角「☆ 收藏」，就会保存在这里。"
            : "该分类下暂无收藏。"}
        </p>
      ) : (
        <div style="display:grid;gap:10px;">
          {visible.map((item) => {
            const badge = CAT_BADGE[item.category] || { label: "收藏", cls: "badge-muted" };
            return (
              <div
                key={`${item.entityType}:${item.entityId}`}
                style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding:12px 14px;border-radius:10px;background:var(--bg-canvas);border:1px solid var(--border-hairline);"
              >
                <a href={item.url} style="flex:1;min-width:200px;display:block;">
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px;">
                    <span class={`badge ${badge.cls}`}>{badge.label}</span>
                    {item.subtitle && (
                      <span style="font-size:0.75rem;color:var(--ink-muted);">{item.subtitle}</span>
                    )}
                  </div>
                  <div style="font-size:0.90625rem;font-weight:600;color:var(--ink-primary);line-height:1.45;">
                    {item.title}
                  </div>
                </a>
                <button
                  type="button"
                  class="btn btn-ghost btn-sm"
                  style="font-size:0.75rem;color:var(--ink-muted);"
                  onClick={() => removeItem(item)}
                >
                  取消收藏
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
