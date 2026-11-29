import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import axios from 'axios';
import ShortLink from '../components/ShortLink';
import Icon from '../components/Icon';

// "Share to vidz" on Android. Installed from Chrome, vidz shows up in the share sheet (the
// manifest's share_target); public/sw.js keeps what was shared and opens /share?shared=1,
// and this page posts it to /api/share. Opened on its own, it's the setup page to send people.

const KEY_STORAGE = 'vidzApiKey';
const SHARE_CACHE = 'vidz-share';

interface Shared {
  title: string;
  text: string;
  url: string;
  file: File | null;
}

type Step =
  | { kind: 'setup' }
  | { kind: 'needKey' }
  | { kind: 'sending'; percent: number | null }
  | { kind: 'done'; shortId: string }
  | { kind: 'error'; message: string; retry?: boolean };

/** What Android shared: a video file, or a link (apps put it in url or text). */
async function readShared(): Promise<Shared | null> {
  if (!('caches' in window)) return null;
  const cache = await caches.open(SHARE_CACHE);
  const metaRes = await cache.match('/shared/meta');
  if (!metaRes) return null;
  const meta = (await metaRes.json()) as Omit<Shared, 'file'> & { file: { name: string; type: string } | null };
  let file: File | null = null;
  if (meta.file) {
    const fileRes = await cache.match('/shared/file');
    if (fileRes) file = new File([await fileRes.blob()], meta.file.name || 'Shared video', { type: meta.file.type });
  }
  return { ...meta, file };
}

async function clearShared(): Promise<void> {
  if (!('caches' in window)) return;
  await caches.delete(SHARE_CACHE);
}

function storedKey(): string {
  try {
    return localStorage.getItem(KEY_STORAGE) || '';
  } catch {
    return '';
  }
}

/** A saved API key, else the signed-in session. */
function credential(): string {
  return storedKey() || localStorage.getItem('token') || '';
}

/** The server's plain-text error, or a fallback. */
function replyError(err: unknown): { status?: number; message: string } {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data;
    const text = typeof data === 'string' ? data.trim() : (data as { error?: string } | undefined)?.error;
    return { status: err.response?.status, message: text || "Couldn't reach vidz. Check your connection and try again." };
  }
  return { message: 'Something went wrong. Try again.' };
}

function KeyForm({ onSaved, error }: { onSaved: () => void; error?: string }) {
  const [value, setValue] = useState('');
  const save = (e: FormEvent) => {
    e.preventDefault();
    try {
      localStorage.setItem(KEY_STORAGE, value.trim());
    } catch {
      /* private mode: nothing to keep it in */
    }
    setValue('');
    onSaved();
  };
  return (
    <form className="newkey-form" onSubmit={save}>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <label className="field">
        <span>Your vidz API key</span>
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="vz_…"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          pattern="\s*vz_\S+\s*"
          title="A vidz API key starts with vz_"
          required
        />
      </label>
      <button type="submit" className="btn btn-key">
        <Icon name="check" />
        Save key
      </button>
    </form>
  );
}

export default function Share() {
  const shared = useRef<Shared | null>(null);
  const [step, setStep] = useState<Step>({ kind: 'setup' });
  const [keyError, setKeyError] = useState('');
  const [hasKey, setHasKey] = useState(() => storedKey() !== '');
  const [install, setInstall] = useState<(Event & { prompt: () => Promise<void> }) | null>(null);
  const started = useRef(false);

  const send = useCallback(async () => {
    const item = shared.current;
    if (!item) return;
    const auth = credential();
    if (!auth) {
      setStep({ kind: 'needKey' });
      return;
    }
    // plain axios: the shared api client would swap in the session token for the key
    const headers = { Authorization: `Bearer ${auth}` };
    setStep({ kind: 'sending', percent: item.file ? 0 : null });
    try {
      let reply;
      if (item.file) {
        const form = new FormData();
        form.append('video', item.file);
        if (item.title) form.append('title', item.title);
        reply = await axios.post<{ shortId: string }>('/api/share?format=json', form, {
          headers,
          onUploadProgress: (e) => e.total && setStep({ kind: 'sending', percent: Math.round((e.loaded * 100) / e.total) }),
        });
      } else {
        const url = (item.url || item.text).match(/https?:\/\/\S+/)?.[0] || item.url || item.text;
        reply = await axios.post<{ shortId: string }>('/api/share?format=json', { url, title: item.title }, { headers });
      }
      const { shortId } = reply.data;
      await clearShared();
      setStep({ kind: 'done', shortId });
      navigator.clipboard?.writeText(`${window.location.origin}/v/${shortId}`).catch(() => {});
    } catch (err) {
      const { status, message } = replyError(err);
      if (status === 401 && storedKey()) {
        localStorage.removeItem(KEY_STORAGE);
        setHasKey(false);
        setKeyError(message);
        setStep({ kind: 'needKey' });
      } else if (status === 401) {
        setStep({ kind: 'needKey' });
      } else {
        setStep({ kind: 'error', message, retry: true });
      }
    }
  }, []);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (!new URLSearchParams(window.location.search).has('shared')) return;
    void readShared().then((item) => {
      if (!item || (!item.file && !item.url && !item.text)) {
        setStep({ kind: 'error', message: 'Nothing came through from the share. Try sharing again.' });
        return;
      }
      shared.current = item;
      void send();
    });
  }, [send]);

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setInstall(e as Event & { prompt: () => Promise<void> });
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    return () => window.removeEventListener('beforeinstallprompt', onPrompt);
  }, []);

  const keySaved = () => {
    setHasKey(true);
    setKeyError('');
    if (shared.current) void send();
  };

  if (step.kind === 'needKey') {
    return (
      <main className="wrap page account">
        <h1 className="page-title">Share to vidz</h1>
        <p className="account-text">Paste your vidz API key once and this share goes straight through.</p>
        <KeyForm onSaved={keySaved} error={keyError} />
      </main>
    );
  }

  if (step.kind === 'sending') {
    return (
      <main className="wrap page account">
        <h1 className="page-title">Sharing to vidz…</h1>
        <p className="account-text" role="status">
          {step.percent === null ? 'Sending the link…' : `Uploading the video: ${step.percent}%`}
        </p>
        {step.percent !== null && <progress className="share-progress" max={100} value={step.percent} />}
      </main>
    );
  }

  if (step.kind === 'done') {
    return (
      <main className="wrap page account">
        <h1 className="page-title">On vidz</h1>
        <ShortLink shortId={step.shortId} note="The link works now; the video finishes processing in a moment." />
        {'share' in navigator && (
          <button
            type="button"
            className="btn"
            onClick={() => void navigator.share({ url: `${window.location.origin}/v/${step.shortId}` }).catch(() => {})}
          >
            <Icon name="link" />
            Send the link
          </button>
        )}
      </main>
    );
  }

  if (step.kind === 'error') {
    return (
      <main className="wrap page account">
        <h1 className="page-title">Couldn’t share to vidz</h1>
        <p className="form-error" role="alert">
          {step.message}
        </p>
        {step.retry && (
          <button type="button" className="btn btn-key" onClick={() => void send()}>
            Try again
          </button>
        )}
      </main>
    );
  }

  // Setup: what to send Android friends
  return (
    <main className="wrap page account">
      <h1 className="page-title">Share to vidz on Android</h1>
      <p className="account-text">
        Add vidz to your phone and “vidz” shows up in the share sheet of YouTube, Instagram, TikTok, Chrome, your
        gallery and most other apps. Share a video or a link and you get a vidz short link back, copied for you.
      </p>
      <ol className="steps">
        <li>Open this page in Chrome on your Android phone.</li>
        <li>
          {install ? 'Tap Install below' : 'Tap ⋮, then Add to home screen, then Install'} (it adds vidz like an app,
          nothing from the Play Store).
        </li>
        <li>Paste your vidz API key below.</li>
        <li>Share something and pick vidz.</li>
      </ol>
      {install && (
        <button type="button" className="btn btn-key" onClick={() => void install.prompt().then(() => setInstall(null))}>
          <Icon name="download" />
          Install vidz
        </button>
      )}

      <section className="account-section" aria-labelledby="key-heading">
        <h2 id="key-heading" className="section-title">
          API key
        </h2>
        {hasKey ? (
          <>
            <p className="account-text">
              <Icon name="check" /> Key saved on this phone.
            </p>
            <button
              type="button"
              className="btn btn-small"
              onClick={() => {
                localStorage.removeItem(KEY_STORAGE);
                setHasKey(false);
              }}
            >
              Use a different key
            </button>
          </>
        ) : (
          <KeyForm onSaved={keySaved} />
        )}
      </section>
    </main>
  );
}
