import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useCopy } from '../utils/useCopy';
import { formatDuration } from '../utils/format';
import { withTimestamp } from '../utils/timestamp';
import Icon from './Icon';

/**
 * The right-click menu over the video: copy its link, or its link at the current time.
 * A second right-click while it is open gets the browser's own menu (picture-in-picture, loop…).
 */
export default function VideoMenu({
  x,
  y,
  url,
  time,
  onClose,
}: {
  x: number;
  y: number;
  url: string;
  time: number;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  const { copied, copy } = useCopy();
  const [done, setDone] = useState<string | null>(null);

  // Keep the menu inside the window when opened near its right or bottom edge.
  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    setPos({
      left: Math.max(8, Math.min(x, window.innerWidth - box.width - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - box.height - 8)),
    });
    ref.current?.querySelector<HTMLButtonElement>('button')?.focus();
  }, [x, y]);

  useEffect(() => {
    const away = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', key);
    window.addEventListener('scroll', onClose, true);
    window.addEventListener('resize', onClose);
    window.addEventListener('blur', onClose);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('keydown', key);
      window.removeEventListener('scroll', onClose, true);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);

  // Close a moment after a copy, once "Copied" has been seen.
  const closing = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(closing.current), []);

  const item = (id: string, label: string, text: string) => (
    <button
      type="button"
      role="menuitem"
      className="video-menu-item"
      onClick={() => {
        copy(text);
        setDone(id);
        window.clearTimeout(closing.current);
        closing.current = window.setTimeout(onClose, 700);
      }}
    >
      <Icon name={done === id && copied ? 'check' : 'copy'} />
      {done === id && copied ? 'Copied' : label}
    </button>
  );

  return (
    <div
      ref={ref}
      className="video-menu"
      role="menu"
      aria-label="Video"
      style={pos}
      onContextMenu={(e) => e.preventDefault()}
    >
      {item('url', 'Copy video URL', url)}
      {item('time', `Copy video URL at current time (${formatDuration(Math.floor(time))})`, withTimestamp(url, time))}
    </div>
  );
}
