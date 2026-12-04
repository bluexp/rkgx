-- Foreign keys remove the member's sessions, identities, credentials, learning
-- records and orders. Clean up records keyed indirectly before those rows go.
CREATE VIEW self_service_member_accounts AS SELECT id FROM users WHERE role = 'learner';

CREATE TRIGGER delete_member_account
INSTEAD OF DELETE ON self_service_member_accounts
BEGIN
  DELETE FROM wechat_login_codes WHERE openid IN (
    SELECT openid FROM wechat_identities WHERE user_id = OLD.id AND provider IN ('mp_code', 'mp_oauth')
  );
  DELETE FROM wechat_magic_tokens WHERE openid IN (
    SELECT openid FROM wechat_identities WHERE user_id = OLD.id AND provider IN ('mp_code', 'mp_oauth')
  );
  DELETE FROM article_view_logs WHERE user_id = OLD.id OR visitor_key = 'u:' || OLD.id;
  DELETE FROM content_access_daily WHERE actor_key = 'u:' || OLD.id;
  DELETE FROM content_limit_events WHERE user_id = OLD.id;
  DELETE FROM user_suspension_releases WHERE user_id = OLD.id;
  UPDATE user_suspension_releases SET released_by = '' WHERE released_by = OLD.id;
  DELETE FROM rate_limits WHERE bucket_key IN (
    'search:' || OLD.id, 'content:article:u:' || OLD.id,
    'content:question:u:' || OLD.id, 'content:case:u:' || OLD.id
  );

  -- Keep delivered gifts counted. Release reservations for unfulfilled orders.
  UPDATE reward_items
  SET stock = CASE WHEN stock < 0 THEN stock ELSE stock + pending.quantity END,
      redeemed_count = MAX(0, redeemed_count - pending.quantity)
  FROM (SELECT reward_id, count(*) AS quantity FROM redemptions
        WHERE user_id = OLD.id AND status = 'pending' GROUP BY reward_id) AS pending
  WHERE reward_items.id = pending.reward_id;

  -- A former administrator can own announcements still visible to other members.
  UPDATE site_messages
  SET sender_id = COALESCE((SELECT id FROM users WHERE role = 'admin' AND id <> OLD.id
                            ORDER BY created_at, id LIMIT 1), recipient_user_id)
  WHERE sender_id = OLD.id AND recipient_user_id IS NOT OLD.id;

  DELETE FROM users WHERE id = OLD.id;
END;
