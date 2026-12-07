INSERT INTO expert_versions (major, minor, patch, status, status_on)
VALUES (1, 1, 3, 'published', '2026-12-04')
ON CONFLICT (major, minor, patch) DO UPDATE SET
  status = 'published',
  status_on = CASE WHEN expert_versions.status = 'published' THEN expert_versions.status_on ELSE excluded.status_on END;

INSERT INTO expert_version_changes (version_id, position, description)
SELECT id, 1, '支持按题目写完整论文。提供项目素材、提纲或初稿和修改意见，即可扩写成文。'
FROM expert_versions WHERE major = 1 AND minor = 1 AND patch = 3
UNION ALL
SELECT id, 2, '只提供题目或主题时，可生成原创教学范文，并明确标注示范项目为虚构。可指定字数、摘要和表格。'
FROM expert_versions WHERE major = 1 AND minor = 1 AND patch = 3
ON CONFLICT (version_id, position) DO UPDATE SET description = excluded.description;
