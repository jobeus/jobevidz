import { formatFileSize } from './format';

/** Where an upload stands: how far along, and how fast it has gone over the last few seconds. */
export interface UploadProgress {
  percent: number;
  loaded: number;
  total: number;
  /** Bytes per second over the last WINDOW_MS, or null until there is a second of data. */
  bytesPerSec: number | null;
  secondsLeft: number | null;
}

const WINDOW_MS = 8000;
const MIN_SPAN_MS = 1000;

/**
 * Turns progress events into a rolling speed. Feed it every (loaded, total); it keeps the samples
 * from the last 8 seconds and measures the speed across them, so a burst or a stall shows within
 * a few seconds instead of being averaged into the whole upload.
 */
export function uploadRate(): (loaded: number, total: number) => UploadProgress {
  const samples: { t: number; loaded: number }[] = [];
  return (loaded, total) => {
    const now = performance.now();
    samples.push({ t: now, loaded });
    // keep one sample at or just past the window's start, so the span stays close to WINDOW_MS
    while (samples.length > 2 && now - samples[1].t >= WINDOW_MS) samples.shift();
    const first = samples[0];
    const span = now - first.t;
    const bytesPerSec = span >= MIN_SPAN_MS ? ((loaded - first.loaded) * 1000) / span : null;
    const secondsLeft = bytesPerSec ? Math.max(0, (total - loaded) / bytesPerSec) : null;
    return {
      percent: total ? Math.round((loaded * 100) / total) : 0,
      loaded,
      total,
      bytesPerSec,
      secondsLeft,
    };
  };
}

/** "31.4 MB/s (263 Mbit/s)" */
export function formatSpeed(bytesPerSec: number): string {
  const mb = bytesPerSec / (1024 * 1024);
  const mbit = (bytesPerSec * 8) / 1e6;
  const mbs = mb < 10 ? mb.toFixed(1) : String(Math.round(mb));
  const mbits = mbit < 10 ? mbit.toFixed(1) : String(Math.round(mbit));
  return `${mbs} MB/s (${mbits} Mbit/s)`;
}

/** "about 40 s left", "about 3 min left", "about 1 h 12 min left" */
export function formatTimeLeft(seconds: number): string {
  const s = Math.round(seconds);
  if (s < 60) return `about ${Math.max(1, s)} s left`;
  const m = Math.round(s / 60);
  if (m < 60) return `about ${m} min left`;
  return `about ${Math.floor(m / 60)} h ${m % 60} min left`;
}

/** "620 MB of 1.4 GB · 31.4 MB/s (263 Mbit/s) · about 30 s left" */
export function describeUpload(p: UploadProgress): string {
  const parts = [`${formatFileSize(p.loaded)} of ${formatFileSize(p.total)}`];
  if (p.bytesPerSec !== null) parts.push(formatSpeed(p.bytesPerSec));
  if (p.secondsLeft !== null && p.loaded < p.total) parts.push(formatTimeLeft(p.secondsLeft));
  return parts.join(' · ');
}
