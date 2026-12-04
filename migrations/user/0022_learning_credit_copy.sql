-- Update the wording of existing system-generated credit records.
UPDATE point_ledger
SET title = replace(title, '未发放积分', '未发放学分')
WHERE event_type = 'profile' AND title LIKE '%（历史记录，未发放积分）';

UPDATE point_ledger
SET title = replace(title, '兑换取消退回积分：', '兑换取消退回学分：')
WHERE event_type = 'refund' AND title LIKE '兑换取消退回积分：%';

UPDATE gx_coin_ledger
SET title = replace(title, '每日积分第', '每日学分第')
WHERE event_type = 'daily_top5' AND title LIKE '% 每日积分第 %';

UPDATE site_messages
SET title = replace(replace(title, '学习积分', '学分'), '积分', '学分'),
    body = replace(replace(body, '学习积分', '学分'), '积分', '学分')
WHERE category = 'personal' AND id GLOB 'msg_gx_*'
  AND (instr(title, '积分') > 0 OR instr(body, '积分') > 0);
