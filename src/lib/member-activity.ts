export interface MemberActivityStats {
  asOf: string;
  registered: number;
  active24h: number;
  active7d: number;
  focused7d: number;
  newlyRegisteredActive24h: number;
  otherActivity24h: number;
  learningDays: { none: number; one: number; two: number; threeOrMore: number };
  nextDay: { registeredDayActive: number; returned: number };
}

type ActivityTotals = Omit<MemberActivityStats, "asOf" | "learningDays" | "nextDay"> & {
  noLearningDays: number;
  oneLearningDay: number;
  twoLearningDays: number;
  threeOrMoreLearningDays: number;
  eligibleNextDay: number;
  returnedNextDay: number;
};

export async function readMemberActivityStats(db: D1Database, asOf = new Date()): Promise<MemberActivityStats> {
  const timestamp = asOf.toISOString();
  // One statement keeps the member population and every numerator on the same snapshot.
  const totals = await db.prepare(
    `WITH snapshot AS (
       SELECT julianday(?1) AS cutoff, date(?1, '+8 hours') AS today
     ), bounds AS (
       SELECT cutoff, cutoff - 1 AS since_24h, cutoff - 7 AS since_7d,
              date(today, '-7 days') AS first_access_day,
              date(today, '-31 days') AS first_cohort,
              date(today, '-1 day') AS incomplete_cohort,
              datetime(date(today, '-31 days'), '-8 hours') AS first_cohort_utc
       FROM snapshot
     ), members AS (
       SELECT id, julianday(created_at) AS registered_at, date(created_at, '+8 hours') AS registered_day
       FROM users CROSS JOIN bounds
       WHERE role = 'learner' AND julianday(created_at) <= cutoff
     ), recorded_learning AS (
       SELECT user_id, created_at AS occurred_at, 0 AS focused
       FROM article_view_logs WHERE user_id IS NOT NULL AND series IN ('study', 'notes')
       UNION ALL
       SELECT user_id, created_at, viewed_solution = 0 AND trim(selected_answer) NOT IN ('', 'VIEWED')
       FROM attempts
       UNION ALL
       SELECT user_id, created_at, 1 FROM point_ledger WHERE event_type = 'read'
       UNION ALL
       SELECT user_id, created_at, 0 FROM bookmarks
       UNION ALL
       SELECT user_id, updated_at, 1 FROM drafts
       WHERE trim(content) <> '' OR self_score IS NOT NULL OR trim(self_notes) <> ''
     ), learning AS (
       SELECT e.user_id, julianday(e.occurred_at) AS occurred_at, date(e.occurred_at, '+8 hours') AS day,
              1 AS recorded, e.focused
       FROM recorded_learning e CROSS JOIN bounds b WHERE e.occurred_at >= b.first_cohort_utc
       UNION ALL
       SELECT substr(a.actor_key, 3), julianday(a.created_at), a.biz_date, 0, 0
       FROM content_access_daily a CROSS JOIN bounds b
       WHERE a.biz_date >= b.first_access_day AND a.kind IN ('article', 'question', 'case')
         AND substr(a.actor_key, 1, 2) = 'u:'
     ), learning_by_member AS (
       SELECT m.id, m.registered_at,
              count(DISTINCT e.day) FILTER (WHERE e.occurred_at > b.since_7d) AS learning_days,
              count(*) FILTER (WHERE e.occurred_at > b.since_24h) > 0 AS active_24h,
              count(*) FILTER (WHERE e.occurred_at > b.since_7d AND e.focused = 1) > 0 AS focused_7d,
              count(*) FILTER (WHERE e.recorded = 1 AND e.day = m.registered_day) > 0 AS learned_on_registration,
              count(*) FILTER (WHERE e.recorded = 1 AND e.day = date(m.registered_day, '+1 day')) > 0 AS learned_next_day,
              m.registered_day >= b.first_cohort AND m.registered_day < b.incomplete_cohort AS complete_cohort
       FROM members m CROSS JOIN bounds b
       -- Some event writers store timestamps to the second, while registration retains milliseconds.
       LEFT JOIN learning e ON e.user_id = m.id AND e.occurred_at BETWEEN m.registered_at - 1.0 / 86400 AND b.cutoff
       GROUP BY m.id
     ), other_events AS (
       SELECT user_id, created_at AS occurred_at FROM sessions
       UNION ALL
       SELECT user_id, last_login_at FROM wechat_identities
       UNION ALL
       SELECT user_id, created_at FROM point_ledger WHERE event_type IN ('checkin', 'profile', 'errata')
       UNION ALL
       SELECT user_id, created_at FROM article_view_logs WHERE user_id IS NOT NULL AND series = 'blog'
     ), other_active AS (
       SELECT DISTINCT e.user_id FROM other_events e CROSS JOIN bounds b
       WHERE julianday(e.occurred_at) > b.since_24h AND julianday(e.occurred_at) <= b.cutoff
     )
     SELECT count(*) AS registered,
            count(*) FILTER (WHERE s.active_24h) AS active24h,
            count(*) FILTER (WHERE s.learning_days > 0) AS active7d,
            count(*) FILTER (WHERE s.focused_7d) AS focused7d,
            count(*) FILTER (WHERE s.active_24h AND s.registered_at > b.since_24h) AS newlyRegisteredActive24h,
            count(*) FILTER (WHERE s.active_24h = 0 AND o.user_id IS NOT NULL) AS otherActivity24h,
            count(*) FILTER (WHERE s.learning_days = 0) AS noLearningDays,
            count(*) FILTER (WHERE s.learning_days = 1) AS oneLearningDay,
            count(*) FILTER (WHERE s.learning_days = 2) AS twoLearningDays,
            count(*) FILTER (WHERE s.learning_days >= 3) AS threeOrMoreLearningDays,
            count(*) FILTER (WHERE s.complete_cohort AND s.learned_on_registration) AS eligibleNextDay,
            count(*) FILTER (WHERE s.complete_cohort AND s.learned_on_registration AND s.learned_next_day) AS returnedNextDay
     FROM learning_by_member s CROSS JOIN bounds b LEFT JOIN other_active o ON o.user_id = s.id`
  ).bind(timestamp).first<ActivityTotals>();
  if (!totals) throw new Error("Member activity query returned no totals");

  return {
    asOf: timestamp,
    registered: totals.registered,
    active24h: totals.active24h,
    active7d: totals.active7d,
    focused7d: totals.focused7d,
    newlyRegisteredActive24h: totals.newlyRegisteredActive24h,
    otherActivity24h: totals.otherActivity24h,
    learningDays: {
      none: totals.noLearningDays,
      one: totals.oneLearningDay,
      two: totals.twoLearningDays,
      threeOrMore: totals.threeOrMoreLearningDays,
    },
    nextDay: { registeredDayActive: totals.eligibleNextDay, returned: totals.returnedNextDay },
  };
}
