/**
 * Timestamp links: `?t=30`, `?t=30s`, `?t=1m30s`, `?t=1h2m3s`, `?t=1:30` and the same after `#t=`.
 * Kept in step with server/src/utils/timestamp.ts.
 */

const UNITS = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s?)?$/;
const CLOCK = /^(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/;

/** Seconds from a `t` value, or null when it is missing, malformed or zero. */
export function parseTimestamp(value: string | null | undefined): number | null {
  const v = value?.trim().toLowerCase();
  if (!v) return null;
  const m = UNITS.exec(v) ?? CLOCK.exec(v);
  if (!m) return null;
  const [h, min, s] = [m[1], m[2], m[3]].map((n) => (n ? Number(n) : 0));
  const total = h * 3600 + min * 60 + s;
  return Number.isFinite(total) && total > 0 ? total : null;
}

/** The start time a page address asks for: `?t=` first, then `#t=`. */
export function startTimeFrom(search: string, hash: string): number | null {
  return (
    parseTimestamp(new URLSearchParams(search).get('t')) ??
    parseTimestamp(new URLSearchParams(hash.replace(/^#/, '')).get('t'))
  );
}

/** 42 → "42s", 90 → "1m30s", 3723 → "1h2m3s": the `t` value links carry. */
export function toTimestampParam(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}h` : ''}${h || m ? `${m}m` : ''}${s % 60}s`;
}

/** `url` with `?t=` set for `seconds`, or without one when there is nothing to skip. */
export function withTimestamp(url: string, seconds: number): string {
  const u = new URL(url);
  if (Math.floor(seconds) > 0) u.searchParams.set('t', toTimestampParam(seconds));
  else u.searchParams.delete('t');
  return u.toString();
}
