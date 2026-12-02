import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import ShortLink from '../components/ShortLink';
import Icon from '../components/Icon';
import { useAuth } from '../utils/useAuth';
import { describeUpload, uploadRate, type UploadProgress } from '../utils/uploadRate';

// "Share to vidz" on Android. Installed from Chrome, vidz shows up in the share sheet (the
// manifest's share_target); public/sw.js keeps what was shared and opens /share?shared=1,
// and this page posts it to /api/share with an API key kept on the phone. Signed in, the page
// makes that key itself; otherwise one can be pasted. Opened on its own, it's the setup page.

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
  | { kind: 'sending'; progress: UploadProgress | null }
  | { kind: 'done'; shortId: string }
  | { kind: 'error'; message: string; retry?: boolean };

/** What Android shared: a video file, or a link (apps put it in url or text). */
async function readShared(): Promise<Shared | null> {
  if (!('caches' in window)) return null;
  const cache = await caches.open(SHARE_CACHE);
  const metaRes = await cache.match('/shared/meta');
  if (!metaRes) return null;
  const meta = (await metaRes.json()) as Omit<Shared, 'file'> & {
    file: { name: string; type: string } | null;
  };
  let file: File | null = null;
  if (meta.file) {
    const fileRes = await cache.match('/shared/file');
    if (fileRes) file = new File([await fileRes.blob()], meta.file.name || 'Shared video', { type: meta.file.type });
  }
  return { ...meta, file };
}

async function clearShared(): Promise<void> {
  if ('caches' in window) await caches.delete(SHARE_CACHE);
}

function storedKey(): string {
  try {
    return localStorage.getItem(KEY_STORAGE) || '';
  } catch {
    return '';
  }
}

function saveKey(key: string): void {
  try {
    if (key) localStorage.setItem(KEY_STORAGE, key);
    else localStorage.removeItem(KEY_STORAGE);
  } catch {
    /* private mode: nothing to keep it in */
  }
}

/** Makes a key for this phone with the signed-in session and keeps it. '' when not signed in. */
async function makeKey(): Promise<string> {
  const session = localStorage.getItem('token');
  if (!session) return '';
  const day = new Date().toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const { data } = await axios.post<{ key: string }>(
    '/api/auth/keys',
    { name: `Android share (${day})` },
    { headers: { Authorization: `Bearer ${session}` } },
  );
  saveKey(data.key);
  return data.key;
}

/** Whether the server takes this key: 'ok', 'bad' (401/403), or 'offline'. */
async function checkKey(key: string): Promise<'ok' | 'bad' | 'offline'> {
  try {
    await axios.get('/api/share/check', {
      headers: { Authorization: `Bearer ${key}` },
    });
    return 'ok';
  } catch (err) {
    const status = axios.isAxiosError(err) ? err.response?.status : undefined;
    return status === 401 || status === 403 ? 'bad' : 'offline';
  }
}

/** The server's plain-text error, or a fallback. */
function replyError(err: unknown): { status?: number; message: string } {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data;
    const text = typeof data === 'string' ? data.trim() : (data as { error?: string } | undefined)?.error;
    return {
      status: err.response?.status,
      message: text || "Couldn't reach vidz. Check your connection and try again.",
    };
  }
  return { message: 'Something went wrong. Try again.' };
}

const BAD_KEY =
  'vidz doesn’t know that key. Signing in is easier: it makes a key for this phone. To paste one, create it on the Account page and copy it straight away (it’s only shown once; the list shows just its ends).';

function SignInButtons() {
  // back here afterwards, with ?shared=1 still on, so a waiting share goes through
  const NEXT = `?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
  return (
    <p className="share-actions">
      <Link className="btn btn-key" to={`/login${NEXT}`}>
        Sign in
      </Link>
      <Link className="btn" to={`/register${NEXT}`}>
        Create an account
      </Link>
    </p>
  );
}

/** Paste a key; it's checked with the server before it's kept. */
function KeyForm({ onSaved, error: initialError = '' }: { onSaved: (key: string) => void; error?: string }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState(initialError);
  const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const key = value.trim();
    setBusy(true);
    setError('');
    const result = key.startsWith('vz_') && key.length > 20 ? await checkKey(key) : 'bad';
    setBusy(false);
    if (result === 'bad') {
      setError(BAD_KEY);
      return;
    }
    if (result === 'offline') {
      setError("Couldn't reach vidz to check the key. Check your connection and try again.");
      return;
    }
    saveKey(key);
    setValue('');
    onSaved(key);
  };
  return (
    <form className="newkey-form" onSubmit={save}>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <label className="field">
        <span>Or paste an API key</span>
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="vz_…"
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          required
        />
      </label>
      <button type="submit" className="btn" disabled={busy}>
        <Icon name="check" />
        {busy ? 'Checking…' : 'Save key'}
      </button>
    </form>
  );
}

export default function Share() {
  const { user, isLoading } = useAuth();
  const shared = useRef<Shared | null>(null);
  const started = useRef(false);
  const [step, setStep] = useState<Step>({ kind: 'setup' });
  const [keyError, setKeyError] = useState('');
  const [hasKey, setHasKey] = useState(() => storedKey() !== '');
  const [keyNote, setKeyNote] = useState('');
  const [install, setInstall] = useState<(Event & { prompt: () => Promise<void> }) | null>(null);

  /** A key the server takes: the saved one, else a new one made with the sign-in. '' if neither. */
  const usableKey = useCallback(async (): Promise<string> => {
    let key = storedKey();
    if (key) {
      const result = await checkKey(key);
      if (result !== 'bad') return key; // offline: let the share itself say so
      setKeyError(BAD_KEY);
      saveKey('');
      setHasKey(false);
    }
    key = await makeKey().catch(() => '');
    setHasKey(key !== '');
    return key;
  }, []);

  const send = useCallback(async () => {
    const item = shared.current;
    if (!item) return;
    setStep({ kind: 'sending', progress: null });
    setKeyError('');
    const key = await usableKey();
    if (!key) {
      setStep({ kind: 'needKey' });
      return;
    }
    // plain axios: the shared api client would put the session token in place of the key
    const headers = { Authorization: `Bearer ${key}` };
    try {
      let reply;
      if (item.file) {
        const form = new FormData();
        form.append('video', item.file);
        if (item.title) form.append('title', item.title);
        const rate = uploadRate();
        reply = await axios.post<{ shortId: string }>('/api/share?format=json', form, {
          headers,
          onUploadProgress: (e) => e.total && setStep({ kind: 'sending', progress: rate(e.loaded, e.total) }),
        });
      } else {
        const url = (item.url || item.text).match(/https?:\/\/\S+/)?.[0] || item.url || item.text;
        reply = await axios.post<{ shortId: string }>(
          '/api/share?format=json',
          { url, title: item.title },
          { headers },
        );
      }
      const { shortId } = reply.data;
      await clearShared();
      setStep({ kind: 'done', shortId });
      navigator.clipboard?.writeText(`${window.location.origin}/v/${shortId}`).catch(() => {});
    } catch (err) {
      const { status, message } = replyError(err);
      if (status === 401) {
        saveKey('');
        setHasKey(false);
        setKeyError(BAD_KEY);
        setStep({ kind: 'needKey' });
      } else {
        setStep({ kind: 'error', message, retry: true });
      }
    }
  }, [usableKey]);

  // A share coming in: send it (once the sign-in check is done, so a key can be made)
  useEffect(() => {
    if (started.current || isLoading) return;
    started.current = true;
    if (!new URLSearchParams(window.location.search).has('shared')) return;
    void readShared().then((item) => {
      if (!item || (!item.file && !item.url && !item.text)) {
        setStep({
          kind: 'error',
          message: 'Nothing came through from the share. Try sharing again.',
        });
        return;
      }
      shared.current = item;
      void send();
    });
  }, [isLoading, send]);

  // Setup page, signed in, no key yet: make one for this phone
  useEffect(() => {
    if (isLoading || !user || hasKey || new URLSearchParams(window.location.search).has('shared')) return;
    makeKey()
      .then((key) => {
        setHasKey(key !== '');
        setKeyNote('Made a key for this phone. It’s listed on your Account page, where you can revoke it.');
      })
      .catch(() => setKeyNote("Couldn't make a key just now. Reload to try again."));
  }, [isLoading, user, hasKey]);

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
        {keyError ? (
          <p className="form-error" role="alert">
            {keyError}
          </p>
        ) : (
          <p className="account-text">Sign in once on this phone and this share goes straight through.</p>
        )}
        <p className="account-text quiet">What you shared is kept; it sends as soon as you’re signed in.</p>
        <SignInButtons />
        <KeyForm onSaved={keySaved} />
      </main>
    );
  }

  if (step.kind === 'sending') {
    return (
      <main className="wrap page account">
        <h1 className="page-title">Sharing to vidz…</h1>
        <p className="account-text" role="status">
          {step.progress === null ? 'Getting ready…' : `Uploading the video: ${step.progress.percent}%`}
        </p>
        {step.progress !== null && (
          <>
            <progress className="share-progress" max={100} value={step.progress.percent} />
            <p className="account-text upload-rate">{describeUpload(step.progress)}</p>
          </>
        )}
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

  // Setup: the page to send Android friends
  return (
    <main className="wrap page account">
      <h1 className="page-title">Share to vidz on Android</h1>
      <p className="account-text">
        Add vidz to your phone and “vidz” shows up in the share sheet of YouTube, Instagram, TikTok, your gallery and
        most other apps. Share a video or a link and you get a vidz short link back, already copied.
      </p>
      <ol className="steps">
        <li>
          Open <strong>{window.location.host}/share</strong> in <strong>Chrome</strong> (Firefox and Samsung Internet
          can’t add to the share sheet).
        </li>
        <li>Sign in, or create an account, on this page. That’s all the setup: it makes this phone’s key for you.</li>
        <li>
          {install ? 'Tap Install vidz below' : 'Tap ⋮, then Add to home screen, then Install'}. It adds vidz like an
          app; nothing from the Play Store.
        </li>
        <li>Share a video or a link from any app and pick vidz.</li>
      </ol>

      <section className="account-section" aria-labelledby="key-heading">
        <h2 id="key-heading" className="section-title">
          This phone
        </h2>
        {hasKey ? (
          <>
            <p className="account-text">
              <Icon name="check" /> Ready to share
              {user ? ` as ${user.username}` : ''}.
            </p>
            {keyNote && <p className="account-text quiet">{keyNote}</p>}
            {install && (
              <button
                type="button"
                className="btn btn-key"
                onClick={() => void install.prompt().then(() => setInstall(null))}
              >
                <Icon name="download" />
                Install vidz
              </button>
            )}
            {!user && (
              <button
                type="button"
                className="btn btn-small"
                onClick={() => {
                  saveKey('');
                  setHasKey(false);
                  setKeyNote('');
                }}
              >
                Forget this phone’s key
              </button>
            )}
          </>
        ) : isLoading || (user && !keyNote) ? (
          <p className="account-text">Setting up…</p>
        ) : (
          <>
            {keyNote && <p className="form-error">{keyNote}</p>}
            <SignInButtons />
            <KeyForm onSaved={keySaved} />
          </>
        )}
      </section>
    </main>
  );
}
