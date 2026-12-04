-- Revise the site's launch and welcome messages in place.
UPDATE site_messages
SET body = replace(body, '即可免费使用全部学习功能', '即可使用全部学习功能')
WHERE ((id = 'msg_wechat_miniapp_launch_20261129' AND recipient_user_id IS NULL)
    OR (id = 'msg_welcome_' || recipient_user_id AND category = 'personal' AND title = '欢迎加入软考高项自学站'))
  AND instr(body, '即可免费使用全部学习功能') > 0;

DROP TRIGGER IF EXISTS users_send_learner_welcome;

CREATE TRIGGER users_send_learner_welcome
AFTER INSERT ON users
WHEN NEW.role = 'learner'
BEGIN
  INSERT INTO site_messages
    (id, sender_id, recipient_user_id, category, title, body, link_url, created_at, updated_at)
  VALUES (
    'msg_welcome_' || NEW.id,
    COALESCE((SELECT id FROM users WHERE role = 'admin' ORDER BY created_at, id LIMIT 1), NEW.id),
    NEW.id,
    'personal',
    '欢迎加入软考高项自学站',
    '备考可以从第 1 章的学习笔记开始。遇到难懂的知识点，可以对照同章的教材改写版，再用章节练习检验掌握情况。

在 rkgx.cc 首页找到「微信小程序」二维码，用微信扫一扫，或在微信里打开首页后长按识别。使用同一微信账号登录网站和小程序，可以同步学习记录。',
    '/#home-miniapp-title',
    NEW.created_at,
    NEW.created_at
  )
  ON CONFLICT(id) DO NOTHING;
END;
