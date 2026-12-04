-- The binding, GX balance and ledger entry commit together.
CREATE TRIGGER IF NOT EXISTS award_member_referral_gx
AFTER UPDATE OF referrer_id ON member_referrals
WHEN NEW.referrer_id IS NOT NULL AND NEW.referred_at IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM gx_coin_ledger
    WHERE user_id = NEW.referrer_id AND event_key = 'referral:' || NEW.user_id
  )
BEGIN
  UPDATE users SET gx_coins_balance = gx_coins_balance + 1,
                   gx_coins_lifetime = gx_coins_lifetime + 1,
                   updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE id = NEW.referrer_id;

  INSERT INTO gx_coin_ledger
    (id, user_id, event_type, event_key, delta, balance_after, title, biz_date, created_at)
  SELECT 'gx_' || lower(hex(randomblob(10))), id, 'referral', 'referral:' || NEW.user_id,
         1, gx_coins_balance, '会员推荐奖励', date('now', '+8 hours'), updated_at
  FROM users WHERE id = NEW.referrer_id;
END;

-- Settle existing confirmed bindings through the same once-per-member ledger check.
UPDATE member_referrals SET referrer_id = referrer_id WHERE referrer_id IS NOT NULL;
