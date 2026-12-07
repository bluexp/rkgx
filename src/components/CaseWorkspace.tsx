import { useEffect, useState } from "preact/hooks";

interface Props {
  caseId: string;
  partsCount: number;
  answer: string;
  learningAnswerHtml?: string;
  userId?: string;
}

export default function CaseWorkspace({ caseId, partsCount, answer, learningAnswerHtml, userId }: Props) {
  const storageKey = userId ? `rkgx_member_case:${userId}:${caseId}` : `rkgx_case_${caseId}`;
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "local">("idle");
  const [pointsMsg, setPointsMsg] = useState("");
  const [showAnswer, setShowAnswer] = useState(false);

  useEffect(() => {
    // Load localStorage first
    try {
      const local = JSON.parse(localStorage.getItem(storageKey) || "{}");
      if (local && typeof local === "object") setDrafts(local);
    } catch {}

    // Overlay cloud drafts if WeChat logged in
    if (userId) {
      fetch(`/api/v1/drafts/case/${encodeURIComponent(caseId)}`)
        .then((r) => r.json() as Promise<{ drafts?: { part_no: number; content: string }[] }>)
        .then((data) => {
          if (!data.drafts?.length) return;
          setDrafts((prev) => {
            const next = { ...prev };
            for (const d of data.drafts!) next[d.part_no] = d.content;
            return next;
          });
        })
        .catch(() => {});
    }
  }, [caseId, storageKey, userId]);

  async function savePart(partNo: number, content: string) {
    const next = { ...drafts, [partNo]: content };
    setDrafts(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {}

    if (!userId) {
      setSaveState("local");
      return;
    }
    setSaveState("saving");
    try {
      const res = await fetch("/api/v1/drafts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetType: "case", targetId: caseId, partNo, content }),
      });
      if (res.ok) {
        const data = (await res.json()) as { pointsAwarded?: number; pointsBalance?: number };
        setSaveState("saved");
        if (data.pointsAwarded && data.pointsAwarded > 0) {
          setPointsMsg(`✦ 撰写案例草稿获 +${data.pointsAwarded} 学分（当前 ${data.pointsBalance} 分）`);
        }
      } else {
        setSaveState("local");
      }
    } catch {
      setSaveState("local");
    }
  }

  const parts = Array.from({ length: Math.max(1, partsCount) }, (_, i) => i + 1);

  return (
    <section style="margin-top:24px;display:grid;gap:16px;">
      <div class="card">
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;margin-bottom:14px;">
          <h2 style="margin:0;font-size:1.0625rem;">我的答题草稿</h2>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
            {pointsMsg && <span class="badge badge-amber">{pointsMsg}</span>}
            <span class="badge badge-muted">
            {saveState === "saving"
              ? "正在保存…"
              : saveState === "saved"
              ? "已自动保存"
              : saveState === "local"
              ? "已暂存在本机"
              : "输入后自动保存"}
            </span>
          </div>
        </div>

        <div style="display:grid;gap:14px;">
          {parts.map((p) => (
            <div key={p}>
              <label
                for={`part-${p}`}
                style="display:block;font-size:0.84375rem;font-weight:600;color:var(--ink-secondary);margin-bottom:6px;"
              >
                问题 {p}
              </label>
              <textarea
                id={`part-${p}`}
                rows={4}
                value={drafts[p] || ""}
                placeholder={`写下问题 ${p} 的答题要点或计算过程…`}
                onInput={(e) => {
                  const val = (e.target as HTMLTextAreaElement).value;
                  setDrafts((prev) => ({ ...prev, [p]: val }));
                }}
                onBlur={(e) => savePart(p, (e.target as HTMLTextAreaElement).value)}
                style="width:100%;padding:12px 14px;border-radius:10px;border:1px solid var(--border-strong);background:var(--bg-canvas);line-height:1.7;resize:vertical;"
              />
            </div>
          ))}
        </div>

        <div style="margin-top:16px;display:flex;flex-wrap:wrap;gap:10px;">
          <button type="button" class="btn btn-primary" onClick={() => setShowAnswer((v) => !v)}>
            {showAnswer ? "收起参考答案" : "查看参考答案"}
          </button>
          {!userId && (
            <a href={`/login/?next=${encodeURIComponent(`/exams/cases/${caseId}/`)}`} class="btn btn-wechat btn-sm">
              微信登录同步草稿
            </a>
          )}
        </div>
      </div>

      {showAnswer && (
        <div class="card" style="background:var(--bg-subtle);border-color:var(--brand);">
          <h3 style="margin:0 0 12px;font-size:1rem;color:var(--brand);">参考答案与解析</h3>
          {learningAnswerHtml ? (
            <div data-learning-content style="white-space:pre-line;font-size:0.90625rem;line-height:1.85;color:var(--ink-primary);"
              dangerouslySetInnerHTML={{ __html: learningAnswerHtml }} />
          ) : (
            <div style="white-space:pre-line;font-size:0.90625rem;line-height:1.85;color:var(--ink-primary);">{answer}</div>
          )}
        </div>
      )}
    </section>
  );
}
