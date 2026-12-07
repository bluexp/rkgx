INSERT INTO expert_versions (major, minor, patch, status, status_on)
VALUES (1, 1, 4, 'published', '2026-12-06')
ON CONFLICT (major, minor, patch) DO UPDATE SET
  status = 'published',
  status_on = CASE WHEN expert_versions.status = 'published' THEN expert_versions.status_on ELSE excluded.status_on END;

INSERT INTO expert_version_changes (version_id, position, description)
SELECT id, 1, '高项论文资料库和论文练习入口已切换到新站 xxxtxmgls.com，可直接查询历年题面、写作解析和教材页码。'
FROM expert_versions WHERE major = 1 AND minor = 1 AND patch = 4
ON CONFLICT (version_id, position) DO UPDATE SET description = excluded.description;
