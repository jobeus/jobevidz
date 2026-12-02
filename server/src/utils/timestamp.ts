/**
 * Timestamp links: `?t=30`, `?t=30s`, `?t=1m30s`, `?t=1h2m3s`, `?t=1:30`.
 * Kept in step with client/src/utils/timestamp.ts.
 */

const UNITS = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s?)?$/;
const CLOCK = /^(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/;

/** Whole seconds from a `t` value (a query value of any shape), or null when there is none. */
export function parseTimestamp(value: unknown): number | null {
  if (Array.isArray(value)) value = value[0];
  if (typeof value !== 'string') return null;
  const v = value.trim().toLowerCase();
  if (!v) return null;
  const m = UNITS.exec(v) ?? CLOCK.exec(v);
  if (!m) return null;
  const [h, min, s] = [m[1], m[2], m[3]].map((n) => (n ? Number(n) : 0));
  const total = Math.floor(h * 3600 + min * 60 + s);
  return Number.isFinite(total) && total > 0 ? total : null;
}

/** 42 → "42s", 90 → "1m30s", 3723 → "1h2m3s". */
export function toTimestampParam(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}h` : ''}${h || m ? `${m}m` : ''}${s % 60}s`;
}

/** "?t=1m30s" for a start time, "" for none. */
export function timestampQuery(seconds: number | null): string {
  return seconds ? `?t=${toTimestampParam(seconds)}` : '';
}
