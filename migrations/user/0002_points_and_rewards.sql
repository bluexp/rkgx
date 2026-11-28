-- 0002_points_and_rewards.sql
-- Adds learner points balance, append-only anti-cheat ledger, reward catalog, and redemptions.

ALTER TABLE users ADD COLUMN points_balance INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN points_lifetime INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN checkin_streak INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN last_checkin_date TEXT NOT NULL DEFAULT '';

-- Immutable points ledger: UNIQUE(user_id, event_key) prevents duplicate grants across retries
CREATE TABLE IF NOT EXISTS point_ledger (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,          -- checkin | read | attempt | review_pass | case_draft | daily_goal | errata | redeem | refund | admin
  event_key TEXT NOT NULL,           -- idempotent key e.g. checkin:2026-11-27, read:study-001
  delta INTEGER NOT NULL,            -- positive for earn, negative for redeem
  balance_after INTEGER NOT NULL,
  title TEXT NOT NULL,
  biz_date TEXT NOT NULL,            -- Beijing date YYYY-MM-DD for daily caps & analytics
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, event_key)
);

CREATE INDEX IF NOT EXISTS idx_ledger_user_date ON point_ledger(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ledger_user_type_day ON point_ledger(user_id, event_type, biz_date);

-- Curated reward catalog (digital materials, review services, physical gifts)
CREATE TABLE IF NOT EXISTS reward_items (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL CHECK (category IN ('digital', 'service', 'physical')),
  points_cost INTEGER NOT NULL CHECK (points_cost > 0),
  stock INTEGER NOT NULL DEFAULT -1, -- -1 means unlimited digital stock
  redeemed_count INTEGER NOT NULL DEFAULT 0,
  requires_shipping INTEGER NOT NULL DEFAULT 0,
  delivery_hint TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Learner redemption orders
CREATE TABLE IF NOT EXISTS redemptions (
  id TEXT PRIMARY KEY,
  voucher_code TEXT NOT NULL UNIQUE, -- e.g. RKGX-8A3F-29C1
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reward_id TEXT NOT NULL REFERENCES reward_items(id),
  reward_title TEXT NOT NULL,
  points_spent INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'fulfilled', 'cancelled')),
  contact_wechat TEXT NOT NULL DEFAULT '',
  recipient_name TEXT NOT NULL DEFAULT '',
  recipient_phone TEXT NOT NULL DEFAULT '',
  shipping_address TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  fulfillment_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_redemptions_user ON redemptions(user_id, created_at DESC);

-- Seed initial curated gifts for 软考高项 learners
INSERT OR IGNORE INTO reward_items
  (id, title, subtitle, description, category, points_cost, stock, requires_shipping, delivery_hint, sort_order)
VALUES
  ('gift-calc-cheatsheet', '《高项计算题核心公式速查卡》电子精排版', '覆盖十大计算题型 · 考前速记', '整理进度网络、三点估算、挣值分析、合同计算、投资评价、决策树与运筹图论全部高频公式、适用条件与避坑提醒（高清 PDF）。', 'digital', 100, -1, 0, '兑换后凭兑换码发送至公众号「信息系统项目管理师」自动/人工领取下载链接。', 10),
  ('gift-itto-mindmap', '《第四版十大知识领域 ITTO 思维导图合集》', '49 个过程输入/工具/输出全览', '按第四版教材 49 个项目管理过程组与十大知识领域梳理的高清思维导图，标注常考文件流向与易混工具对比。', 'digital', 200, -1, 0, '兑换后凭兑换码发送至公众号「信息系统项目管理师」领取网盘/直链。', 20),
  ('gift-essay-pack', '《高项论文高频主题范文与踩坑清单》', '范围 / 风险 / 绩效域 / 整合实战', '精选近年高频论文方向提纲模板、真实项目背景写法示范与常见扣分点自查清单，适合考前冲刺打磨个人素材。', 'digital', 350, -1, 0, '兑换后凭兑换码发送至公众号「信息系统项目管理师」领取电子包。', 30),
  ('gift-essay-review', '论文提纲 1 对 1 人工精批（1 篇）', '逐项点评切题度、子要求与证据链', '提交您拟定的论文提纲或正文初稿，按切题性、子要求覆盖、本人工作与结果证据逐项给出修改建议。', 'service', 800, 20, 0, '兑换后请留下微信号并把兑换码发至公众号，48 小时内安排对接批改。', 40),
  ('gift-notebook-kit', '软考高项定制精装错题本 + 金属书签礼盒', '包邮寄送 · 实体学习好礼', '米黄护眼内页精装笔记本 + 定制「高项上岸」金属书签，陪你稳扎稳打记录每一道错题与复算推导。', 'physical', 1200, 30, 1, '请填写收件人、手机号与详细地址，核验后 5 个工作日内快递发出。', 50),
  ('gift-study-bundle', '高项通关实体周边大礼包', '定制帆布袋 + 速查手卡 + 精品文具套装', '包含定制帆布通勤袋、纸质计算题速查手卡套装及中性笔礼盒，献给坚持长期打卡复测的硬核备考者。', 'physical', 2500, 15, 1, '请填写收件信息，核验后 5 个工作日内顺丰/快递发出。', 60);
