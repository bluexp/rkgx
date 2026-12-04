-- Apply to new referral bindings. Existing ledger entries retain their original amounts.
DROP TRIGGER IF EXISTS award_member_referral_gx;

CREATE TRIGGER award_member_referral_gx
AFTER UPDATE OF referrer_id ON member_referrals
WHEN NEW.referrer_id IS NOT NULL AND NEW.referred_at IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM gx_coin_ledger
    WHERE user_id = NEW.referrer_id AND event_key = 'referral:' || NEW.user_id
  )
BEGIN
  UPDATE users SET gx_coins_balance = round(gx_coins_balance + 0.1, 1),
                   gx_coins_lifetime = round(gx_coins_lifetime + 0.1, 1),
                   updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE id = NEW.referrer_id;

  INSERT INTO gx_coin_ledger
    (id, user_id, event_type, event_key, delta, balance_after, title, biz_date, created_at)
  SELECT 'gx_' || lower(hex(randomblob(10))), id, 'referral', 'referral:' || NEW.user_id,
         0.1, gx_coins_balance, '会员推荐奖励', date('now', '+8 hours'), updated_at
  FROM users WHERE id = NEW.referrer_id;
END;

DROP TRIGGER IF EXISTS gx_publications_charge_on_approval;

CREATE TRIGGER gx_publications_charge_on_approval
AFTER UPDATE OF status ON gx_publications
WHEN OLD.status = 'pending' AND NEW.status = 'published'
BEGIN
  UPDATE users SET gx_coins_balance = round(gx_coins_balance - NEW.gx_cost, 1), updated_at = NEW.reviewed_at
  WHERE id = NEW.user_id AND gx_coins_balance >= NEW.gx_cost;
  SELECT CASE WHEN changes() <> 1 THEN RAISE(ABORT, 'publication_gx_insufficient') END;

  INSERT INTO gx_coin_ledger
    (id, user_id, event_type, event_key, delta, balance_after, title, biz_date, created_at)
  SELECT 'gx_' || lower(hex(randomblob(10))), id, 'publication', 'publication:' || NEW.id,
         -NEW.gx_cost, gx_coins_balance,
         CASE NEW.kind WHEN 'career' THEN '发布求职' ELSE '发布交友档案' END,
         date(NEW.reviewed_at, '+8 hours'), NEW.reviewed_at
  FROM users WHERE id = NEW.user_id;
END;
