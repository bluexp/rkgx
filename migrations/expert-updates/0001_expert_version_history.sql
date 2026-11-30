CREATE TABLE expert_versions (
  id INTEGER PRIMARY KEY,
  major INTEGER NOT NULL CHECK (major >= 0),
  minor INTEGER NOT NULL CHECK (minor >= 0),
  patch INTEGER NOT NULL CHECK (patch >= 0),
  status TEXT NOT NULL CHECK (status IN ('published', 'in_review', 'internal', 'rejected')),
  status_on TEXT NOT NULL,
  UNIQUE (major, minor, patch)
);

CREATE TABLE expert_version_changes (
  version_id INTEGER NOT NULL REFERENCES expert_versions (id),
  position INTEGER NOT NULL CHECK (position > 0),
  description TEXT NOT NULL,
  PRIMARY KEY (version_id, position)
);

INSERT INTO expert_versions (id, major, minor, patch, status, status_on) VALUES
  (1, 1, 0, 0, 'rejected', '2026-11-28'),
  (2, 1, 0, 1, 'published', '2026-11-30'),
  (3, 1, 0, 2, 'internal', '2026-11-30'),
  (4, 1, 1, 0, 'in_review', '2026-11-30');

INSERT INTO expert_version_changes (version_id, position, description) VALUES
  (1, 1, '建立初稿批改，按题干分项引用原文，核对切题、要求覆盖、本人职责、决策依据和结果证据。'),
  (1, 2, '加入两稿对照与交卷后复测，帮助检查同类薄弱点是否再次出现。'),
  (2, 1, '更名为「高项论文专家」，调整发布类目为「工具 > 办公」，在 WorkBuddy 公开提供初稿批改、改稿对照与复测。'),
  (3, 1, '在专家使用说明中补充联合开发署名。'),
  (4, 1, '接入只读论文资料库。按题名、考期或批次查找题面、分项要求、写作解析、第四版教材小节和页码，以及培训点评。'),
  (4, 2, '新增拆题、提纲和段落练写。结合题面与考生的真实项目经历，梳理每段要回答的问题和可用证据。'),
  (4, 3, '批改可结合资料库核对作答，继续支持正文引证、两稿对照、交卷后复测与 essay-r1 反馈格式。');
