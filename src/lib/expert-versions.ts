type ExpertVersionStatus = "published" | "in_review" | "internal" | "rejected";

interface ExpertVersion {
  id: number;
  version: string;
  status: ExpertVersionStatus;
  status_on: string;
  changes: string[];
}

type ExpertVersionRow = Omit<ExpertVersion, "changes"> & { description: string | null };

const expertVersionStatusLabels: Record<ExpertVersionStatus, string> = {
  published: "已发布",
  in_review: "审核中",
  internal: "内部构建",
  rejected: "退回修改",
};

async function listExpertVersions(db: D1Database): Promise<ExpertVersion[]> {
  const { results } = await db.prepare(
    `SELECT v.id, printf('v%d.%d.%d', v.major, v.minor, v.patch) AS version,
            v.status, v.status_on, c.description
     FROM expert_versions AS v
     LEFT JOIN expert_version_changes AS c ON c.version_id = v.id
     ORDER BY v.major DESC, v.minor DESC, v.patch DESC, c.position ASC`
  ).all<ExpertVersionRow>();

  const versions = new Map<number, ExpertVersion>();
  for (const { description, ...row } of results) {
    let version = versions.get(row.id);
    if (!version) {
      version = { ...row, changes: [] };
      versions.set(row.id, version);
    }
    if (description !== null) version.changes.push(description);
  }
  return [...versions.values()];
}

export async function readExpertVersionHistory(db: D1Database) {
  const records = await listExpertVersions(db).catch((error) => {
    console.error("Unable to load essay expert version history", error);
    return [];
  });
  const versions = records.map((version) => ({ ...version, statusLabel: expertVersionStatusLabels[version.status] }));
  return {
    versions,
    latestVersion: versions[0] ?? null,
    publishedVersion: versions.find((version) => version.status === "published") ?? null,
    changeCount: versions.reduce((count, version) => count + version.changes.length, 0),
  };
}
