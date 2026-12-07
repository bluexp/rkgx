import type { MemberProfileDetails } from "@/lib/member-profile-details";
import { beijingDate } from "@/lib/points";

export interface StudyPartnerIdentity {
  number: number;
  nickname: string;
  avatar_url: string;
  target_exam: string;
}

export interface StudyPartnerProfile extends StudyPartnerIdentity, Pick<MemberProfileDetails, "birth_month" | "gender" | "province"> {}

type StudyPartnerStatus = "pending" | "accepted" | "declined";
type StudyPartnerDecision = Exclude<StudyPartnerStatus, "pending">;

interface StudyPartnerRequest extends StudyPartnerProfile {
  request_id: string;
  status: StudyPartnerStatus;
  outgoing: 0 | 1;
  paired: 0 | 1;
}

const publicProfileColumns = `CASE WHEN p.show_birth_month = 1 THEN p.birth_month END AS birth_month,
            CASE WHEN p.show_gender = 1 THEN p.gender END AS gender,
            CASE WHEN p.show_province = 1 THEN p.province END AS province`;
const hasPublicDetails = `((p.show_birth_month = 1 AND p.birth_month IS NOT NULL)
  OR (p.show_gender = 1 AND p.gender IS NOT NULL) OR (p.show_province = 1 AND p.province IS NOT NULL))`;
export const STUDY_PARTNER_DETAILS_COST = 5;
export const STUDY_PARTNER_FOLLOW_COST = 5;

export function findStudyPartner(db: D1Database, userId: string, number: number) {
  return db.prepare(
    `SELECT n.number, u.nickname, u.avatar_url, u.target_exam, r.status, r.sender_id = ?1 AS outgoing,
            s.user_id IS NOT NULL AS paired, ${publicProfileColumns},
            coalesce(${hasPublicDetails}, 0) AS has_details,
            paid.id IS NOT NULL AS details_unlocked, followed.followed_id IS NOT NULL AS is_followed,
            (followed.followed_id IS NULL AND follow_receipt.id IS NULL) AS follow_cost_due
     FROM learner_student_numbers n JOIN users u ON u.id = n.user_id
     LEFT JOIN member_profile_details p ON p.user_id = u.id
     LEFT JOIN study_partner_slots s ON s.user_id = u.id
     LEFT JOIN point_ledger paid ON paid.user_id = ?1 AND paid.event_key = 'partner_details:' || n.number
     LEFT JOIN point_ledger follow_receipt ON follow_receipt.user_id = ?1 AND follow_receipt.event_key = 'partner_follow:' || n.number
     LEFT JOIN study_partner_follows followed ON followed.follower_id = ?1 AND followed.followed_id = u.id
     LEFT JOIN study_partner_requests r
       ON min(r.sender_id, r.recipient_id) = min(?1, u.id)
       AND max(r.sender_id, r.recipient_id) = max(?1, u.id)
       AND r.ended_at IS NULL
     WHERE n.number = ?2 AND u.id <> ?1 AND COALESCE(p.discoverable_by_number, 1) = 1`
  ).bind(userId, number).first<StudyPartnerProfile & {
    status: StudyPartnerStatus | null; outgoing: 0 | 1 | null; paired: 0 | 1;
    has_details: 0 | 1; details_unlocked: 0 | 1; is_followed: 0 | 1; follow_cost_due: 0 | 1;
  }>();
}

export async function unlockStudyPartnerDetails(db: D1Database, userId: string, number: number, today: string) {
  const ledgerId = `pt_${crypto.randomUUID()}`;
  const eventKey = `partner_details:${number}`;
  const now = new Date().toISOString();
  const samePair = `EXISTS (SELECT 1 FROM study_partner_slots mine
    JOIN study_partner_slots theirs ON theirs.request_id = mine.request_id AND theirs.user_id = n.user_id
    WHERE mine.user_id = ?1)`;
  const record = db.prepare(
    `INSERT INTO point_ledger (id, user_id, event_type, event_key, delta, balance_after, title, biz_date, created_at)
     SELECT ?3, payer.id, 'partner_details', ?4, -?5, payer.points_balance - ?5, '查看学伴详情', ?6, ?7
     FROM learner_student_numbers n JOIN users payer ON payer.id = ?1
     JOIN member_profile_details p ON p.user_id = n.user_id
     WHERE n.number = ?2 AND n.user_id <> payer.id AND p.discoverable_by_number = 1
       AND ${hasPublicDetails} AND payer.points_balance >= ?5 AND NOT ${samePair}
     ON CONFLICT(user_id, event_key) DO NOTHING`
  ).bind(userId, number, ledgerId, eventKey, STUDY_PARTNER_DETAILS_COST, today, now);
  const debit = db.prepare(
    `UPDATE users SET points_balance = points_balance - ?, updated_at = ?
     WHERE id = ? AND EXISTS (SELECT 1 FROM point_ledger WHERE id = ?)`
  ).bind(STUDY_PARTNER_DETAILS_COST, now, userId, ledgerId);
  const access = db.prepare(
    `SELECT (EXISTS (SELECT 1 FROM point_ledger WHERE user_id = ?1 AND event_key = ?3)
       OR ${samePair}) AS can_view
     FROM learner_student_numbers n WHERE n.number = ?2 AND n.user_id <> ?1`
  ).bind(userId, number, eventKey);
  // D1 batches commit the receipt and debit together. Retries reuse the same entitlement.
  const [, , result] = await db.batch<{ can_view: number }>([record, debit, access]);
  return Boolean(result.results[0]?.can_view);
}

export async function listFollowedStudyPartners(db: D1Database, userId: string) {
  const { results } = await db.prepare(
    `SELECT n.number, u.nickname, u.avatar_url, u.target_exam, coalesce(p.discoverable_by_number, 1) AS discoverable
     FROM study_partner_follows f
     JOIN users u ON u.id = f.followed_id
     JOIN learner_student_numbers n ON n.user_id = f.followed_id
     LEFT JOIN member_profile_details p ON p.user_id = f.followed_id
     WHERE f.follower_id = ?
     ORDER BY f.followed_at DESC, n.number`
  ).bind(userId).all<StudyPartnerIdentity & { discoverable: 0 | 1 }>();
  return results;
}

export async function followStudyPartner(db: D1Database, userId: string, number: number) {
  const now = new Date();
  const ledgerId = `pt_${crypto.randomUUID()}`;
  const key = `partner_follow:${number}`;
  const cost = STUDY_PARTNER_FOLLOW_COST;
  const target = `SELECT n.user_id FROM learner_student_numbers n
    LEFT JOIN member_profile_details p ON p.user_id = n.user_id
    WHERE n.number = ?2 AND n.user_id <> ?1 AND coalesce(p.discoverable_by_number, 1) = 1`;

  const collect = db.prepare(
    `INSERT INTO point_ledger (id, user_id, event_type, event_key, delta, balance_after, title, biz_date, created_at)
     SELECT ?3, payer.id, 'partner_follow', ?4, -?5, payer.points_balance - ?5, '关注学伴', ?6, ?7
     FROM (${target}) target JOIN users payer ON payer.id = ?1
     LEFT JOIN study_partner_follows f ON f.follower_id = payer.id AND f.followed_id = target.user_id
     WHERE f.followed_id IS NULL AND payer.points_balance >= ?5
     ON CONFLICT(user_id, event_key) DO NOTHING`
  ).bind(userId, number, ledgerId, key, cost, beijingDate(now), now.toISOString());
  const debit = db.prepare(
    `UPDATE users SET points_balance = points_balance - ?, updated_at = ?
     WHERE id = ? AND EXISTS (SELECT 1 FROM point_ledger WHERE id = ?)`
  ).bind(cost, now.toISOString(), userId, ledgerId);
  const follow = db.prepare(
    `INSERT INTO study_partner_follows (follower_id, followed_id)
     SELECT ?1, target.user_id FROM (${target}) target
     WHERE EXISTS (SELECT 1 FROM point_ledger WHERE user_id = ?1 AND event_key = ?3)
     ON CONFLICT(follower_id, followed_id) DO NOTHING`
  ).bind(userId, number, key);
  const state = db.prepare(
    `SELECT u.points_balance, f.followed_id IS NOT NULL AS following
     FROM (${target}) target JOIN users u ON u.id = ?1
     LEFT JOIN study_partner_follows f ON f.follower_id = u.id AND f.followed_id = target.user_id`
  ).bind(userId, number);

  const [receipt, , , result] = await db.batch<{ points_balance: number; following: 0 | 1 }>([collect, debit, follow, state]);
  const current = result.results[0];
  if (!current) return { ok: false, reason: "unavailable" } as const;
  if (!current.following) return { ok: false, reason: "insufficient_points" } as const;
  return { ok: true, pointsCharged: receipt.meta.changes ? cost : 0, pointsBalance: current.points_balance } as const;
}

export async function unfollowStudyPartner(db: D1Database, userId: string, number: number) {
  await db.prepare(
    `DELETE FROM study_partner_follows
     WHERE follower_id = ? AND followed_id = (SELECT user_id FROM learner_student_numbers WHERE number = ?)`
  ).bind(userId, number).run();
}

export async function listStudyPartners(db: D1Database, userId: string) {
  const { results } = await db.prepare(
    `SELECT n.number, u.nickname, u.avatar_url, u.target_exam, r.status, r.sender_id = ?1 AS outgoing,
            r.request_id, s.user_id IS NOT NULL AS paired, ${publicProfileColumns}
     FROM study_partner_requests r
     JOIN users u ON u.id = CASE WHEN r.sender_id = ?1 THEN r.recipient_id ELSE r.sender_id END
     JOIN learner_student_numbers n ON n.user_id = u.id
     LEFT JOIN member_profile_details p ON p.user_id = u.id
     LEFT JOIN study_partner_slots s ON s.user_id = u.id
     WHERE (r.sender_id = ?1 OR r.recipient_id = ?1) AND r.ended_at IS NULL
     ORDER BY COALESCE(r.responded_at, r.requested_at) DESC, n.number`
  ).bind(userId).all<StudyPartnerRequest>();
  return results;
}

export async function requestStudyPartner(db: D1Database, userId: string, number: number): Promise<boolean> {
  const saved = await db.prepare(
    `INSERT INTO study_partner_requests (sender_id, recipient_id, request_id)
     SELECT sender.user_id, n.user_id, ?3 FROM learner_student_numbers n
     JOIN learner_student_numbers sender ON sender.user_id = ?1
     LEFT JOIN member_profile_details p ON p.user_id = n.user_id
     WHERE n.number = ?2 AND n.user_id <> sender.user_id
       AND COALESCE(p.discoverable_by_number, 1) = 1
       AND NOT EXISTS (SELECT 1 FROM study_partner_slots WHERE user_id IN (sender.user_id, n.user_id))
     ON CONFLICT DO UPDATE SET sender_id = excluded.sender_id, recipient_id = excluded.recipient_id,
       request_id = excluded.request_id, status = 'pending', requested_at = excluded.requested_at,
       responded_at = NULL, ended_at = NULL, ended_by = NULL
     WHERE (study_partner_requests.ended_at IS NOT NULL
           AND min(study_partner_requests.sender_id, study_partner_requests.recipient_id) = min(excluded.sender_id, excluded.recipient_id)
           AND max(study_partner_requests.sender_id, study_partner_requests.recipient_id) = max(excluded.sender_id, excluded.recipient_id))
        OR (study_partner_requests.status = 'declined'
           AND study_partner_requests.recipient_id = excluded.sender_id
           AND study_partner_requests.sender_id = excluded.recipient_id)
     RETURNING 1 AS saved`
  ).bind(userId, number, crypto.randomUUID()).first();
  return Boolean(saved);
}

export async function respondToStudyPartner(
  db: D1Database, userId: string, requestId: string, decision: StudyPartnerDecision,
): Promise<boolean> {
  const saved = await db.prepare(
    `UPDATE study_partner_requests
     SET status = ?3, responded_at = datetime('now')
     WHERE recipient_id = ?1 AND request_id = ?2 AND status = 'pending'
       AND (?3 = 'declined' OR NOT EXISTS (
         SELECT 1 FROM study_partner_slots WHERE user_id IN (study_partner_requests.sender_id, ?1)
       ))
     RETURNING 1 AS saved`
  ).bind(userId, requestId, decision).first();
  return Boolean(saved);
}

export async function endStudyPartnership(db: D1Database, userId: string, requestId: string): Promise<boolean> {
  const saved = await db.prepare(
    `UPDATE study_partner_requests SET ended_at = datetime('now'), ended_by = ?1
     WHERE request_id = ?2 AND status = 'accepted' AND ended_at IS NULL
       AND EXISTS (SELECT 1 FROM study_partner_slots WHERE user_id = ?1 AND request_id = ?2)
     RETURNING 1 AS saved`
  ).bind(userId, requestId).first();
  return Boolean(saved);
}

export function readStudyPartnerProgress(db: D1Database, userId: string, today: string) {
  return db.prepare(
    `WITH partner AS (
       SELECT r.request_id, CASE WHEN r.sender_id = ?1 THEN r.recipient_id ELSE r.sender_id END AS id
       FROM study_partner_slots mine JOIN study_partner_requests r ON r.request_id = mine.request_id
       WHERE mine.user_id = ?1 AND r.status = 'accepted' AND r.ended_at IS NULL
     ), practice AS (
       SELECT count(*) AS attempts, COALESCE(sum(is_correct), 0) AS correct
       FROM attempts WHERE user_id = (SELECT id FROM partner)
     )
     SELECT partner.request_id, practice.*,
            (SELECT count(*) FROM point_ledger WHERE user_id = partner.id AND event_type = 'read') AS completed_reads,
            (SELECT count(*) FROM study_partner_likes WHERE sender_id = ?1 AND recipient_id = partner.id) AS likes_given,
            (SELECT count(*) FROM study_partner_likes WHERE sender_id = partner.id AND recipient_id = ?1) AS likes_received,
            EXISTS (SELECT 1 FROM study_partner_likes WHERE sender_id = ?1 AND recipient_id = partner.id AND liked_on = ?2) AS liked_today
     FROM partner CROSS JOIN practice`
  ).bind(userId, today).first<{
    request_id: string; attempts: number; correct: number; completed_reads: number;
    likes_given: number; likes_received: number; liked_today: 0 | 1;
  }>();
}

export async function likeStudyPartner(db: D1Database, userId: string, requestId: string, today: string): Promise<boolean> {
  const saved = await db.prepare(
    `INSERT INTO study_partner_likes (sender_id, recipient_id, liked_on)
     SELECT ?1, CASE WHEN r.sender_id = ?1 THEN r.recipient_id ELSE r.sender_id END, ?3
     FROM study_partner_slots mine JOIN study_partner_requests r ON r.request_id = mine.request_id
     WHERE mine.user_id = ?1 AND r.request_id = ?2 AND r.status = 'accepted' AND r.ended_at IS NULL
     ON CONFLICT(sender_id, recipient_id, liked_on) DO UPDATE SET liked_on = excluded.liked_on
     RETURNING 1 AS saved`
  ).bind(userId, requestId, today).first();
  return Boolean(saved);
}
