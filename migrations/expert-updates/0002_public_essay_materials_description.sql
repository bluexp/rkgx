UPDATE expert_version_changes
SET description = '接入只读论文资料库。按题名、考期或批次查找题面、分项要求、写作解析、第四版教材小节和页码。'
WHERE version_id = (SELECT id FROM expert_versions WHERE major = 1 AND minor = 1 AND patch = 0)
  AND position = 1;
