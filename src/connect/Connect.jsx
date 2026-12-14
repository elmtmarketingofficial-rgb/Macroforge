/* /connect — "Let <assistant> see and do:". An assistant (Claude, ChatGPT, a
   program on the member's computer) sends the member here from
   /oauth/authorize with a one-time page token in the URL fragment. The page
   shows who is asking and where they will be sent back, the eight permission
   ticks (all off), what approving shares and with whom, and Approve / Cancel.

   Whose account: the sync code this browser already holds (the app's own
   IndexedDB on this origin), or — when this browser has none — either
   approving on the phone with a short code, or typing the sync code here. A
   typed code is kept in this page's memory only and sent in POST bodies to
   /api/elite; it is never put in a URL, never stored, never logged. An
   approval on the phone finishes only when the six-digit number the phone
   then shows is typed on this page, so a page someone else opened gets
   nothing from a member they talked into approving it.

   Every rule is enforced by the server (api/_connector.js). This page only
   shows them. */
import React, { useEffect, useRef, useState } from 'react';
import { AGENT_SCOPES, shareSummary } from '../lib/elite.js';
import { storage } from '../storage';

const C = {
  bg: '#0c0c0e', panel: '#141418', panel2: '#1b1b21', border: '#27272f', borderHi: '#3a3a45',
  text: '#f3f3f1', muted: '#8c8c96', faint: '#85858f', lime: '#cbff3a', limeDim: 'rgba(203,255,58,0.13)', orange: '#ff7a45', red: '#ff8a8a',
};
const mono = { fontFamily: "'JetBrains Mono', ui-monospace, monospace" };
const TOKEN_KEY = 'mf_connect_t';

async function api(action, body = {}) {
  try {
    const r = await fetch('/api/elite', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...body }) });
    let d = {};
    try { d = await r.json(); } catch { /* not JSON */ }
    if (!r.ok && !d.error) d.error = r.status === 503 ? 'MacroForge’s server isn’t available right now. Try again later.' : `Something went wrong (${r.status}).`;
    // the HTTP status wins `status`; the server's own word for where a request stands is kept as `state`
    return { ...d, state: d.status, ok: r.ok, status: r.status };
  } catch {
    return { ok: false, status: 0, error: 'Couldn’t reach MacroForge. Check your connection and try again.' };
  }
}

/** The page token: from the fragment on arrival (then removed from the address
 *  bar), or from this tab's session after a reload. */
function takeToken() {
  let t = '';
  try {
    t = new URLSearchParams(window.location.hash.slice(1)).get('t') || '';
    if (t) {
      sessionStorage.setItem(TOKEN_KEY, t);
      window.history.replaceState(null, '', window.location.pathname);
    } else {
      t = sessionStorage.getItem(TOKEN_KEY) || '';
    }
  } catch { /* storage blocked: the fragment is all there is */ }
  return /^[A-Za-z0-9_-]{43}$/.test(t) ? t : '';
}
const forgetToken = () => { try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* nothing to forget */ } };

async function browserSyncCode() {
  try {
    const got = await storage.get('mf2_sync');
    const meta = got ? JSON.parse(got.value) : null;
    return meta && typeof meta.code === 'string' ? meta.code : '';
  } catch {
    return '';
  }
}

const myZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; } };

/** Leave for the assistant's own address — only ever an http(s) URL the
 *  server built from the app's registered return address. */
function go(url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
  forgetToken();
  window.location.assign(u.toString());
  return true;
}

/* ---------- small pieces ---------- */
function Shell({ children }) {
  return (
    <div style={{ minHeight: '100vh', background: `radial-gradient(130% 50% at 50% -10%, ${C.limeDim}, transparent 55%), ${C.bg}`, color: C.text, fontFamily: "'Archivo', system-ui, sans-serif" }}>
      <main style={{ maxWidth: 480, margin: '0 auto', padding: '28px 18px 48px' }}>
        <div className="flex items-center gap-2" style={{ marginBottom: 22 }}>
          <img src="/pwa-192.png" alt="" width={28} height={28} style={{ borderRadius: 7 }} />
          <span style={{ fontWeight: 800, letterSpacing: '0.02em' }}>MacroForge</span>
        </div>
        {children}
      </main>
    </div>
  );
}
const Card = ({ children, style }) => <section className="rounded-2xl" style={{ background: C.panel, border: `1px solid ${C.border}`, padding: 18, ...style }}>{children}</section>;
const Small = ({ children, style }) => <p className="text-xs" style={{ color: C.muted, lineHeight: 1.6, ...style }}>{children}</p>;
const Err = ({ children }) => (children ? <p role="alert" className="text-sm" style={{ color: C.red, lineHeight: 1.5, marginTop: 10 }}>{children}</p> : null);
function Btn({ children, onClick, primary, disabled, ...rest }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} {...rest}
      className="rounded-xl text-sm" style={{
        flex: 1, padding: '12px 14px', fontWeight: 800, cursor: disabled ? 'default' : 'pointer',
        background: primary ? C.lime : C.panel2, color: primary ? '#0c0c0e' : C.muted,
        border: `1px solid ${primary ? C.lime : C.border}`, opacity: disabled ? 0.55 : 1,
      }}>
      {children}
    </button>
  );
}
function CodeField({ value, onChange, placeholder, onEnter, label, id }) {
  return (
    <>
      <label htmlFor={id} className="text-xs" style={{ color: C.muted, display: 'block', marginBottom: 6 }}>{label}</label>
      <input id={id} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}
        onKeyDown={(e) => { if (e.key === 'Enter' && onEnter) onEnter(); }}
        autoComplete="off" autoCapitalize="characters" spellCheck={false} inputMode="text"
        className="w-full rounded-xl text-sm outline-none uppercase"
        style={{ background: C.panel2, border: `1px solid ${C.borderHi}`, color: C.text, padding: '11px 12px', letterSpacing: '0.06em', ...mono }} />
    </>
  );
}

/** Who is asking, as far as the server can vouch for it. */
function Who({ client }) {
  if (!client) return null;
  return (
    <div style={{ marginTop: 8 }}>
      {client.brand ? (
        <Small>{client.brand} is made by {client.company}. After you approve, you go back to <b style={{ color: C.text }}>{client.host}</b>.</Small>
      ) : client.local ? (
        <Small>A program on this computer is asking{client.name ? <> — it calls itself <b style={{ color: C.text }}>“{client.name}”</b></> : null}. After you approve, you go back to it at <b style={{ color: C.text }}>{client.host}</b>.</Small>
      ) : (
        <Small>{client.name ? <>This app calls itself <b style={{ color: C.text }}>“{client.name}”</b>. </> : null}After you approve, you go to <b style={{ color: C.text }}>{client.host}</b>.</Small>
      )}
      {client.mismatch && (
        <p className="text-sm rounded-xl" role="alert" style={{ marginTop: 10, padding: '10px 12px', color: C.orange, border: '1px solid rgba(255,122,69,0.45)', lineHeight: 1.5 }}>
          Careful: this app uses a well-known name, but it would send you to {client.host}, which is not that company’s address. Only approve it if you set it up yourself.
        </p>
      )}
    </div>
  );
}

function Ticks({ scopes, onToggle }) {
  return (
    <div className="flex flex-col" style={{ gap: 10 }} role="group" aria-label="What the assistant may see and do">
      {AGENT_SCOPES.map((s) => {
        const on = scopes.includes(s.id);
        return (
          <button key={s.id} type="button" role="checkbox" aria-checked={on} onClick={() => onToggle(s.id)} data-scope={s.id}
            className="flex items-start text-left" style={{ gap: 10, background: 'transparent' }}>
            <span aria-hidden className="flex items-center justify-center rounded shrink-0" style={{ width: 18, height: 18, marginTop: 1, border: `1.5px solid ${on ? C.lime : C.borderHi}`, background: on ? C.lime : 'transparent', color: '#0c0c0e', fontSize: 12, fontWeight: 900 }}>
              {on ? '✓' : ''}
            </span>
            <span className="text-sm" style={{ color: C.muted, lineHeight: 1.45 }}>
              <span style={{ color: s.kind === 'change' ? C.orange : C.text, fontWeight: 700 }}>{s.kind === 'change' ? 'Change: ' : 'See: '}</span>
              <b style={{ color: C.text }}>{s.label}</b> — {s.detail}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** Said before Approve, and kept current as the ticks change. */
function Disclosure({ scopes, client }) {
  const s = shareSummary(scopes, client || {});
  return (
    <div className="rounded-xl" data-disclosure style={{ marginTop: 16, padding: '12px 14px', background: C.bg, border: `1px solid ${s.health ? 'rgba(255,122,69,0.55)' : C.borderHi}` }}>
      <div className="text-sm" style={{ fontWeight: 800, color: s.health ? C.orange : C.text, marginBottom: 4 }}>
        {s.health ? `Health information leaves MacroForge: it goes to ${s.to}` : 'What approving shares'}
      </div>
      <p className="text-sm" style={{ color: C.muted, lineHeight: 1.55 }}>{s.text}</p>
      <p className="text-xs" style={{ color: C.muted, marginTop: 6 }}>
        <a href="/privacy" target="_blank" rel="noopener noreferrer" style={{ color: C.text, textDecoration: 'underline' }}>MacroForge’s privacy policy</a>
      </p>
    </div>
  );
}

/* ---------- the page ---------- */
export function Connect() {
  const [t] = useState(takeToken);
  const [phase, setPhase] = useState('loading'); // loading | gone | ready | leaving
  const [req, setReq] = useState(null); // { client, expiresAt }
  const [acct, setAcct] = useState(null); // { code, source, allowed, assistants, max, message }
  const [browser, setBrowser] = useState('none'); // none | empty (a code, nothing synced) | ok | switched
  const [mode, setMode] = useState('choose'); // choose | type | phone
  const [typed, setTyped] = useState('');
  const [scopes, setScopes] = useState([]);
  const [pair, setPair] = useState(null); // { code, expiresAt }
  const [confirming, setConfirming] = useState(false); // approved on the phone: waiting for its number to be typed here
  const [number, setNumber] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const framed = (() => { try { return window.top !== window.self; } catch { return true; } })();

  useEffect(() => {
    if (framed) return;
    if (!t) { setPhase('gone'); return; }
    (async () => {
      const r = await api('connect.request', { t });
      if (r.status === 429) { setPhase('limited'); setErr(r.error); return; }
      if (!r.ok) { setPhase('gone'); setErr(r.status === 410 ? '' : r.error); return; }
      setReq(r);
      const code = await browserSyncCode();
      if (code) {
        const a = await api('connect.account', { t, code });
        if (a.ok) { setAcct({ code, source: 'browser', ...a }); setBrowser('ok'); }
        else if (a.status === 410) { setPhase('gone'); return; }
        else if (a.reason === 'unknown') setBrowser('empty');
      }
      setPhase('ready');
    })();
  }, []);

  /* approving on the phone: ask now and then whether it happened. An approval
     never sends this page on by itself: the page then asks for the number the
     phone shows (connect.confirm). Turned down on the phone: back to the
     assistant. */
  const polling = useRef(false);
  const cancelled = useRef(false); // set the moment Cancel is pressed, so a poll answering late can't still move the page on
  useEffect(() => {
    if (mode !== 'phone' || !pair || polling.current) return undefined;
    polling.current = true;
    let stop = false;
    const tick = async () => {
      if (stop || cancelled.current) return;
      const r = await api('connect.poll', { t });
      if (stop || cancelled.current) return;
      if (r.ok && r.state === 'confirm') { setConfirming(true); return; }
      if (r.ok && r.redirect) { setPhase('leaving'); if (!go(r.redirect)) setErr('The assistant’s return address isn’t valid.'); return; }
      if (r.status === 410) { setPhase('gone'); return; }
      setTimeout(tick, 2500);
    };
    setTimeout(tick, 2500);
    return () => { stop = true; polling.current = false; };
  }, [mode, pair]);
  const confirm = async () => {
    if (busy || !number.trim()) return;
    setBusy('confirm'); setErr('');
    const r = await api('connect.confirm', { t, number: number.trim() });
    if (r.ok && r.redirect) { setPhase('leaving'); if (!go(r.redirect)) { setBusy(''); setErr('The assistant’s return address isn’t valid.'); } return; }
    setBusy('');
    if (r.status === 400 && r.reason === 'confirm') { setNumber(''); setErr(r.error); return; }
    // ended: too many wrong numbers, expired, or it could not be made — nothing was connected
    setPhase('gone'); setErr(r.status === 410 && r.reason !== 'confirm-ended' ? '' : r.error);
  };

  const toggle = (id) => setScopes((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  const signIn = async () => {
    if (busy || !typed.trim()) return;
    setBusy('signin'); setErr('');
    const a = await api('connect.account', { t, code: typed.trim() });
    setBusy('');
    if (a.status === 410) { setPhase('gone'); return; }
    if (!a.ok) { setErr(a.error); return; }
    setAcct({ code: typed.trim(), source: 'typed', ...a });
    setTyped('');
  };
  const startPhone = async () => {
    if (busy) return;
    setBusy('pair'); setErr('');
    const r = await api('connect.pair', { t });
    setBusy('');
    if (r.status === 410) { setPhase('gone'); return; }
    if (!r.ok) { setErr(r.error); return; }
    setPair({ code: r.code, expiresAt: r.expiresAt });
    setMode('phone');
  };
  const approve = async () => {
    if (busy || !acct || !scopes.length) return;
    setBusy('approve'); setErr('');
    const r = await api('connect.approve', { t, code: acct.code, scopes, tz: myZone() });
    if (r.ok && r.redirect) { setPhase('leaving'); if (!go(r.redirect)) { setBusy(''); setErr('The assistant’s return address isn’t valid.'); } return; }
    setBusy('');
    if (r.status === 410) { setPhase('gone'); return; }
    setErr(r.error);
  };
  const cancel = async () => {
    if (busy) return;
    cancelled.current = true;
    setBusy('cancel'); setErr('');
    const r = await api('connect.deny', { t });
    if (r.ok && r.redirect) { setPhase('leaving'); go(r.redirect); return; }
    setBusy('');
    // already ended (expired, or answered): an approval on the phone connects nothing without this page, so nothing to undo
    if (r.status === 410) { setPhase('gone'); return; }
    cancelled.current = false; // nothing was cancelled (busy, or an error): the page carries on
    setErr(r.error);
  };

  if (framed) return <Shell><Card><p>Open this page in its own browser tab to approve a connection.</p></Card></Shell>;
  if (phase === 'loading') return <Shell><Small>Loading…</Small></Shell>;
  if (phase === 'leaving') return <Shell><Card><p style={{ fontWeight: 700 }}>Taking you back…</p><Small style={{ marginTop: 6 }}>If nothing happens, go back to your assistant: it finishes connecting there.</Small></Card></Shell>;
  if (phase === 'limited') {
    return (
      <Shell>
        <Card>
          <h1 style={{ fontSize: 20, fontWeight: 800, marginBottom: 8 }}>Too many tries from here</h1>
          <Small>{err || 'Wait a few minutes, then reload this page.'}</Small>
        </Card>
      </Shell>
    );
  }
  if (phase === 'gone') {
    return (
      <Shell>
        <Card>
          <h1 style={{ fontSize: 20, fontWeight: 800, marginBottom: 8 }}>This link has expired</h1>
          <Small>It was already used, or it’s more than 15 minutes old. Go back to your assistant and connect MacroForge again.</Small>
          <Err>{err}</Err>
        </Card>
      </Shell>
    );
  }

  const client = req && req.client;
  // the server's label: a known assistant's name only on its own address, otherwise where it sends you
  const who = client ? client.label || client.host : 'This assistant';
  const full = acct && acct.allowed && acct.assistants >= acct.max;

  return (
    <Shell>
      <Card>
        <h1 style={{ fontSize: 22, fontWeight: 800, lineHeight: 1.25 }}>Let {who} see and do:</h1>
        <Who client={client} />

        {!acct ? (
          mode === 'phone' && pair && confirming ? (
            <div style={{ marginTop: 18 }} data-confirming>
              <Small style={{ color: C.text, fontSize: 14 }}>Approved on your phone. To finish, type the six-digit number your phone now shows.</Small>
              <div style={{ marginTop: 12 }}>
                <CodeField id="confirm-number" label="Number from your phone" value={number} onChange={(v) => setNumber(v.replace(/[^\d ]/g, '').slice(0, 9))} placeholder="123456" onEnter={confirm} />
              </div>
              <Small style={{ marginTop: 8 }}>Nothing is connected until you do. If someone else asked you for a number, stop here and choose Cancel.</Small>
              <div className="flex" style={{ gap: 10, marginTop: 16 }}>
                <Btn onClick={cancel} disabled={!!busy}>Cancel</Btn>
                <Btn primary onClick={confirm} disabled={!number.trim() || !!busy} data-confirm>{busy === 'confirm' ? 'Checking…' : 'Finish connecting'}</Btn>
              </div>
            </div>
          ) : mode === 'phone' && pair ? (
            <div style={{ marginTop: 18 }} data-pairing>
              <Small style={{ color: C.text, fontSize: 14 }}>On your phone, open MacroForge and go to <b>Settings → AI assistants → Approve a connection</b>. Enter this code:</Small>
              <div style={{ ...mono, fontSize: 30, fontWeight: 700, letterSpacing: '0.12em', color: C.lime, textAlign: 'center', margin: '16px 0' }} data-pair-code>{pair.code}</div>
              <Small>You’ll choose what {who} may see and do on your phone. Once you approve, your phone shows a six-digit number: type it here to finish. The code works for 10 minutes. Enter it only in your own MacroForge; never give it to anyone.</Small>
              <div className="flex" style={{ gap: 10, marginTop: 16 }}>
                <Btn onClick={() => { setMode('choose'); setPair(null); }}>Back</Btn>
                <Btn onClick={cancel} disabled={!!busy}>Cancel</Btn>
              </div>
            </div>
          ) : mode === 'type' ? (
            <div style={{ marginTop: 18 }}>
              <CodeField id="sync-code" label="Your sync code" value={typed} onChange={setTyped} placeholder="ABCD-EFGH-JKMN-PQRS" onEnter={signIn} />
              <Small style={{ marginTop: 8 }}>It’s in MacroForge under Settings → Device sync. It’s sent only to MacroForge, used for this approval, and not saved in this browser. {who} never sees it.</Small>
              <div className="flex" style={{ gap: 10, marginTop: 14 }}>
                <Btn onClick={() => { setMode('choose'); setErr(''); }}>Back</Btn>
                <Btn primary onClick={signIn} disabled={!typed.trim() || !!busy}>{busy === 'signin' ? 'Checking…' : 'Continue'}</Btn>
              </div>
            </div>
          ) : (
            <div style={{ marginTop: 18 }}>
              <p className="text-sm" style={{ color: C.muted, lineHeight: 1.6, marginBottom: 14 }}>
                {browser === 'empty' ? 'This browser’s MacroForge has nothing synced yet, so there is nothing for an assistant to read. ' : browser === 'none' ? 'MacroForge isn’t set up in this browser. ' : ''}
                Which MacroForge should {who} connect to?
              </p>
              <div className="flex flex-col" style={{ gap: 10 }}>
                <Btn primary onClick={startPhone} disabled={!!busy} data-choose="phone">{busy === 'pair' ? '…' : 'Approve on my phone'}</Btn>
                <Btn onClick={() => { setMode('type'); setErr(''); }} data-choose="type">Sign in with your sync code</Btn>
              </div>
              <Small style={{ marginTop: 12 }}>MacroForge has no accounts or passwords: your data lives on your devices, and device sync keeps a copy under a private code. An assistant needs that synced copy to read from.</Small>
              <div className="flex" style={{ marginTop: 16 }}><Btn onClick={cancel} disabled={!!busy}>Cancel</Btn></div>
            </div>
          )
        ) : !acct.allowed ? (
          <div style={{ marginTop: 18 }}>
            <p className="text-sm" style={{ color: C.text, lineHeight: 1.6 }} data-not-on-plan>{acct.message || 'Connecting an AI assistant isn’t part of your MacroForge plan.'}</p>
            <div className="flex" style={{ marginTop: 16 }}><Btn onClick={cancel} disabled={!!busy}>Cancel</Btn></div>
          </div>
        ) : (
          <div style={{ marginTop: 18 }}>
            <Small style={{ marginBottom: 12 }}>
              {acct.source === 'browser' ? 'For the MacroForge in this browser. ' : 'For the MacroForge you signed in with. '}
              Nothing is ticked yet: tick only what you want {who} to have.
            </Small>
            <Ticks scopes={scopes} onToggle={toggle} />
            <Disclosure scopes={scopes} client={client} />
            {full && <Small style={{ marginTop: 10, color: C.orange }}>You already have {acct.max} assistants connected. Approving works only if this is one of them reconnecting; otherwise remove one in MacroForge first (Settings → AI assistants).</Small>}
            <div className="flex" style={{ gap: 10, marginTop: 16 }}>
              <Btn onClick={cancel} disabled={!!busy} data-cancel>Cancel</Btn>
              <Btn primary onClick={approve} disabled={!scopes.length || !!busy} data-approve>{busy === 'approve' ? 'Approving…' : 'Approve'}</Btn>
            </div>
            {acct.source === 'browser' && (
              <button type="button" className="text-xs" style={{ color: C.faint, marginTop: 14, background: 'transparent' }}
                onClick={() => { setAcct(null); setBrowser('switched'); setMode('choose'); setScopes([]); }}>Use a different MacroForge</button>
            )}
          </div>
        )}
        <Err>{err}</Err>
      </Card>
      <Small style={{ marginTop: 14, textAlign: 'center' }}>Cancel sends you back with nothing shared.</Small>
    </Shell>
  );
}
