-- 0009_gx_coins.sql
-- Dual-currency governance system: Points (daily learning & ranking) + GX Coins (mall shopping currency).
-- Adds GX Coin balances, idempotent GX ledger, daily 01:00 Top-5 settlement audit log, and mall GX pricing.

ALTER TABLE users ADD COLUMN gx_coins_balance INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN gx_coins_lifetime INTEGER NOT NULL DEFAULT 0;

ALTER TABLE reward_items ADD COLUMN gx_coins_cost INTEGER NOT NULL DEFAULT 1;
ALTER TABLE reward_items ADD COLUMN pay_mode TEXT NOT NULL DEFAULT 'gx';

ALTER TABLE redemptions ADD COLUMN gx_coins_spent INTEGER NOT NULL DEFAULT 0;

-- Set sensible GX Coin prices on existing curated mall gifts (pure GX Coin shopping by default)
UPDATE reward_items SET gx_coins_cost = 1, pay_mode = 'gx' WHERE id = 'gift-calc-cheatsheet';
UPDATE reward_items SET gx_coins_cost = 2, pay_mode = 'gx' WHERE id = 'gift-itto-mindmap';
UPDATE reward_items SET gx_coins_cost = 3, pay_mode = 'gx' WHERE id = 'gift-essay-pack';
UPDATE reward_items SET gx_coins_cost = 8, pay_mode = 'gx' WHERE id = 'gift-essay-review';
UPDATE reward_items SET gx_coins_cost = 12, pay_mode = 'gx' WHERE id = 'gift-notebook-kit';
UPDATE reward_items SET gx_coins_cost = 20, pay_mode = 'gx' WHERE id = 'gift-study-bundle';

CREATE TABLE IF NOT EXISTS gx_coin_ledger (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,           -- daily_top5 | admin_grant | admin_deduct | spend | refund
  event_key TEXT NOT NULL,            -- idempotent key, e.g. daily_top5:2026-11-27
  delta INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  title TEXT NOT NULL,
  biz_date TEXT NOT NULL,             -- Beijing date YYYY-MM-DD
  rank_no INTEGER,
  daily_points INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, event_key)
);

CREATE INDEX IF NOT EXISTS idx_gx_ledger_user ON gx_coin_ledger(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_gx_ledger_date ON gx_coin_ledger(biz_date DESC, rank_no ASC);

CREATE TABLE IF NOT EXISTS gx_daily_settlements (
  biz_date TEXT PRIMARY KEY,
  winners_count INTEGER NOT NULL DEFAULT 0,
  total_coins INTEGER NOT NULL DEFAULT 0,
  trigger_source TEXT NOT NULL DEFAULT 'cron',
  settled_at TEXT NOT NULL DEFAULT (datetime('now'))
);
