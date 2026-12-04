import { z } from "zod";
import { avatarById } from "./avatars";
import { prepareMemberProfileDetailsUpdate, type MemberProfileDetails } from "./member-profile-details";
import { POINT_RULES, preparePointAward } from "./points";

export const profileUpdateSchema = z.object({
  avatarId: z.string().refine(id => Boolean(avatarById(id)), "请选择内置头像").optional(),
  nickname: z.string().trim().min(1, "昵称不能为空").max(20, "昵称最多 20 字"),
  targetExam: z.string().trim().min(2).max(24),
  dailyGoal: z.number().int().min(5).max(100),
});

const fields = [
  { key: "nickname", column: "nickname", label: "首次修改昵称", title: "首次修改个人昵称", points: POINT_RULES.PROFILE_NICKNAME },
  { key: "targetExam", column: "target_exam", label: "首次修改目标考期", title: "首次修改目标考期", points: POINT_RULES.PROFILE_TARGET_EXAM },
  { key: "dailyGoal", column: "daily_goal", label: "首次修改每日目标", title: "首次修改每日目标", points: POINT_RULES.PROFILE_DAILY_GOAL },
] as const;

type ProfileField = typeof fields[number]["key"];
// null means available, zero means edited before a reward was recorded.
export type ProfileRewards = Record<ProfileField, number | null>;

export async function readProfileRewards(db: D1Database, userId: string): Promise<ProfileRewards> {
  const keys = fields.map(field => `profile:${field.column}`);
  const { results } = await db.prepare(
    "SELECT event_key, delta FROM point_ledger WHERE user_id = ? AND event_key IN (?, ?, ?)"
  ).bind(userId, ...keys).all<{ event_key: string; delta: number }>();
  const amounts = new Map(results.map(row => [row.event_key, row.delta]));
  return {
    nickname: amounts.get("profile:nickname") ?? null,
    targetExam: amounts.get("profile:target_exam") ?? null,
    dailyGoal: amounts.get("profile:daily_goal") ?? null,
  };
}

export async function saveProfile(
  db: D1Database, userId: string, profile: z.infer<typeof profileUpdateSchema>, details?: MemberProfileDetails,
) {
  const now = new Date();
  // Compare all three fields to the stored profile before the final update in the same transaction.
  const awards = fields.flatMap(field => preparePointAward(db, {
    userId, eventType: "profile", eventKey: `profile:${field.column}`, points: field.points, title: field.title,
  }, now, { column: field.column, value: profile[field.key] }));

  const update = db.prepare(
    `UPDATE users SET nickname = ?, target_exam = ?, daily_goal = ?, avatar_url = COALESCE(?, avatar_url), updated_at = ? WHERE id = ?
     RETURNING points_balance, points_lifetime, avatar_url`
  ).bind(profile.nickname, profile.targetExam, profile.dailyGoal, avatarById(profile.avatarId)?.url ?? null, now.toISOString(), userId);
  const statements = [...awards, update];
  if (details) statements.push(prepareMemberProfileDetailsUpdate(db, userId, details));
  const results = await db.batch<{ points_balance: number; points_lifetime: number; avatar_url: string }>(statements);
  const balances = results[awards.length].results[0];
  if (!balances) throw new Error("user_not_found");
  const rewards = fields.filter((_, i) => results[i * 2].meta.changes > 0)
    .map(({ key, label, points }) => ({ key, label, points }));
  return { ...balances, rewards };
}
