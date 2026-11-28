export function parseUtcMillis(iso?: string | null): number | null {
  if (!iso) return null;
  const s = iso.trim();
  if (!s) return null;
  const hasTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(s);
  const normalized = hasTz ? s : s.replace(" ", "T") + "Z";
  const ms = Date.parse(normalized);
  return Number.isNaN(ms) ? null : ms;
}

export function formatBeijingTime(iso?: string | null, fallback = "—"): string {
  if (!iso) return fallback;
  const ms = parseUtcMillis(iso);
  if (ms === null) return iso.replace("T", " ").slice(0, 16);
  const bj = new Date(ms + 8 * 3600 * 1000);
  const yyyy = bj.getUTCFullYear();
  const mm = String(bj.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(bj.getUTCDate()).padStart(2, "0");
  const hh = String(bj.getUTCHours()).padStart(2, "0");
  const mi = String(bj.getUTCMinutes()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}`;
}

export function isWithinUtcHours(iso: string | undefined | null, hours: number): boolean {
  const ms = parseUtcMillis(iso);
  if (ms === null) return false;
  return Date.now() - ms <= hours * 3600 * 1000;
}
