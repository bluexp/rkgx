import { avatarByUrl } from "@/lib/avatars";
import { beijingDate } from "@/lib/points";
import { formatStudentNumber } from "@/lib/student-number";
import { STUDY_PARTNER_FOLLOW_COST } from "@/lib/study-partners";
import { outdoorSceneCount, studyRoomCount, townCheckinMinutes, townScenes, townStudyHours } from "@/components/labs/town-scenes";

export const TOWN_PAGE_SIZE = 32;

export type TownActivity = "reading" | "answering" | "reviewing" | "case" | "essay" | "checkin" | "studying";
type Partnership = "available" | "sent" | "incoming" | "paired" | "unavailable";

interface TownResidentRow {
  id: string | null;
  number: number | null;
  nickname: string | null;
  sharing: 0 | 1;
  avatar_url: string;
  target_exam: string;
  bio: string | null;
  answers: number;
  reads: number;
  mine: 0 | 1;
  followed: 0 | 1;
  follow_cost_due: 0 | 1;
  paired: 0 | 1;
  partnership: Partnership;
  activities: string;
  latest: TownActivity;
  action: TownActivity | "walking";
  total: number;
  studying_now: number;
  self_scene: number | null;
  self_page: number | null;
}

interface TownProfile {
  number: string;
  nickname: string;
  avatar: string;
  targetExam: string;
  bio: string;
  answers: number;
  reads: number;
  followed: boolean;
  followCost: number;
  partnership: Partnership;
}

interface TownContact {
  followed: boolean;
  followCost: number;
  partnership: Partnership;
}

export interface TownResident {
  id: string;
  nickname: string | null;
  mine: boolean;
  activities: TownActivity[];
  latest: TownActivity;
  action: TownActivity | "walking";
  profile: TownProfile | null;
  contact: TownContact | null;
  paired: boolean;
}

// Activity is derived from the most recent recorded event, within a rolling 24-hour window.
// Signed-in viewers see account nicknames. Detailed profiles require town sharing.
const recentTownActivity = `
  cutoff AS (SELECT julianday(?2) AS now, datetime(?2, '-1 day') AS since),
  recent_opens AS MATERIALIZED (
    SELECT e.user_id, e.last_opened_at AS occurred, 'studying' AS kind, 0 AS answers, 0 AS reads, 0 AS detail
    FROM member_activity_access_days e CROSS JOIN cutoff c
    WHERE e.biz_date >= date(c.since, '+8 hours')
    UNION ALL
    SELECT substr(e.actor_key, 3), julianday(e.created_at),
           CASE e.kind WHEN 'article' THEN 'reading' WHEN 'question' THEN 'answering' ELSE 'case' END, 0, 0, 1
    FROM content_access_daily e CROSS JOIN cutoff c
    WHERE e.biz_date >= date(c.since, '+8 hours') AND substr(e.actor_key, 1, 2) = 'u:'
      AND e.kind IN ('article', 'question', 'case')
    UNION ALL
    SELECT a.user_id, julianday(a.created_at), 'answering',
           a.viewed_solution = 0 AND trim(a.selected_answer) NOT IN ('', 'VIEWED'), 0, 2
    FROM attempts a CROSS JOIN cutoff c WHERE a.created_at >= c.since
    UNION ALL
    SELECT a.user_id, julianday(a.created_at), 'reading', 0, 0, 2
    FROM article_view_logs a CROSS JOIN cutoff c
    WHERE a.created_at >= c.since AND a.series IN ('study', 'notes')
  ), recent_work AS MATERIALIZED (
    SELECT d.user_id, julianday(d.updated_at), d.target_type, 0, 0, 3
    FROM drafts d CROSS JOIN cutoff c WHERE d.updated_at >= c.since AND d.target_type IN ('case', 'essay')
    UNION ALL
    SELECT q.user_id, julianday(q.last_reviewed_at), 'reviewing', 0, 0, 3
    FROM review_queue q CROSS JOIN cutoff c WHERE q.last_reviewed_at >= c.since
    UNION ALL
    SELECT p.user_id, julianday(p.created_at),
           CASE p.event_type WHEN 'read' THEN 'reading' WHEN 'review_pass' THEN 'reviewing'
             WHEN 'case_draft' THEN 'case' ELSE 'checkin' END, 0, p.event_type = 'read', 3
    FROM point_ledger p CROSS JOIN cutoff c
    WHERE p.created_at >= c.since AND p.delta > 0 AND p.event_type IN ('read', 'checkin', 'review_pass', 'case_draft')
  ), events AS (SELECT * FROM recent_opens UNION ALL SELECT * FROM recent_work),
  ranked AS MATERIALIZED (
    SELECT e.*, c.now,
           row_number() OVER (PARTITION BY e.user_id ORDER BY e.occurred DESC, e.detail DESC, e.kind) AS latest,
           row_number() OVER (PARTITION BY e.user_id ORDER BY (e.kind = 'checkin'), e.occurred DESC, e.detail DESC, e.kind) AS latest_study
    FROM events e CROSS JOIN cutoff c WHERE e.occurred > c.now - 1 AND e.occurred <= c.now
  ), activity AS (
    SELECT e.user_id, sum(e.answers) AS answers, sum(e.reads) AS reads, group_concat(DISTINCT e.kind) AS activities,
           max(e.kind) FILTER (WHERE e.latest = 1) AS latest,
           coalesce(
             max(e.kind) FILTER (WHERE e.latest_study = 1 AND e.kind <> 'checkin' AND e.occurred > e.now - ${townStudyHours}.0 / 24),
             max(e.kind) FILTER (WHERE e.latest = 1 AND e.kind = 'checkin' AND e.occurred > e.now - ${townCheckinMinutes}.0 / 1440),
             'walking'
           ) AS action
    FROM ranked e JOIN users u ON u.id = e.user_id
    WHERE NOT EXISTS (SELECT 1 FROM user_suspensions s WHERE s.user_id = u.id AND s.suspended_until > unixepoch(?2))
    GROUP BY e.user_id
  )`;

export async function listTownResidents(db: D1Database, viewer: string | null, page: number, secret: string, scene?: number) {
  const now = new Date();
  const { results } = await db.prepare(`WITH ${recentTownActivity}, placement AS (
    SELECT activity.*, action NOT IN ('walking', 'checkin') AS indoors
    FROM activity
  ), ranked_placement AS (
    SELECT placement.*, row_number() OVER (
      PARTITION BY indoors ORDER BY (user_id = ?1) DESC, (action = 'walking'), user_id
    ) - 1 AS room_rank FROM placement
  ), town_roster AS (
    SELECT ranked_placement.*,
           CASE WHEN indoors THEN room_rank % ?7 + ?6 ELSE room_rank % ?6 END AS scene_index,
           room_rank / CASE WHEN indoors THEN ?7 ELSE ?6 END AS seat_index
    FROM ranked_placement
  ), resident_page AS (
    SELECT u.id, n.number, CASE WHEN ?1 IS NOT NULL THEN coalesce(nullif(trim(u.nickname), ''), '备考学伴') END AS nickname,
           u.avatar_url, u.target_exam, p.bio, a.answers, a.reads, p.user_id IS NOT NULL AS sharing,
           a.activities, a.latest, a.action, u.id = ?1 AS mine, f.followed_id IS NOT NULL AS followed,
           (follow_receipt.id IS NULL) AS follow_cost_due, resident_slot.user_id IS NOT NULL AS paired,
           CASE WHEN relation.status = 'accepted' THEN 'paired'
                WHEN relation.status = 'pending' AND relation.sender_id = ?1 THEN 'sent'
                WHEN relation.status = 'pending' THEN 'incoming'
                WHEN viewer_slot.user_id IS NOT NULL OR resident_slot.user_id IS NOT NULL THEN 'unavailable'
                WHEN relation.status = 'declined' AND relation.sender_id = ?1 THEN 'unavailable'
                ELSE 'available' END AS partnership
    FROM town_roster a JOIN users u ON u.id = a.user_id
    LEFT JOIN member_profile_details v ON v.user_id = a.user_id
    LEFT JOIN learner_student_numbers n ON n.user_id = u.id AND ?1 IS NOT NULL AND coalesce(v.discoverable_by_number, 1) = 1
    LEFT JOIN study_town_profiles p ON p.user_id = n.user_id AND p.sharing = 1
    LEFT JOIN study_partner_follows f ON f.follower_id = ?1 AND f.followed_id = n.user_id
    LEFT JOIN point_ledger follow_receipt ON follow_receipt.user_id = ?1 AND follow_receipt.event_key = 'partner_follow:' || n.number
    LEFT JOIN study_partner_slots viewer_slot ON viewer_slot.user_id = ?1
    LEFT JOIN study_partner_slots resident_slot ON resident_slot.user_id = u.id AND (n.number IS NOT NULL OR u.id = ?1)
    LEFT JOIN study_partner_requests relation ON min(relation.sender_id, relation.recipient_id) = min(?1, n.user_id)
       AND max(relation.sender_id, relation.recipient_id) = max(?1, n.user_id) AND relation.ended_at IS NULL
    WHERE ?5 IS NULL OR a.scene_index = ?5
    ORDER BY mine DESC, (a.action = 'walking'), a.user_id LIMIT ?3 OFFSET ?4
  ), population AS (
    SELECT count(*) AS total, coalesce(sum(indoors), 0) AS studying_now,
           max(scene_index) FILTER (WHERE user_id = ?1) AS self_scene,
           max(seat_index / ?3 + 1) FILTER (WHERE user_id = ?1) AS self_page
    FROM town_roster
  )
    SELECT resident_page.*, population.* FROM population LEFT JOIN resident_page ON true
    ORDER BY mine DESC, (action = 'walking'), id`
  ).bind(viewer, now.toISOString(), TOWN_PAGE_SIZE, (page - 1) * TOWN_PAGE_SIZE, scene ?? null, outdoorSceneCount, studyRoomCount).all<TownResidentRow>();
  const alias = await townAlias(secret, now);
  const residents = await Promise.all(results.flatMap((row) => row.id === null ? [] : [townResident(row.id, row)]));
  const total = results[0]?.total ?? 0;
  if (scene === undefined) return { residents, total, page };
  const studyingNow = results[0]?.studying_now ?? 0;
  const self = results[0];
  const selfLocation = self?.self_scene != null && self.self_page != null
    ? { scene: self.self_scene, page: self.self_page } : null;
  const batches = Math.max(1, Math.ceil((total - studyingNow) / (outdoorSceneCount * TOWN_PAGE_SIZE)),
    Math.ceil(studyingNow / (studyRoomCount * TOWN_PAGE_SIZE)));
  const sceneCounts = townScenes.map((item, index) => {
    const indoor = "room" in item;
    const count = indoor ? studyingNow : total - studyingNow;
    const rank = indoor ? index - outdoorSceneCount : index;
    const capacity = Math.ceil((count - rank) / (indoor ? studyRoomCount : outdoorSceneCount));
    return Math.max(0, Math.min(TOWN_PAGE_SIZE, capacity - (page - 1) * TOWN_PAGE_SIZE));
  });
  return { residents, total, page, batches, sceneCounts, selfLocation };

  async function townResident(userId: string, row: TownResidentRow): Promise<TownResident> {
    const contact = row.number === null || row.mine ? null : {
      followed: Boolean(row.followed), followCost: row.follow_cost_due ? STUDY_PARTNER_FOLLOW_COST : 0,
      partnership: row.partnership,
    };
    return {
      id: await alias(userId), nickname: row.nickname, mine: Boolean(row.mine),
      activities: row.activities.split(",") as TownActivity[], latest: row.latest, action: row.action,
      contact, paired: Boolean(row.paired),
      profile: row.number === null || !row.sharing ? null : {
        number: formatStudentNumber(row.number), nickname: row.nickname ?? "", avatar: avatarByUrl(row.avatar_url)?.url ?? "",
        targetExam: row.target_exam, bio: row.bio ?? "", answers: row.answers, reads: row.reads,
        followed: Boolean(row.followed), followCost: row.follow_cost_due ? STUDY_PARTNER_FOLLOW_COST : 0, partnership: row.partnership,
      },
    };
  }
}

async function townAlias(secret: string, now: Date) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const day = beijingDate(now);
  return async (id: string) => {
    const input = encoder.encode(JSON.stringify(["rkgx-town-resident-v1", day, id]));
    const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, input));
    return Array.from(digest.slice(0, 8), (byte) => byte.toString(16).padStart(2, "0")).join("");
  };
}

export async function resolveTownContact(
  db: D1Database, viewer: string, target: number | string, secret: string,
) {
  const now = new Date();
  const { results } = await db.prepare(`WITH ${recentTownActivity}
    SELECT n.user_id, n.number FROM activity a JOIN learner_student_numbers n ON n.user_id = a.user_id
    LEFT JOIN member_profile_details v ON v.user_id = n.user_id
    WHERE n.user_id <> ?1 AND coalesce(v.discoverable_by_number, 1) = 1 AND (?3 IS NULL OR n.number = ?3)`
  ).bind(viewer, now.toISOString(), typeof target === "number" ? target : null).all<{ user_id: string; number: number }>();
  if (typeof target === "number") return results[0]?.number ?? null;
  const alias = await townAlias(secret, now);
  const index = (await Promise.all(results.map((row) => alias(row.user_id)))).indexOf(target);
  return results[index]?.number ?? null;
}

export async function readTownSettings(db: D1Database, userId: string) {
  const row = await db.prepare(
    `SELECT p.sharing, coalesce(p.bio, '') AS bio, coalesce(v.discoverable_by_number, 1) AS discoverable
     FROM learner_student_numbers n
     LEFT JOIN study_town_profiles p ON p.user_id = n.user_id
     LEFT JOIN member_profile_details v ON v.user_id = n.user_id WHERE n.user_id = ?`
  ).bind(userId).first<{ sharing: 0 | 1 | null; bio: string; discoverable: 0 | 1 }>();
  return row ? { sharing: Boolean(row.sharing), bio: row.bio, discoverable: Boolean(row.discoverable) } : null;
}

export async function saveTownSettings(db: D1Database, userId: string, sharing: boolean, bio: string) {
  const saved = await db.prepare(
    `INSERT INTO study_town_profiles (user_id, sharing, bio)
     SELECT n.user_id, ?2, ?3 FROM learner_student_numbers n
     LEFT JOIN member_profile_details v ON v.user_id = n.user_id
     WHERE n.user_id = ?1 AND (?2 = 0 OR coalesce(v.discoverable_by_number, 1) = 1)
     ON CONFLICT(user_id) DO UPDATE SET sharing = excluded.sharing, bio = excluded.bio
     RETURNING 1 AS saved`
  ).bind(userId, Number(sharing), bio).first();
  return Boolean(saved);
}
