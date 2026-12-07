const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 86_400_000;
const TREND_DAYS = 14;
const PAGE_SIZE = 20;

interface RegistrationDay {
  day: number;
  registrations: number;
}

interface UsageDay {
  day: number;
  active: number;
  requests: number;
}

interface DeveloperRow {
  nickname: string;
  studentNumber: number | null;
  registeredAt: string;
  keyCount: number;
  todayRequests: number;
  recentRequests: number;
  lastCallMinute: number;
}

export async function readDeveloperAnalytics(db: D1Database, page: number, now = new Date()) {
  const today = Math.floor((now.getTime() + BEIJING_OFFSET_MS) / DAY_MS);
  const firstDay = today - (TREND_DAYS - 1);
  const firstDate = new Date(firstDay * DAY_MS - BEIJING_OFFSET_MS).toISOString();
  const [totalRows, registrationRows, usageRows, developerRows] = await db.batch([
    db.prepare("SELECT count(*) AS total FROM developer_accounts"),
    db.prepare(
      `SELECT (unixepoch(created_at) + 28800) / 86400 AS day, count(*) AS registrations
       FROM developer_accounts WHERE created_at >= ? GROUP BY day`,
    ).bind(firstDate),
    db.prepare(
      `SELECT day_bucket AS day, count(*) AS active, sum(request_count) AS requests
       FROM developer_api_daily_usage WHERE day_bucket BETWEEN ? AND ? GROUP BY day_bucket`,
    ).bind(firstDay, today),
    db.prepare(
      `SELECT u.nickname, s.number AS studentNumber, d.created_at AS registeredAt,
         (SELECT count(*) FROM developer_api_keys k WHERE k.user_id = d.user_id) AS keyCount,
         CASE WHEN d.day_bucket = ? THEN d.day_count ELSE 0 END AS todayRequests,
         coalesce((SELECT sum(request_count) FROM developer_api_daily_usage a
                   WHERE a.user_id = d.user_id AND a.day_bucket BETWEEN ? AND ?), 0) AS recentRequests,
         CASE WHEN d.day_count > 0 THEN d.minute_bucket ELSE 0 END AS lastCallMinute
       FROM developer_accounts d
       JOIN users u ON u.id = d.user_id
       LEFT JOIN learner_student_numbers s ON s.user_id = d.user_id
       ORDER BY d.created_at DESC, d.user_id DESC LIMIT ? OFFSET ?`,
    ).bind(today, firstDay, today, PAGE_SIZE, (page - 1) * PAGE_SIZE),
  ]);

  const registrations = new Map((registrationRows.results as RegistrationDay[]).map((row) => [row.day, row.registrations]));
  const usage = new Map((usageRows.results as UsageDay[]).map((row) => [row.day, row]));
  const days = Array.from({ length: TREND_DAYS }, (_, index) => {
    const day = today - index;
    return {
      date: new Date(day * DAY_MS).toISOString().slice(0, 10),
      registrations: registrations.get(day) ?? 0,
      active: usage.get(day)?.active ?? 0,
      requests: usage.get(day)?.requests ?? 0,
    };
  });
  const totals = totalRows.results[0] as { total: number } | undefined;
  const total = totals?.total ?? 0;
  return { total, days, developers: developerRows.results as DeveloperRow[], pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) };
}
