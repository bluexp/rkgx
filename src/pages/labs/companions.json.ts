import type { APIRoute } from "astro";
import { z } from "zod";
import { checkRateLimit } from "@/lib/security";
import { parseStudentNumber } from "@/lib/student-number";
import { STUDY_PARTNER_FOLLOW_COST, followStudyPartner, requestStudyPartner, unfollowStudyPartner } from "@/lib/study-partners";
import { listTownResidents, readTownSettings, resolveTownContact, saveTownSettings } from "@/lib/study-town";
import { townScenes } from "@/components/labs/town-scenes";

const json = (body: unknown, status = 200) => Response.json(body, {
  status, headers: { "Cache-Control": "private, no-store", Vary: "Cookie" },
});
const contactAction = z.enum(["follow", "unfollow", "pair"]);
const submission = z.object({ account: z.string().min(1).max(128) }).and(z.union([
  z.object({ action: z.literal("settings"), sharing: z.boolean(), bio: z.string().max(240) }),
  z.object({ action: contactAction, residentId: z.string().regex(/^[0-9a-f]{16}$/) }),
  z.object({ action: contactAction, number: z.string().max(16) }),
]));

export const GET: APIRoute = async ({ locals, url }) => {
  const user = locals.user;
  const { DB_USER: db, SESSION_SECRET: secret } = locals.runtime.env;
  if (!secret) return json({ message: "小镇资料暂不可用。" }, 503);
  const requested = Number(url.searchParams.get("page") || "1");
  if (!Number.isInteger(requested) || requested < 1 || requested > 100000) return json({ message: "页码无效。" }, 400);
  const sceneParam = url.searchParams.get("scene");
  const scene = sceneParam === null ? undefined : Number(sceneParam || NaN);
  if (scene !== undefined && (!Number.isInteger(scene) || scene < 0 || scene >= townScenes.length)) {
    return json({ message: "场景无效。" }, 400);
  }
  const [page, settings] = await Promise.all([
    listTownResidents(db, user?.id ?? null, requested, secret, scene),
    user ? readTownSettings(db, user.id) : null,
  ]);
  return json({ ...page, settings, signedIn: Boolean(user) });
};

export const POST: APIRoute = async ({ request, url, locals }) => {
  const user = locals.user;
  if (!user) return json({ message: "登录后可以关注学伴。" }, 401);
  if (request.headers.get("origin") !== url.origin || request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
    return json({ message: "请求来源无效。" }, 403);
  }
  const parsed = submission.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ message: "操作无效。" }, 400);
  const input = parsed.data;
  if (input.account !== user.id) return json({ message: "登录账号已变更，请刷新后重试。" }, 409);
  const { DB_USER: db, SESSION_SECRET: secret } = locals.runtime.env;
  if (input.action === "settings") {
    const bio = input.bio.trim();
    if (Array.from(bio).length > 120) return json({ message: "简介最多填写 120 字。" }, 400);
    if (!await checkRateLimit(db, `study-town-settings:${user.id}`, 30, 3600)) return json({ message: "操作频率过高，请稍后再试。" }, 429);
    return await saveTownSettings(db, user.id, input.sharing, bio)
      ? json({ ok: true }) : json({ message: "请确认已分配学号，并允许其他学伴通过学号找到你。" }, 409);
  }
  const target = "residentId" in input ? input.residentId : parseStudentNumber(input.number);
  if (target === null) return json({ message: "未找到该学伴。" }, 404);
  if (input.action === "pair") {
    if (!await checkRateLimit(db, `study-partner-request:${user.id}`, 20, 86400)) {
      return json({ message: "今天的申请次数已用完，请明天再试。" }, 429);
    }
  } else if (!await checkRateLimit(db, `study-partner-lookup:${user.id}`, 60, 3600)) {
    return json({ message: "操作频率过高，请稍后再试。" }, 429);
  }
  if (!secret) return json({ message: "小镇资料暂不可用。" }, 503);
  const number = input.action === "unfollow" && typeof target === "number" ? target
    : await resolveTownContact(db, user.id, target, secret);
  if (number === null) return json({ message: "这位学伴暂时无法互动，请刷新小镇。" }, 409);
  if (input.action === "pair") {
    if (!await requestStudyPartner(db, user.id, number)) {
      return json({ message: "暂时无法申请结对，请刷新后查看对方状态。" }, 409);
    }
    return json({ ok: true, partnership: "sent" });
  }
  if (input.action === "unfollow") {
    await unfollowStudyPartner(db, user.id, number);
    return json({ ok: true, followed: false });
  }
  const follow = await followStudyPartner(db, user.id, number);
  if (!follow.ok) return json({ message: follow.reason === "insufficient_points"
    ? `学分不足，首次关注需要 ${STUDY_PARTNER_FOLLOW_COST} 学分。` : "这位学伴暂时无法关注，请刷新小镇。" }, 409);
  return json({ ...follow, followed: true });
};
