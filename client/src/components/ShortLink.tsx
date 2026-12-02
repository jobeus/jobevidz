import { useState } from 'react';
import { shareUrlFor } from '../services/api';
import { useCopy } from '../utils/useCopy';
import { formatDuration } from '../utils/format';
import { toTimestampParam, withTimestamp } from '../utils/timestamp';
import Icon from './Icon';

/**
 * The video's short link, large, with a copy button: the thing people come here for.
 * Given the player's `currentTime`, it also offers "Start at 0:42", YouTube-style: the time
 * follows the player until the box is ticked, then stays put so the link doesn't drift.
 */
export default function ShortLink({
  shortId,
  note,
  currentTime,
}: {
  shortId: string;
  note?: string;
  currentTime?: number;
}) {
  const { copied, copy } = useCopy();
  const [startAt, setStartAt] = useState<number | null>(null);
  const base = shareUrlFor(shortId);
  const host = new URL(base).host;
  const shown = Math.floor(startAt ?? currentTime ?? 0);
  const url = startAt ? withTimestamp(base, startAt) : base;

  return (
    <div className="shortlink">
      <a className="shortlink-url" href={url}>
        <span className="shortlink-host">{host}/v/</span>
        <span className="shortlink-code">{shortId}</span>
        {startAt ? <span className="shortlink-host">?t={toTimestampParam(startAt)}</span> : null}
      </a>
      <button type="button" className="btn btn-key" onClick={() => copy(url)} aria-live="polite">
        <Icon name={copied ? 'check' : 'copy'} />
        {copied ? 'Copied' : 'Copy link'}
      </button>
      {currentTime !== undefined && (
        <label className="shortlink-start">
          <input
            type="checkbox"
            checked={startAt !== null}
            disabled={startAt === null && shown < 1}
            onChange={(e) => setStartAt(e.target.checked ? shown : null)}
          />
          Start at <span className="shortlink-time">{formatDuration(shown)}</span>
        </label>
      )}
      {note && <p className="shortlink-note">{note}</p>}
    </div>
  );
}
