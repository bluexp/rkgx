-- Update the existing launch announcement and keep its read history.
UPDATE site_messages
SET body = '网站用户打开小程序后，可在首页直接用微信登录。登录后即可免费使用全部学习功能，包括学习笔记、教材改写版、历年真题、案例分析、收藏和错题复习。

打开 rkgx.cc 首页，找到「微信小程序」二维码。可以用微信扫一扫，也可以在微信内打开网页后长按识别。',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id = 'msg_wechat_miniapp_launch_20261129'
  AND recipient_user_id IS NULL;

UPDATE site_messages
SET body = replace(
      body,
      '学习笔记和教材改写版各前 6 篇可直接试读，也可以试做真题。',
      '进入小程序后，在首页直接用微信登录，即可免费使用全部学习功能。'
    ),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id = 'msg_welcome_' || recipient_user_id
  AND category = 'personal'
  AND title = '欢迎加入软考高项自学站'
  AND instr(body, '学习笔记和教材改写版各前 6 篇可直接试读，也可以试做真题。') > 0;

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

微信小程序已上线。在 rkgx.cc 首页找到「微信小程序」二维码，用微信扫一扫，或在微信里打开首页后长按识别。进入小程序后，在首页直接用微信登录，即可免费使用全部学习功能。',
    '/#home-miniapp-title',
    NEW.created_at,
    NEW.created_at
  )
  ON CONFLICT(id) DO NOTHING;
END;
