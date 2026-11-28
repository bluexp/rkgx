import { useState } from "preact/hooks";
import Icon from "./Icon";

interface Props {
  initialNickname: string;
  initialTargetExam: string;
  initialDailyGoal: number;
  claimedNickname?: boolean;
  claimedTargetExam?: boolean;
  claimedDailyGoal?: boolean;
}

const EXAM_OPTIONS = ["2026年下半年", "2027年上半年", "2027年下半年", "长期系统学习"];
const GOAL_OPTIONS = [10, 15, 20, 30, 50];

export default function ProfileEditor({
  initialNickname,
  initialTargetExam,
  initialDailyGoal,
  claimedNickname = false,
  claimedTargetExam = false,
  claimedDailyGoal = false,
}: Props) {
  const [open, setOpen] = useState(false);
  const [nickname, setNickname] = useState(initialNickname);
  const [targetExam, setTargetExam] = useState(initialTargetExam);
  const [dailyGoal, setDailyGoal] = useState(initialDailyGoal);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const examOptions =
    initialTargetExam && !EXAM_OPTIONS.includes(initialTargetExam)
      ? [initialTargetExam, ...EXAM_OPTIONS]
      : EXAM_OPTIONS;
  const goalOptions = GOAL_OPTIONS.includes(initialDailyGoal)
    ? GOAL_OPTIONS
    : [...GOAL_OPTIONS, initialDailyGoal].sort((a, b) => a - b);

  const remainingBonus =
    (claimedNickname ? 0 : 50) + (claimedTargetExam ? 0 : 20) + (claimedDailyGoal ? 0 : 20);

  async function save(e: Event) {
    e.preventDefault();
    setSaving(true);
    setMsg(null);
    try {
      const res = await fetch("/api/v1/me/profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nickname: nickname.trim(), targetExam, dailyGoal }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        pointsAwarded?: number;
        rewards?: Array<{ key: string; label: string; points: number }>;
      };
      if (res.ok && data.ok) {
        if (data.pointsAwarded && data.pointsAwarded > 0) {
          const detail = (data.rewards || []).map((r) => `${r.label} +${r.points}`).join("、");
          setMsg({
            type: "ok",
            text: `资料已保存，获得 +${data.pointsAwarded} 积分（${detail}）`,
          });
          setTimeout(() => window.location.reload(), 1200);
        } else {
          setMsg({ type: "ok", text: "资料已保存" });
          setTimeout(() => window.location.reload(), 450);
        }
      } else {
        setMsg({ type: "err", text: data.error || "保存失败，请重试" });
      }
    } catch {
      setMsg({ type: "err", text: "网络异常，请稍后重试" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div style="margin-top:14px;padding-top:14px;border-top:1px solid var(--border-hairline);">
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
        <button type="button" class="btn btn-ghost btn-sm ic-inline" style="padding-left:0;" onClick={() => setOpen((v) => !v)}>
          {open ? (
            <>
              <Icon name="chevron-up" size={15} />
              <span>收起设置</span>
            </>
          ) : (
            <>
              <Icon name="edit" size={14} />
              <span>修改昵称与备考计划</span>
            </>
          )}
        </button>
        {remainingBonus > 0 && (
          <span class="badge badge-brand" style="font-size:11.5px;">
            首次修改可领 +{remainingBonus} 积分
          </span>
        )}
      </div>

      {open && (
        <form
          onSubmit={save}
          style="width:100%;margin-top:12px;display:grid;gap:12px;"
        >
          <div class="grid-3">
            <div>
              <label
                for="pf-nick"
                style="display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:12.5px;color:var(--ink-muted);margin-bottom:5px;"
              >
                <span>昵称</span>
                <span style={`font-size:11.5px;color:${claimedNickname ? "var(--ink-faint)" : "var(--brand)"};`}>
                  {claimedNickname ? "已领 +50" : "首次修改 +50 积分"}
                </span>
              </label>
              <input
                id="pf-nick"
                type="text"
                maxLength={20}
                required
                value={nickname}
                onInput={(e) => setNickname((e.target as HTMLInputElement).value)}
                placeholder="输入您的称呼"
                style="width:100%;height:38px;padding:0 12px;border-radius:10px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
              />
            </div>

            <div>
              <label
                for="pf-exam"
                style="display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:12.5px;color:var(--ink-muted);margin-bottom:5px;"
              >
                <span>目标考期</span>
                <span style={`font-size:11.5px;color:${claimedTargetExam ? "var(--ink-faint)" : "var(--brand)"};`}>
                  {claimedTargetExam ? "已领 +20" : "首次修改 +20 积分"}
                </span>
              </label>
              <select
                id="pf-exam"
                value={targetExam}
                onChange={(e) => setTargetExam((e.target as HTMLSelectElement).value)}
                style="width:100%;height:38px;padding:0 10px;border-radius:10px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
              >
                {examOptions.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                for="pf-goal"
                style="display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:12.5px;color:var(--ink-muted);margin-bottom:5px;"
              >
                <span>每日练习目标（题/天）</span>
                <span style={`font-size:11.5px;color:${claimedDailyGoal ? "var(--ink-faint)" : "var(--brand)"};`}>
                  {claimedDailyGoal ? "已领 +20" : "首次修改 +20 积分"}
                </span>
              </label>
              <select
                id="pf-goal"
                value={dailyGoal}
                onChange={(e) => setDailyGoal(Number((e.target as HTMLSelectElement).value))}
                style="width:100%;height:38px;padding:0 10px;border-radius:10px;border:1px solid var(--border-strong);background:var(--bg-canvas);"
              >
                {goalOptions.map((n) => (
                  <option key={n} value={n}>
                    每日 {n} 题
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
            <button type="submit" class="btn btn-primary btn-sm" disabled={saving}>
              {saving ? "保存中…" : "保存资料"}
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
