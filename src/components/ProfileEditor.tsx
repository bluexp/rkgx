import { useState } from "preact/hooks";
import AvatarPicker from "./AvatarPicker";
import type { ProfileRewards } from "@/lib/profile-rewards";

interface Props {
  initialAvatarId: string;
  initialNickname: string;
  initialTargetExam: string;
  initialDailyGoal: number;
  profileRewards: ProfileRewards | null;
}

const EXAM_OPTIONS = ["2026年下半年", "2027年上半年", "2027年下半年", "长期系统学习"];
const GOAL_OPTIONS = [10, 15, 20, 30, 50];

function RewardHint({ points, bonus }: { points: number | null | undefined; bonus: number }) {
  if (points === undefined) return null;
  return (
    <small style={{ color: points === null ? "var(--brand)" : "var(--ink-muted)" }}>
      {points === null ? `首次修改 +${bonus} 学分` : points === 0 ? "已修改" : `已领 +${points}`}
    </small>
  );
}

export default function ProfileEditor({
  initialAvatarId,
  initialNickname,
  initialTargetExam,
  initialDailyGoal,
  profileRewards,
}: Props) {
  const [avatarId, setAvatarId] = useState(initialAvatarId);
  const examOptions =
    initialTargetExam && !EXAM_OPTIONS.includes(initialTargetExam)
      ? [initialTargetExam, ...EXAM_OPTIONS]
      : EXAM_OPTIONS;
  const goalOptions = GOAL_OPTIONS.includes(initialDailyGoal)
    ? GOAL_OPTIONS
    : [...GOAL_OPTIONS, initialDailyGoal].sort((a, b) => a - b);

  return (
    <div class="profile-editor">
      <AvatarPicker selected={avatarId} onSelect={setAvatarId} />
      <input type="hidden" name="avatarId" value={avatarId !== initialAvatarId ? avatarId : ""} />
      <div class="profile-editor-fields">
        <div class="profile-editor-field">
          <label for="pf-nick">
            昵称
            <RewardHint points={profileRewards?.nickname} bonus={50} />
          </label>
          <input id="pf-nick" name="nickname" type="text" maxLength={20} required defaultValue={initialNickname} />
        </div>
        <div class="profile-editor-field">
          <label for="pf-exam">
            目标考期
            <RewardHint points={profileRewards?.targetExam} bonus={20} />
          </label>
          <select id="pf-exam" name="targetExam" defaultValue={initialTargetExam}>
            {examOptions.map((option) => <option key={option} value={option}>{option}</option>)}
          </select>
        </div>
        <div class="profile-editor-field">
          <label for="pf-goal">
            每日练习目标
            <RewardHint points={profileRewards?.dailyGoal} bonus={20} />
          </label>
          <select id="pf-goal" name="dailyGoal" defaultValue={initialDailyGoal}>
            {goalOptions.map((goal) => <option key={goal} value={goal}>每日 {goal} 题</option>)}
          </select>
        </div>
      </div>
    </div>
  );
}
