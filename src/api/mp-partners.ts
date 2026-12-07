import { Hono } from "hono";
import { z } from "zod";
import { getSessionUser, type SessionUser } from "@/lib/auth";
import { avatarByUrl } from "@/lib/avatars";
import { genderLabels, readMemberProfileDetails } from "@/lib/member-profile-details";
import { beijingDate } from "@/lib/points";
import { checkRateLimit } from "@/lib/security";
import { formatStudentNumber, parseStudentNumber } from "@/lib/student-number";
import {
  STUDY_PARTNER_DETAILS_COST, STUDY_PARTNER_FOLLOW_COST, endStudyPartnership, findStudyPartner, followStudyPartner, likeStudyPartner,
  listFollowedStudyPartners, listStudyPartners, readStudyPartnerProgress, requestStudyPartner,
  respondToStudyPartner, unfollowStudyPartner, unlockStudyPartnerDetails,
  type StudyPartnerIdentity, type StudyPartnerProfile,
} from "@/lib/study-partners";

export const mpPartnersApp = new Hono<{ Bindings: { DB_USER: D1Database }; Variables: { user: SessionUser } }>();

const actionSchema = z.union([
  z.object({ action: z.enum(["request", "follow", "unfollow", "details"]), number: z.string().max(16) }),
  z.object({ action: z.enum(["accept", "decline", "like", "end"]), requestId: z.string().uuid() }),
  z.object({ action: z.literal("visibility"), discoverable: z.boolean() }),
]);
const submissionSchema = z.object({ accountId: z.string().min(1).max(128) }).and(actionSchema);

function identity(member: StudyPartnerIdentity) {
  return {
    number: formatStudentNumber(member.number), nickname: member.nickname,
    avatarUrl: avatarByUrl(member.avatar_url)?.url ?? "", targetExam: member.target_exam,
  };
}

function details(member: StudyPartnerProfile) {
  return { birthMonth: member.birth_month, gender: member.gender ? genderLabels[member.gender] : null, province: member.province };
}

mpPartnersApp.use("*", async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  const user = await getSessionUser(c.env.DB_USER, null, c.req.header("authorization") || null);
  if (!user) return c.json({ error: "auth_required", message: "请先登录。" }, 401);
  c.set("user", user);
  await next();
});

mpPartnersApp.get("/", async (c) => {
  const db = c.env.DB_USER;
  const user = c.get("user");
  const rawNumber = c.req.query("number");
  if (rawNumber !== undefined) {
    const number = parseStudentNumber(rawNumber);
    if (number === null) return c.json({ message: "请输入对方的完整学号。" }, 400);
    if (!await checkRateLimit(db, `study-partner-lookup:${user.id}`, 60, 3600)) {
      return c.json({ message: "查询频率过高，请稍后再试。" }, 429);
    }
    const candidate = await findStudyPartner(db, user.id, number);
    if (!candidate) return c.json({ message: "未找到可查找的学伴，请核对学号。" }, 404);
    return c.json({ accountId: user.id, candidate: {
      ...identity(candidate), status: candidate.status, outgoing: Boolean(candidate.outgoing),
      paired: Boolean(candidate.paired), followed: Boolean(candidate.is_followed),
      followCost: candidate.follow_cost_due ? STUDY_PARTNER_FOLLOW_COST : 0,
      hasDetails: Boolean(candidate.has_details),
      details: candidate.details_unlocked || candidate.status === "accepted" ? details(candidate) : null,
    } });
  }

  const [number, profile, requests, progress, followed] = await Promise.all([
    db.prepare("SELECT number FROM learner_student_numbers WHERE user_id = ?").bind(user.id).first<number>("number"),
    readMemberProfileDetails(db, user.id),
    listStudyPartners(db, user.id),
    readStudyPartnerProgress(db, user.id, beijingDate()),
    listFollowedStudyPartners(db, user.id),
  ]);
  const paired = requests.find((request) => request.status === "accepted");
  const requestSummary = (request: typeof requests[number]) => ({
    ...identity(request), id: request.request_id, status: request.status, paired: Boolean(request.paired),
  });
  return c.json({
    accountId: user.id, studentNumber: number === null ? "" : formatStudentNumber(number),
    discoverable: Boolean(profile.discoverable_by_number), detailsCost: STUDY_PARTNER_DETAILS_COST,
    partner: paired ? { ...requestSummary(paired), details: details(paired) } : null,
    progress: paired && progress?.request_id === paired.request_id ? {
      attempts: progress.attempts, correct: progress.correct, reads: progress.completed_reads, likedToday: Boolean(progress.liked_today),
    } : null,
    incoming: requests.filter((request) => request.status === "pending" && !request.outgoing).map(requestSummary),
    sent: requests.filter((request) => request.status !== "accepted" && request.outgoing).map(requestSummary),
    followed: followed.map((member) => ({ ...identity(member), discoverable: Boolean(member.discoverable) })),
  });
});

mpPartnersApp.post("/", async (c) => {
  const db = c.env.DB_USER;
  const user = c.get("user");
  const submission = submissionSchema.safeParse(await c.req.json().catch(() => null));
  if (!submission.success) return c.json({ message: "操作无效，请刷新后重试。" }, 400);
  const input = submission.data;
  if (input.accountId !== user.id) return c.json({ message: "登录账号已变更，请重新打开学伴页。" }, 409);

  if (input.action === "visibility") {
    await db.prepare(
      `INSERT INTO member_profile_details (user_id, discoverable_by_number) VALUES (?, ?)
       ON CONFLICT(user_id) DO UPDATE SET discoverable_by_number = excluded.discoverable_by_number`,
    ).bind(user.id, Number(input.discoverable)).run();
    return c.json({ ok: true });
  }

  const today = beijingDate();
  let saved: boolean;
  if ("number" in input) {
    const number = parseStudentNumber(input.number);
    if (number === null) return c.json({ message: "请输入对方的完整学号。" }, 400);
    if (input.action === "unfollow") {
      await unfollowStudyPartner(db, user.id, number);
      return c.json({ ok: true });
    }
    if (input.action === "request") {
      if (!await checkRateLimit(db, `study-partner-request:${user.id}`, 20, 86400)) {
        return c.json({ message: "今天的申请次数已用完，请明天再试。" }, 429);
      }
      saved = await requestStudyPartner(db, user.id, number);
    } else {
      if (!await checkRateLimit(db, `study-partner-lookup:${user.id}`, 60, 3600)) {
        return c.json({ message: "操作频率过高，请稍后再试。" }, 429);
      }
      if (input.action === "follow") {
        const follow = await followStudyPartner(db, user.id, number);
        if (follow.ok) return c.json(follow);
        return c.json({ message: follow.reason === "insufficient_points"
          ? `学分不足，首次关注需要 ${STUDY_PARTNER_FOLLOW_COST} 学分。` : "当前无法关注，请刷新后重试。" }, 409);
      }
      saved = await unlockStudyPartnerDetails(db, user.id, number, today);
    }
  } else {
    switch (input.action) {
      case "accept":
      case "decline":
        saved = await respondToStudyPartner(db, user.id, input.requestId, input.action === "accept" ? "accepted" : "declined");
        break;
      case "like":
        saved = await likeStudyPartner(db, user.id, input.requestId, today);
        break;
      case "end":
        saved = await endStudyPartnership(db, user.id, input.requestId);
        break;
    }
  }
  if (!saved) return c.json({ message: input.action === "details"
    ? "无法查看详情，请核对学分余额和对方的可见范围。" : "当前无法完成操作，请刷新后重试。" }, 409);
  return c.json({ ok: true });
});
