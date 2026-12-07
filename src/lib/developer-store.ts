import { randomHex, sha256Hex } from "@/lib/auth";
import { DEVELOPER_LIMITS, type DeveloperConsoleState, type DeveloperKey } from "@/lib/developer-api";

const BEIJING_DAY = "((unixepoch() + 28800) / 86400)";
const CURRENT_MINUTE = "(unixepoch() / 60)";
const KEY_FIELDS = "id, name, token_prefix AS prefix, created_at AS createdAt";

export async function readDeveloperConsole(db: D1Database, userId: string): Promise<DeveloperConsoleState> {
  const [accounts, keys] = await db.batch([
    db.prepare(`SELECT created_at AS registeredAt,
      CASE WHEN day_bucket = ${BEIJING_DAY} THEN day_count ELSE 0 END AS dayCount
      FROM developer_accounts WHERE user_id = ?`).bind(userId),
    db.prepare(`SELECT ${KEY_FIELDS} FROM developer_api_keys WHERE user_id = ? ORDER BY created_at DESC, id`)
      .bind(userId),
  ]);
  const account = accounts.results[0] as Pick<DeveloperConsoleState, "registeredAt" | "dayCount"> | undefined;
  return { registeredAt: account?.registeredAt ?? null, dayCount: account?.dayCount ?? 0, keys: keys.results as DeveloperKey[] };
}

export async function createDeveloperKey(db: D1Database, userId: string, name: string) {
  const token = `rkgx_live_${randomHex(32)}`;
  const key = await db.prepare(
    `INSERT INTO developer_api_keys (id, user_id, name, token_hash, token_prefix)
     SELECT ?, user_id, ?, ?, ? FROM developer_accounts WHERE user_id = ?
     AND (SELECT count(*) FROM developer_api_keys WHERE user_id = ?) < ?
     ON CONFLICT (user_id, name) DO NOTHING
     RETURNING ${KEY_FIELDS}`,
  ).bind(crypto.randomUUID(), name, await sha256Hex(token), token.slice(0, 18), userId, userId, DEVELOPER_LIMITS.keys)
    .first<DeveloperKey>();
  return key ? { key, token } : null;
}

type ApiAdmission = { status: "allowed" | "invalid" | "suspended" }
  | { status: "limited"; retryAfter: number };

export async function admitDeveloperRequest(db: D1Database, authorization: string | undefined): Promise<ApiAdmission> {
  const token = authorization?.match(/^Bearer (rkgx_live_[0-9a-f]{64})$/i)?.[1];
  if (!token) return { status: "invalid" };
  const tokenHash = await sha256Hex(token);
  const keyOwner = "(SELECT user_id FROM developer_api_keys WHERE token_hash = ?)";
  const suspension = `EXISTS (
    SELECT 1 FROM user_suspensions s WHERE s.user_id = developer_accounts.user_id AND s.suspended_until > unixepoch()
  )`;

  // Check the key, suspension and both quotas in the same write so concurrent keys share one limit.
  const admitted = await db.prepare(
    `UPDATE developer_accounts SET
       minute_count = CASE WHEN minute_bucket = ${CURRENT_MINUTE} THEN minute_count + 1 ELSE 1 END,
       minute_bucket = ${CURRENT_MINUTE},
       day_count = CASE WHEN day_bucket = ${BEIJING_DAY} THEN day_count + 1 ELSE 1 END,
       day_bucket = ${BEIJING_DAY}
     WHERE user_id = ${keyOwner} AND NOT ${suspension}
       AND (minute_bucket <> ${CURRENT_MINUTE} OR minute_count < ?)
       AND (day_bucket <> ${BEIJING_DAY} OR day_count < ?)
     RETURNING 1`,
  ).bind(tokenHash, DEVELOPER_LIMITS.minute, DEVELOPER_LIMITS.day).first();
  if (admitted) return { status: "allowed" };

  const denied = await db.prepare(
    `SELECT ${suspension} AS suspended,
       CASE WHEN day_bucket = ${BEIJING_DAY} AND day_count >= ?
         THEN 86400 - ((unixepoch() + 28800) % 86400)
         ELSE 60 - (unixepoch() % 60)
       END AS retryAfter
     FROM developer_accounts WHERE user_id = ${keyOwner}`,
  ).bind(DEVELOPER_LIMITS.day, tokenHash).first<{ suspended: number; retryAfter: number }>();
  if (!denied) return { status: "invalid" };
  if (denied.suspended) return { status: "suspended" };
  return { status: "limited", retryAfter: denied.retryAfter };
}
