UPDATE expert_versions
SET status = 'published', status_on = '2026-11-30'
WHERE major = 1 AND minor = 1 AND patch = 0 AND status = 'in_review';
