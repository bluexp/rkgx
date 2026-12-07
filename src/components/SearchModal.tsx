import { useEffect, useRef, useState } from "preact/hooks";

interface SearchResult {
  entity_type: string;
  entity_id: string;
  url: string;
  title: string;
  subtitle: string;
  excerpt: string;
}

const TYPE_LABEL: Record<string, string> = {
  study: "学习笔记",
  notes: "教材改写版",
  blog: "博客",
  question: "题库",
  case: "案例分析",
};

export default function SearchModal() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<SearchResult[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      } else if (e.key === "Escape") {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 30);
  }, [open]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!open || trimmed.length < 2) {
      setResults([]);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    setResults([]);
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/v1/search?q=${encodeURIComponent(trimmed)}`, { signal });
        const data = (await res.json()) as { results?: SearchResult[] };
        if (!signal.aborted) setResults(data.results || []);
      } catch {
        if (!signal.aborted) setResults([]);
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    }, 220);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, query]);

  return (
    <>
      <button type="button" class="icon-btn" onClick={() => setOpen(true)} aria-label="全站搜索">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="11" cy="11" r="8" />
          <path d="m21 21-4.3-4.3" />
        </svg>
        <span style="display:none;" class="search-label">搜索</span>
        <span class="kbd-hint">⌘K</span>
      </button>

      {open && (
        <div
          class="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="全站搜索"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <div class="modal-box">
            <div class="search-input-row">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <circle cx="11" cy="11" r="8" />
                <path d="m21 21-4.3-4.3" />
              </svg>
              <input
                ref={inputRef}
                type="search"
                value={query}
                onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
                placeholder="搜索考点、术语或真题（如：挣值、WBS、风险）"
              />
              <button type="button" class="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>
                ESC
              </button>
            </div>
            <div class="search-results">
              {query.trim().length < 2 ? (
                <div style="padding:20px 14px;font-size:0.84375rem;color:var(--ink-muted);">
                  输入至少 2 个字，搜索笔记、教材改写版和真题。
                </div>
              ) : loading ? (
                <div style="padding:20px 14px;font-size:0.84375rem;color:var(--ink-muted);">搜索中…</div>
              ) : results.length === 0 ? (
                <div style="padding:20px 14px;font-size:0.84375rem;color:var(--ink-muted);">
                  没找到「{query}」，换个简短关键词试试。
                </div>
              ) : (
                results.map((r) => (
                  <a key={`${r.entity_type}-${r.entity_id}`} class="search-item" href={r.url} onClick={() => setOpen(false)}>
                    <div style="display:flex;align-items:center;gap:8px;margin-bottom:3px;">
                      <span class="badge badge-brand">{TYPE_LABEL[r.entity_type] || r.entity_type}</span>
                      <span style="font-size:0.75rem;color:var(--ink-muted);">{r.subtitle}</span>
                    </div>
                    <div style="font-weight:600;font-size:0.90625rem;color:var(--ink-primary);">{r.title}</div>
                    {r.excerpt && (
                      <div
                        style="font-size:0.78125rem;color:var(--ink-secondary);margin-top:3px;"
                        dangerouslySetInnerHTML={{ __html: r.excerpt }}
                      />
                    )}
                  </a>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
