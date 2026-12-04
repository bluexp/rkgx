const codeAlphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const referralCodePattern = new RegExp(`^(?=.*[2-9])(?=.*[A-Z])[${codeAlphabet}]{5}$`);

function generateReferralCode() {
  let code: string;
  do {
    const bytes = crypto.getRandomValues(new Uint8Array(5));
    code = Array.from(bytes, (byte) => codeAlphabet[byte % codeAlphabet.length]).join("");
  } while (!referralCodePattern.test(code));
  return code;
}

export interface MemberReferral {
  code: string;
  referrer_id: string | null;
  referrer_name: string | null;
  referred_at: string | null;
  referral_count: number;
  referral_gx: number;
}

export function readMemberReferral(db: D1Database, userId: string) {
  return db.prepare(
    `SELECT m.code, m.referrer_id, u.nickname AS referrer_name, m.referred_at,
            (SELECT count(*) FROM member_referrals WHERE referrer_id = m.user_id) AS referral_count,
            (SELECT round(coalesce(sum(delta), 0), 1) FROM gx_coin_ledger
             WHERE user_id = m.user_id AND event_type = 'referral') AS referral_gx
     FROM member_referrals m LEFT JOIN users u ON u.id = m.referrer_id WHERE m.user_id = ?`
  ).bind(userId).first<MemberReferral>();
}

export async function ensureMemberReferral(db: D1Database, userId: string) {
  let member = await readMemberReferral(db, userId);
  // Simultaneous first visits share one code. Retry if another member has this short code.
  for (let attempt = 0; !member && attempt < 12; attempt++) {
    await db.prepare("INSERT OR IGNORE INTO member_referrals (user_id, code) VALUES (?, ?)")
      .bind(userId, generateReferralCode()).run();
    member = await readMemberReferral(db, userId);
  }
  if (!member) throw new Error("Could not issue member referral code");
  return member;
}

function eligibleReferrer(identifier: string | number) {
  const matchingMember = typeof identifier === "number"
    ? `SELECT n.user_id FROM learner_student_numbers n
       LEFT JOIN member_profile_details p ON p.user_id = n.user_id
       WHERE n.number = ?1 AND coalesce(p.discoverable_by_number, 1) = 1`
    : "SELECT user_id FROM member_referrals WHERE code = ?1";
  return `SELECT u.id, u.nickname FROM users u WHERE u.id = (${matchingMember})
    AND NOT EXISTS (SELECT 1 FROM user_suspensions s WHERE s.user_id = u.id AND s.suspended_until > unixepoch())`;
}

export function findReferrer(db: D1Database, identifier: string | number) {
  return db.prepare(eligibleReferrer(identifier)).bind(identifier).first<{ id: string; nickname: string }>();
}

export function bindMemberReferrer(db: D1Database, userId: string, identifier: string | number, expectedReferrerId: string | null = null) {
  // Check the entire chain inside the write, including when two members confirm at the same time.
  return db.prepare(
    `WITH RECURSIVE candidate AS (${eligibleReferrer(identifier)} AND (?3 IS NULL OR u.id = ?3)), ancestors(id) AS (
       SELECT id FROM candidate
       UNION
       SELECT m.referrer_id FROM member_referrals m JOIN ancestors a ON m.user_id = a.id
       WHERE m.referrer_id IS NOT NULL
     )
     UPDATE member_referrals SET referrer_id = (SELECT id FROM candidate), referred_at = datetime('now')
     WHERE user_id = ?2 AND referred_at IS NULL AND EXISTS (SELECT 1 FROM candidate)
       AND NOT EXISTS (SELECT 1 FROM ancestors WHERE id = ?2)
     RETURNING user_id`
  ).bind(identifier, userId, expectedReferrerId).first<string>("user_id");
}

export function readReferralStudentNumber(db: D1Database, userId: string) {
  return db.prepare(
    `SELECT n.number, coalesce(p.discoverable_by_number, 1) AS discoverable
     FROM learner_student_numbers n LEFT JOIN member_profile_details p ON p.user_id = n.user_id
     WHERE n.user_id = ?`
  ).bind(userId).first<{ number: number; discoverable: number }>();
}
