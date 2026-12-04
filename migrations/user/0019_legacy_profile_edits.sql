-- Retire confirmed historical first edits without changing the member's balance.
-- Reply-code registrations started with a generated/placeholder nickname. OAuth
-- registrations may have imported a real nickname, so never infer their nickname edits.
WITH edited(user_id, field, label) AS (
  SELECT u.id, 'nickname', '昵称' FROM users u
  WHERE u.role = 'learner'
    AND trim(u.nickname) NOT IN ('', '公众号备考学员', '微信备考学员', '备考学员', '微信学员')
    AND u.nickname NOT GLOB 'Momo[0-9][0-9][0-9][0-9]'
    AND EXISTS (SELECT 1 FROM wechat_identities i
                WHERE i.user_id = u.id AND i.provider = 'mp_code' AND i.created_at = u.created_at)
  UNION ALL
  SELECT id, 'target_exam', '目标考期' FROM users WHERE role = 'learner' AND target_exam <> '2026年下半年'
  UNION ALL
  SELECT id, 'daily_goal', '每日目标' FROM users WHERE role = 'learner' AND daily_goal <> 15
)
INSERT INTO point_ledger (id, user_id, event_type, event_key, delta, balance_after, title, biz_date, created_at)
SELECT 'pt_' || lower(hex(randomblob(10))), u.id, 'profile', 'profile:' || e.field, 0, u.points_balance,
       e.label || '已修改（历史记录，未发放积分）', date('now', '+8 hours'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM edited e JOIN users u ON u.id = e.user_id
WHERE true
ON CONFLICT(user_id, event_key) DO NOTHING;
