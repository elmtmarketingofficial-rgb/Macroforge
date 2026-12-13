/* Elite and the trainer side, on screen. Loaded on demand: someone who never
   opens Elite or the trainer screen never downloads this file.

   EliteModal      Settings → Elite: redeem a code, link / unlink a trainer
   TrainerModal    Settings → I'm a personal trainer: the trainer's own screen
   TrainerCoachCard  Coach tab: what the member's trainer (or assistant) set
   CoachChat       Coach tab: the Elite coach chat
   AssistantsModal Settings → AI assistants: connect / approve / remove an AI assistant (every member)
   EliteAdminModal Settings → Elite admin (developer mode): codes, members, trainers

   Every server call goes to /api/elite. The rules live there and in
   src/lib/elite.js; this file only shows them. */
import React, { useState, useEffect, useRef } from 'react';
import {
  Crown, Users, UserPlus, Send, KeyRound, ShieldCheck, StickyNote, Flag, MessageCircle, UserMinus,
  Eye, EyeOff, Check, X, Plus, Trash2, Target, Dumbbell, ShoppingCart, ChevronLeft, ChevronRight, ChevronDown, RefreshCw, Pause, Play, Bot, Smartphone,
} from 'lucide-react';
import { T, MACROS, MK, mono } from './tokens';
import { Card, Label, Modal, PrimaryBtn, Chip, NumField, TextField, Select, MIcon } from './App.jsx';
import { SCOPES, AGENT_SCOPES, GROCERY_CATEGORIES, activeAssignments, describeAccess, agentLabel, shareSummary, calsFrom, num, redeemElite } from '../lib/elite.js';
import { todayISO, fmtDate } from '../lib/engine';
import { makeSyncCode } from '../lib/sync';

/* ---------- plumbing ---------- */
export async function eliteApi(action, body = {}) {
  try {
    const r = await fetch('/api/elite', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...body }) });
    let d = {};
    try { d = await r.json(); } catch {}
    if (!r.ok && !d.error) d.error = r.status === 503 ? 'MacroForge’s server isn’t available right now — try again later.' : `Something went wrong (${r.status}).`;
    return { ...d, ok: r.ok, status: r.status };
  } catch {
    return { ok: false, status: 0, error: 'Couldn’t reach MacroForge — check your connection.' };
  }
}
const shortDate = (iso) => { try { return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); } catch { return ''; } };
/* whose daily targets a client is on, as the trainer sees it; another trainer is never named */
const whoseTargets = (t) => (t.source === 'trainer' ? (t.byYou ? 'your targets' : 'another trainer’s targets') : 'their own targets');
const Err = ({ children }) => (children ? <div className="text-xs mt-2" style={{ color: '#ff8a8a', lineHeight: 1.5 }}>{children}</div> : null);
const Note = ({ children, style, ...rest }) => <div className="text-xs" {...rest} style={{ color: T.faint, lineHeight: 1.55, ...style }}>{children}</div>;
function CodeInput({ value, onChange, placeholder, onEnter }) {
  return (
    <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} onKeyDown={(e) => e.key === 'Enter' && onEnter && onEnter()}
      className="flex-1 rounded-lg px-3 py-2 text-sm outline-none uppercase" autoCapitalize="characters" autoComplete="off" spellCheck={false}
      style={{ background: T.panel2, border: `1px solid ${T.border}`, color: T.text, ...mono, letterSpacing: '0.06em', minWidth: 0 }} />
  );
}
function SmallBtn({ children, onClick, danger, disabled }) {
  return (
    <button onClick={onClick} disabled={disabled} className="rounded-lg px-3 py-2 text-xs shrink-0 flex items-center gap-1"
      style={{ background: danger ? 'transparent' : T.limeDim, border: `1px solid ${danger ? 'rgba(255,107,107,0.4)' : T.border}`, color: danger ? '#ff8a8a' : T.lime, fontWeight: 700, opacity: disabled ? 0.6 : 1 }}>
      {children}
    </button>
  );
}
function CopyBtn({ text, label = 'copy' }) {
  const [done, setDone] = useState(false);
  return (
    <button onClick={() => { try { navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500); } catch {} }}
      className="text-xs shrink-0" style={{ color: T.lime, fontWeight: 700 }}>{done ? 'copied' : label}</button>
  );
}

/* ================= Settings → Elite ================= */
const PENDING = 'mf2_elitePending'; // the sync code an Elite redeem is being tried against
export function EliteModal({ open, onClose, syncCode, onCreateSync, elite, onRefresh, syncGuard }) {
  const [eliteCode, setEliteCode] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [trainerCode, setTrainerCode] = useState('');
  const [found, setFound] = useState(null); // {name, code}
  const [scopes, setScopes] = useState(() => SCOPES.map((s) => s.id));
  const [memberName, setMemberName] = useState('');
  const [confirmRemove, setConfirmRemove] = useState('');
  useEffect(() => {
    if (!open) { setEliteCode(''); setErr(''); setTrainerCode(''); setFound(null); setBusy(''); setConfirmRemove(''); return; }
    if (syncCode) onRefresh();
  }, [open]);
  const active = !!elite?.active;
  const links = elite?.links || [];
  const redeem = async () => {
    if (!eliteCode.trim() || busy) return;
    setBusy('redeem'); setErr('');
    // the rules are in src/lib/elite.js redeemElite; `still` turns false if this device is cleared or leaves sync meanwhile
    const still = syncGuard ? syncGuard() : () => true;
    const out = await redeemElite({
      api: eliteApi, eliteCode, syncCode, makeCode: makeSyncCode, stillHere: still,
      pending: {
        get: () => { try { return localStorage.getItem(PENDING) || ''; } catch { return ''; } },
        set: (c) => { try { localStorage.setItem(PENDING, c); } catch {} },
      },
    });
    setBusy('');
    if (out.dropped || !still()) return; // cleared or unlinked while the answer was out: write nothing back
    if (out.error) { setErr(out.error); return; }
    if (out.created) { onCreateSync(out.code); try { localStorage.removeItem(PENDING); } catch {} }
    setEliteCode('');
    await onRefresh(out.code);
  };
  const lookup = async () => {
    if (!trainerCode.trim() || busy) return;
    setBusy('lookup'); setErr('');
    const r = await eliteApi('member.lookupTrainer', { code: syncCode, trainerCode });
    setBusy('');
    if (!r.ok) { setErr(r.error); return; }
    setFound(r.trainer);
    setScopes(SCOPES.map((s) => s.id));
  };
  const approve = async () => {
    if (!found || busy) return;
    setBusy('link'); setErr('');
    const r = await eliteApi('member.link', { code: syncCode, trainerCode: found.code, scopes, memberName });
    setBusy('');
    if (!r.ok) { setErr(r.error); return; }
    setFound(null); setTrainerCode('');
    await onRefresh();
  };
  const remove = async (linkId) => {
    if (confirmRemove !== linkId) { setConfirmRemove(linkId); setTimeout(() => setConfirmRemove(''), 3500); return; }
    setBusy('remove'); setErr('');
    const r = await eliteApi('member.unlink', { code: syncCode, linkId });
    setBusy(''); setConfirmRemove('');
    if (!r.ok) { setErr(r.error); return; }
    await onRefresh();
  };
  const toggle = (id) => setScopes((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  return (
    <Modal open={open} onClose={onClose} title="Elite" icon={<Crown size={16} style={{ color: T.lime }} />}>
      {!active ? (
        <>
          {elite?.since ? (
            <div className="rounded-xl p-3 mb-3" style={{ background: T.bg, border: `1px solid ${T.borderHi}` }}>
              <div className="text-sm" style={{ color: T.text, fontWeight: 700 }}>Elite is paused</div>
              <Note style={{ marginTop: 4 }}>Your trainer can’t see or change anything while it’s paused, and the coach chat is off. Nothing has been deleted.</Note>
            </div>
          ) : (
            <div className="text-sm mb-3" style={{ color: T.muted, lineHeight: 1.6 }}>
              Elite lets your personal trainer log your sessions, add to your shopping list and set your targets, and adds a coach you can chat with. Have an Elite code? Enter it here.
            </div>
          )}
          <div className="flex gap-2">
            <CodeInput value={eliteCode} onChange={setEliteCode} placeholder="EL-ABCD-EFGH-JKMN" onEnter={redeem} />
            <SmallBtn onClick={redeem} disabled={!!busy}>{busy === 'redeem' ? '…' : 'Use code'}</SmallBtn>
          </div>
          {!syncCode && (
            <Note style={{ marginTop: 8 }}>
              Using a code turns on <b style={{ color: T.muted }}>device sync</b>: Elite is tied to your private sync code, so what your trainer adds reaches every device you use. That keeps a copy of your data on MacroForge’s server; Settings → Device sync shows the code.
            </Note>
          )}
          <Err>{err}</Err>
        </>
      ) : (
        <>
          <div className="flex items-center gap-2 rounded-xl px-3 py-2.5 mb-4" style={{ background: T.limeDim, border: '1px solid rgba(203,255,58,0.35)' }}>
            <ShieldCheck size={16} style={{ color: T.lime }} />
            <div className="text-xs" style={{ color: T.lime, fontWeight: 700 }}>
              Elite is on{elite.since ? ` since ${shortDate(elite.since)}` : ''}{elite.until ? ` · until ${shortDate(elite.until)}` : ''}
            </div>
          </div>
          <Label style={{ marginBottom: 8 }}>Your trainer</Label>
          {links.length === 0 && <Note style={{ marginBottom: 10 }}>No trainer linked yet.</Note>}
          <div className="flex flex-col gap-2 mb-3">
            {links.map((l) => (
              <div key={l.linkId} className="rounded-xl p-3" style={{ background: T.panel2, border: `1px solid ${T.border}` }}>
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm truncate" style={{ color: T.text, fontWeight: 700 }}>{l.trainer.name}</div>
                    <div style={{ ...mono, fontSize: 11, color: T.faint }}>{l.trainer.code} · linked {shortDate(l.created)}</div>
                  </div>
                  <SmallBtn danger onClick={() => remove(l.linkId)} disabled={busy === 'remove'}>
                    <UserMinus size={12} /> {confirmRemove === l.linkId ? 'Tap again' : 'Remove'}
                  </SmallBtn>
                </div>
                <Note style={{ marginTop: 6 }}>{describeAccess([l])}</Note>
              </div>
            ))}
          </div>
          {links.length < 3 && (found ? (
            <div className="rounded-xl p-3" style={{ background: T.bg, border: `1px solid ${T.borderHi}` }}>
              <div className="text-sm mb-1" style={{ color: T.text, fontWeight: 700 }}>Link {found.name}?</div>
              <Note style={{ marginBottom: 10 }}>Choose what {found.name} can see and do. They never get your sync code, you can remove them any time, and anything they added stays yours.</Note>
              <div className="flex flex-col gap-2 mb-3">
                {SCOPES.map((s) => (
                  <button key={s.id} onClick={() => toggle(s.id)} className="flex items-start gap-2 text-left">
                    <span className="flex items-center justify-center rounded shrink-0" style={{ width: 16, height: 16, marginTop: 1, border: `1.5px solid ${scopes.includes(s.id) ? T.lime : T.borderHi}`, background: scopes.includes(s.id) ? T.lime : 'transparent' }}>
                      {scopes.includes(s.id) && <Check size={11} style={{ color: '#0c0c0e' }} strokeWidth={3} />}
                    </span>
                    <span className="text-xs" style={{ color: T.muted, lineHeight: 1.45 }}>
                      <span style={{ color: s.kind === 'change' ? T.orange : T.text, fontWeight: 700 }}>{s.kind === 'change' ? 'Change: ' : 'See: '}</span>
                      <b style={{ color: T.text }}>{s.label}</b> — {s.detail}
                    </span>
                  </button>
                ))}
              </div>
              <Label style={{ marginBottom: 4 }}>Your name, as {found.name} knows you</Label>
              <div className="mb-3"><TextField value={memberName} onChange={setMemberName} placeholder="e.g. Sam R." /></div>
              {scopes.length > 0 && <Note style={{ marginBottom: 10, color: T.muted }}>{describeAccess([{ trainer: found, scopes }])}</Note>}
              <div className="flex gap-2">
                <button onClick={() => setFound(null)} className="flex-1 rounded-xl py-2.5 text-sm" style={{ background: T.panel2, border: `1px solid ${T.border}`, color: T.muted, fontWeight: 700 }}>Cancel</button>
                <div className="flex-1"><PrimaryBtn onClick={approve} full dim={!scopes.length || !memberName.trim()}>{busy === 'link' ? 'Linking…' : 'Approve'}</PrimaryBtn></div>
              </div>
            </div>
          ) : (
            <>
              <Label style={{ marginBottom: 6 }}>Add your trainer</Label>
              <div className="flex gap-2">
                <CodeInput value={trainerCode} onChange={setTrainerCode} placeholder="TR-7K4P-9QX2" onEnter={lookup} />
                <SmallBtn onClick={lookup} disabled={!!busy}><UserPlus size={12} /> {busy === 'lookup' ? '…' : 'Find'}</SmallBtn>
              </div>
              <Note style={{ marginTop: 6 }}>Your trainer’s code is on their MacroForge trainer screen. You’ll see their name and choose what they can see before anything is shared.</Note>
            </>
          ))}
          <Err>{err}</Err>
        </>
      )}
    </Modal>
  );
}

/* ================= Settings → AI assistants =================
   Open to every member (Ethan, 12 Dec 2026), unless the server's one switch
   (ASSISTANTS_NEED_ELITE) puts it back behind Elite — member.status says
   which. An assistant reads the member's synced copy, so sync comes first.

   Leads with the hosted link (Claude and ChatGPT add it as a connector and
   the member approves on MacroForge's own page); approving a connection
   started on another device by its short code; the connected list; and the
   key route for other programs, under "Other assistants (advanced)". */
export const CONNECT_URL = 'https://macroforge.club/mcp';
const myZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; } };

function AgentTicks({ scopes, onToggle }) {
  return (
    <div className="flex flex-col gap-2 mb-3">
      {AGENT_SCOPES.map((s) => (
        <button key={s.id} onClick={() => onToggle(s.id)} className="flex items-start gap-2 text-left" data-agent-scope={s.id} role="checkbox" aria-checked={scopes.includes(s.id)}>
          <span className="flex items-center justify-center rounded shrink-0" style={{ width: 16, height: 16, marginTop: 1, border: `1.5px solid ${scopes.includes(s.id) ? T.lime : T.borderHi}`, background: scopes.includes(s.id) ? T.lime : 'transparent' }}>
            {scopes.includes(s.id) && <Check size={11} style={{ color: '#0c0c0e' }} strokeWidth={3} />}
          </span>
          <span className="text-xs" style={{ color: T.muted, lineHeight: 1.45 }}>
            <span style={{ color: s.kind === 'change' ? T.orange : T.text, fontWeight: 700 }}>{s.kind === 'change' ? 'Change: ' : 'See: '}</span>
            <b style={{ color: T.text }}>{s.label}</b> — {s.detail}
          </span>
        </button>
      ))}
    </div>
  );
}

/** Who a connection request comes from, as far as its return address proves.
 *  `openedIn` is where the page showing a pairing code was opened ("City,
 *  Country"), or null when MacroForge couldn't tell. */
function ClientWho({ client, openedIn }) {
  if (!client) return null;
  /* a code from another device: MacroForge can't see who holds that page, so
     it vouches for no one, and its return address is not offered as
     reassurance (whoever holds the page can take what it is given) */
  if (client.viaCode) {
    return (
      <>
        <Note style={{ color: T.orange }} data-pair-warning>Approve only if you opened this connect page yourself, on your own computer, in the last few minutes. MacroForge never asks for this code by message, call or email.</Note>
        <Note style={{ color: T.text, marginTop: 6 }} data-pair-place>{openedIn ? <>This connect page was opened in {openedIn}. If that isn’t where you are, turn it down.</> : 'MacroForge couldn’t tell where this connect page was opened.'}</Note>
        <Note style={{ color: T.muted, marginTop: 6 }}>MacroForge can’t check who has that page open: whoever does gets what you tick.{client.name ? <> It calls itself “{client.name}”.</> : null}</Note>
        {client.mismatch && <Note style={{ color: T.orange, marginTop: 6 }}>Careful: it uses a well-known name but returns to {client.host}, which is not that company’s address.</Note>}
      </>
    );
  }
  return (
    <>
      <Note style={{ color: T.muted }}>
        {client.brand ? <>{client.brand}, made by {client.company}. It returns to {client.host}.</>
          : client.local ? <>A program on the other computer{client.name ? <> calling itself “{client.name}”</> : null}, at {client.host}.</>
            : <>{client.name ? <>An app calling itself “{client.name}”, </> : 'An app '}at {client.host}.</>}
      </Note>
      {client.mismatch && <Note style={{ color: T.orange, marginTop: 6 }}>Careful: it uses a well-known name but returns to {client.host}, which is not that company’s address. Only approve it if you set it up yourself.</Note>}
    </>
  );
}

function Steps({ title, steps, note }) {
  return (
    <div className="mb-3">
      <div className="text-xs mb-1" style={{ color: T.text, fontWeight: 700 }}>{title}</div>
      <ol className="text-xs" style={{ color: T.muted, lineHeight: 1.55, paddingLeft: 18, listStyle: 'decimal' }}>
        {steps.map((s, i) => <li key={i}>{s}</li>)}
      </ol>
      {note && <Note style={{ marginTop: 4 }}>{note}</Note>}
    </div>
  );
}

/* the connect page lives on the connector's own address, which the server names when
   the phone approves (macroforge.club/connect in production). Not this app's own
   address: an older install can be open on another one (13 Dec 2026). */
const connectAddress = (fromServer) => (typeof fromServer === 'string' && /^[a-z0-9.-]+(:\d+)?\/connect$/i.test(fromServer) ? fromServer : 'macroforge.club/connect');

/* a connection started on another device: its page shows an eight-character code */
function PairApprove({ syncCode, onDone }) {
  const [pairCode, setPairCode] = useState('');
  const [found, setFound] = useState(null); // { client, allowed, message, assistants, max }
  const [scopes, setScopes] = useState([]);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [done, setDone] = useState('');
  const [confirmNumber, setConfirmNumber] = useState(''); // shown after Approve, for the connect page
  const [connectAt, setConnectAt] = useState(''); // where that page is, as the server says
  const toggle = (id) => setScopes((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const reset = () => { setFound(null); setScopes([]); setPairCode(''); setErr(''); };
  const lookup = async () => {
    if (busy || !pairCode.trim()) return;
    setBusy('lookup'); setErr(''); setDone(''); setConfirmNumber('');
    const r = await eliteApi('member.pairLookup', { code: syncCode, pairCode });
    setBusy('');
    if (!r.ok) { setErr(r.error); return; }
    setFound(r); setScopes([]);
  };
  const approve = async () => {
    if (busy || !found || !scopes.length) return;
    setBusy('approve'); setErr('');
    const r = await eliteApi('member.pairApprove', { code: syncCode, pairCode, scopes, tz: myZone() });
    setBusy('');
    if (!r.ok) { setErr(r.error); return; }
    reset();
    // nothing is connected yet: it connects once this number is typed on the connect page
    setConfirmNumber(String(r.confirm || ''));
    setConnectAt(typeof r.connectAt === 'string' ? r.connectAt : '');
    await onDone();
  };
  const deny = async () => {
    if (busy || !found) return;
    setBusy('deny'); setErr('');
    const r = await eliteApi('member.pairDeny', { code: syncCode, pairCode });
    setBusy('');
    if (!r.ok) { setErr(r.error); return; }
    reset();
    setDone('Turned down. Nothing was shared.');
  };
  const summary = found ? shareSummary(scopes, found.client) : null;
  return (
    <div className="mt-4" data-pair-approve>
      <Label style={{ marginBottom: 6 }}>Approve a connection</Label>
      {confirmNumber ? (
        <div className="rounded-xl p-3" data-pair-confirm style={{ background: T.bg, border: `1px solid ${T.borderHi}` }}>
          <div className="text-sm" style={{ color: T.text, fontWeight: 700 }}>Almost done: nothing is connected yet.</div>
          <Note style={{ marginTop: 6, color: T.text }}>Type this on the connect page you opened. Never read it out or send it to anyone.</Note>
          <div data-confirm-number style={{ ...mono, fontSize: 30, fontWeight: 700, letterSpacing: '0.18em', color: T.lime, textAlign: 'center', margin: '12px 0' }}>{confirmNumber}</div>
          <Note style={{ color: T.text }} data-connect-address>Type it only on a page whose address bar shows {connectAddress(connectAt)}: a page anywhere else isn’t MacroForge’s, whatever it looks like.</Note>
          <Note style={{ marginTop: 6 }}>If anyone asks you for this number, don’t give it: whoever types it gets what you ticked. Without it, nothing connects.</Note>
          <div className="mt-3"><SmallBtn onClick={() => setConfirmNumber('')}>Done</SmallBtn></div>
        </div>
      ) : !found ? (
        <>
          <Note style={{ marginBottom: 8 }}>Connecting on a computer where MacroForge isn’t set up? Choose “Approve on my phone” on its MacroForge page, then enter the code it shows.</Note>
          <Note style={{ marginBottom: 8, color: T.orange }}>Only enter a code from a page you opened yourself, just now. MacroForge never asks for this code by message, email or call: anyone who sends you one is asking for your data.</Note>
          <div className="flex gap-2">
            <CodeInput value={pairCode} onChange={setPairCode} placeholder="K7QP-M2XD" onEnter={lookup} />
            <SmallBtn onClick={lookup} disabled={!!busy}><Smartphone size={12} /> {busy === 'lookup' ? '…' : 'Check'}</SmallBtn>
          </div>
        </>
      ) : (
        <div className="rounded-xl p-3" style={{ background: T.bg, border: `1px solid ${T.borderHi}` }}>
          <div className="text-sm mb-1" style={{ color: T.text, fontWeight: 700 }}>{found.client.viaCode ? 'Let the assistant on that page see and do:' : `Let ${found.client.label || found.client.host} see and do:`}</div>
          <ClientWho client={found.client} openedIn={found.openedIn} />
          {found.startedAt && <Note style={{ marginTop: 4 }}>Started {Math.max(0, Math.round((Date.now() - Date.parse(found.startedAt)) / 60000))} min ago. If you didn’t just start this yourself, turn it down.</Note>}
          {!found.allowed ? (
            <>
              <Note style={{ marginTop: 10, color: T.text }}>{found.message || 'Connecting an AI assistant isn’t part of your MacroForge plan.'}</Note>
              <div className="flex gap-2 mt-3"><button onClick={deny} className="flex-1 rounded-xl py-2.5 text-sm" style={{ background: T.panel2, border: `1px solid ${T.border}`, color: T.muted, fontWeight: 700 }}>Turn it down</button></div>
            </>
          ) : (
            <>
              <Note style={{ margin: '10px 0 8px' }}>Nothing is ticked yet: tick only what you want it to have.</Note>
              <AgentTicks scopes={scopes} onToggle={toggle} />
              <div className="rounded-xl p-3 mb-3" data-disclosure style={{ border: `1px solid ${summary.health ? 'rgba(255,122,69,0.55)' : T.borderHi}` }}>
                {summary.health && <div className="text-xs mb-1" style={{ color: T.orange, fontWeight: 800 }}>Health information leaves MacroForge: it goes to {summary.to}</div>}
                <Note style={{ color: T.muted }}>{summary.text}</Note>
              </div>
              <div className="flex gap-2">
                <button onClick={deny} disabled={!!busy} className="flex-1 rounded-xl py-2.5 text-sm" style={{ background: T.panel2, border: `1px solid ${T.border}`, color: T.muted, fontWeight: 700 }}>{busy === 'deny' ? '…' : 'Turn it down'}</button>
                <div className="flex-1"><PrimaryBtn onClick={approve} full dim={!scopes.length}>{busy === 'approve' ? 'Approving…' : 'Approve'}</PrimaryBtn></div>
              </div>
            </>
          )}
        </div>
      )}
      {done && <Note style={{ marginTop: 8, color: T.lime }}>{done}</Note>}
      <Err>{err}</Err>
    </div>
  );
}

/* For programs that take a key instead of a link. The member names it and
   ticks what it may see and do (nothing is ticked to start); the key is shown
   once and the server keeps only its hash. Removing it stops the key at once. */
function KeyRoute({ syncCode, full, onRefresh }) {
  const [shown, setShown] = useState(false);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState([]);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [made, setMade] = useState(null); // {name, key} — shown once
  const toggle = (id) => setScopes((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const create = async () => {
    if (busy || !name.trim() || !scopes.length) return;
    setBusy('create'); setErr('');
    const r = await eliteApi('member.createAgent', { code: syncCode, name, scopes, tz: myZone() });
    setBusy('');
    if (!r.ok) { setErr(r.error); return; }
    setMade({ name: r.agent.agent.name, key: r.key });
    setOpen(false); setName(''); setScopes([]);
    await onRefresh();
  };
  return (
    <div className="mt-5 pt-4" style={{ borderTop: `1px solid ${T.border}` }}>
      <button onClick={() => setShown(!shown)} className="flex items-center gap-1 text-xs" style={{ color: T.muted, fontWeight: 700 }} data-advanced aria-expanded={shown}>
        <ChevronDown size={14} style={{ transform: shown ? 'none' : 'rotate(-90deg)', transition: 'transform .15s' }} /> Other assistants (advanced)
      </button>
      {shown && (
        <div className="mt-3">
          <Note style={{ marginBottom: 10 }}>For a program that takes a key instead of a link, such as one you run on your own computer. You make a key here and paste it into the program yourself.</Note>
          {made && (
            <div className="rounded-xl p-3 mb-3" style={{ background: T.bg, border: '1px solid rgba(203,255,58,0.35)' }}>
              <div className="text-sm mb-1" style={{ color: T.text, fontWeight: 700 }}>{made.name}’s key — copy it now</div>
              <div className="flex items-center gap-2 mb-2">
                <div className="flex-1 min-w-0 break-all" style={{ ...mono, fontSize: 12, color: T.lime }} data-agent-key>{made.key}</div>
                <CopyBtn text={made.key} />
              </div>
              <Note>This is the only time it is shown. Paste it where the program asks for a MacroForge key (MACROFORGE_AGENT_KEY). Anyone with this key gets what you ticked, until you remove it in this screen.</Note>
              <button onClick={() => setMade(null)} className="text-xs mt-2" style={{ color: T.faint }}>I’ve saved it</button>
            </div>
          )}
          {open ? (
            <div className="rounded-xl p-3" style={{ background: T.bg, border: `1px solid ${T.borderHi}` }}>
              <Label style={{ marginBottom: 4 }}>Name it</Label>
              <div className="mb-3"><TextField value={name} onChange={setName} placeholder="e.g. Claude Desktop" /></div>
              <Note style={{ marginBottom: 8 }}>Tick what it can see and do. It never gets your sync code.</Note>
              <AgentTicks scopes={scopes} onToggle={toggle} />
              {scopes.length > 0 && <Note style={{ marginBottom: 10, color: T.muted }}>{describeAccess([], [{ agent: { name: name || 'The assistant' }, scopes }])}</Note>}
              <div className="flex gap-2">
                <button onClick={() => { setOpen(false); setErr(''); }} className="flex-1 rounded-xl py-2.5 text-sm" style={{ background: T.panel2, border: `1px solid ${T.border}`, color: T.muted, fontWeight: 700 }}>Cancel</button>
                <div className="flex-1"><PrimaryBtn onClick={create} full dim={!scopes.length || !name.trim()}>{busy === 'create' ? 'Making the key…' : 'Make the key'}</PrimaryBtn></div>
              </div>
            </div>
          ) : full ? (
            <Note>You have three assistants connected. Remove one to add another.</Note>
          ) : (
            <SmallBtn onClick={() => { setOpen(true); setMade(null); }}><KeyRound size={12} /> Make a key</SmallBtn>
          )}
          <Err>{err}</Err>
        </div>
      )}
    </div>
  );
}

export function AssistantsModal({ open, onClose, syncCode, onCreateSync, elite, onRefresh, syncGuard }) {
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [confirmRemove, setConfirmRemove] = useState('');
  useEffect(() => {
    if (!open) { setErr(''); setBusy(''); setConfirmRemove(''); setChecked(false); return; }
    if (!syncCode) { setChecked(true); return; }
    let live = true;
    Promise.resolve(onRefresh()).finally(() => { if (live) setChecked(true); });
    return () => { live = false; };
  }, [open, syncCode]);
  const agents = elite?.agents || [];
  const allowed = !(elite && elite.assistantsNeedElite) || !!elite.active;
  const remove = async (linkId) => {
    if (confirmRemove !== linkId) { setConfirmRemove(linkId); setTimeout(() => setConfirmRemove(''), 3500); return; }
    setBusy('remove'); setErr('');
    const r = await eliteApi('member.unlink', { code: syncCode, linkId });
    setBusy(''); setConfirmRemove('');
    if (!r.ok) { setErr(r.error); return; }
    await onRefresh();
  };
  const turnOnSync = () => {
    const code = onCreateSync();
    // taken after the link is made: a clear or unlink from here on drops the status below
    const still = syncGuard ? syncGuard() : () => true;
    // the first upload takes a moment; ask for the status once it has landed
    setTimeout(() => { if (still()) onRefresh(code); }, 2500);
  };
  return (
    <Modal open={open} onClose={onClose} title="AI assistants" icon={<Bot size={16} style={{ color: T.lime }} />}>
      <div className="text-sm mb-3" style={{ color: T.muted, lineHeight: 1.6 }}>
        Let an assistant such as Claude or ChatGPT read the parts of your MacroForge data you choose, and add to them if you let it. It never gets your sync code.
      </div>
      {!syncCode ? (
        <>
          <Note style={{ marginBottom: 10 }}>An assistant reads the copy that <b style={{ color: T.muted }}>device sync</b> keeps on MacroForge’s server, so sync comes first. Settings → Device sync shows your private code.</Note>
          <PrimaryBtn onClick={turnOnSync} full>Turn on device sync</PrimaryBtn>
        </>
      ) : !checked ? (
        <Note>Checking…</Note>
      ) : !allowed ? (
        <div data-not-on-plan><Note style={{ color: T.text }}>Connecting an AI assistant is part of Elite right now. Settings → Elite has the details.</Note></div>
      ) : (
        <>
          <div className="rounded-xl p-3" style={{ background: T.bg, border: '1px solid rgba(203,255,58,0.35)' }} data-connect-card>
            <Label style={{ marginBottom: 6 }}>Connect Claude or ChatGPT</Label>
            <Note style={{ marginBottom: 8 }}>Add this link to your assistant. Nothing to install, and no key to copy.</Note>
            <div className="flex items-center gap-2 rounded-lg px-3 py-2 mb-3" style={{ background: T.panel2, border: `1px solid ${T.border}` }}>
              <div className="flex-1 min-w-0 break-all" style={{ ...mono, fontSize: 13, color: T.lime }} data-connect-url>{CONNECT_URL}</div>
              <CopyBtn text={CONNECT_URL} label="Copy" />
            </div>
            <Steps title="Claude" steps={[
              'In Claude, open Customize → Connectors and choose Add custom connector.',
              'Paste the link and choose Connect.',
              'A MacroForge page opens. Tick what Claude may see and do, then Approve.',
            ]} note="Claude’s free plan allows one custom connector. Once added, it works in Claude on the web, desktop and phone." />
            <Steps title="ChatGPT" steps={[
              'On chatgpt.com, open Plugins, choose +, and add a custom server.',
              'Name it MacroForge, paste the link as its address, and create it.',
              'A MacroForge page opens. Tick what ChatGPT may see and do, then Approve.',
            ]} note="ChatGPT lets Business, Enterprise and Edu workspaces add their own, on the web." />
          </div>

          <PairApprove syncCode={syncCode} onDone={onRefresh} />

          <div className="mt-5">
            <Label style={{ marginBottom: 8 }}>Connected</Label>
            {agents.length === 0 && <Note style={{ marginBottom: 10 }}>None yet.</Note>}
            <div className="flex flex-col gap-2 mb-1">
              {agents.map((a) => (
                <div key={a.linkId} className="rounded-xl p-3" style={{ background: T.panel2, border: `1px solid ${T.border}` }} data-agent-row={a.linkId}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm truncate" style={{ color: T.text, fontWeight: 700 }}>{agentLabel(a.agent.name)}</div>
                      <div style={{ fontSize: 11, color: T.faint }}>{a.connector ? `through ${a.connector.host}${a.connector.via === 'code' ? ', approved with a code' : ''} · ` : 'with a key · '}connected {shortDate(a.created)}</div>
                    </div>
                    <SmallBtn danger onClick={() => remove(a.linkId)} disabled={busy === 'remove'}>
                      <X size={12} /> {confirmRemove === a.linkId ? 'Tap again' : 'Remove'}
                    </SmallBtn>
                  </div>
                  <Note style={{ marginTop: 6 }}>{describeAccess([], [a])}</Note>
                </div>
              ))}
            </div>
            {agents.length > 0 && <Note>Removing one stops it at once. What it added stays yours.</Note>}
            <Err>{err}</Err>
          </div>

          <KeyRoute syncCode={syncCode} full={agents.length >= 3} onRefresh={onRefresh} />
        </>
      )}
    </Modal>
  );
}

/* ================= Coach tab: what the trainer set ================= */
export function TrainerCoachCard({ targetsInfo, assignments, links, agents = [], onFollowTrainer, onDismiss }) {
  const ids = [...links.map((l) => l.trainer.id), ...agents.map((a) => a.agent.id)];
  const items = activeAssignments(assignments, ids);
  const goals = items.filter((a) => a.kind === 'goal');
  const notes = items.filter((a) => a.kind === 'note');
  const t = targetsInfo.trainer;
  const names = [...links.map((l) => l.trainer.name), ...agents.map((a) => agentLabel(a.agent.name))].join(' & ');
  return (
    <Card style={{ borderColor: 'rgba(203,255,58,0.35)' }}>
      <div className="flex items-center gap-2 mb-2"><Users size={15} style={{ color: T.lime }} /><Label>From {names}</Label></div>
      {t ? (
        <div className="rounded-xl p-3 mb-2" style={{ background: T.bg, border: `1px solid ${T.border}` }}>
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-xs" style={{ color: targetsInfo.source === 'trainer' ? T.lime : T.muted, fontWeight: 700 }}>
              {targetsInfo.source === 'trainer' ? `Targets set by ${t.by.name} · ${shortDate(t.at)}` : `${t.by.name}’s targets · ${shortDate(t.at)}`}
            </span>
            <span style={{ ...mono, fontSize: 12, color: T.text, fontWeight: 700 }}>{Math.round(calsFrom(t.data.protein, t.data.carbs, t.data.fat))} kcal</span>
          </div>
          <div className="flex items-center justify-between" style={{ ...mono, fontSize: 12 }}>
            {MK.map((k) => <span key={k} style={{ color: MACROS[k].color }}>{num(t.data[k])}g {k}</span>)}
          </div>
          {t.data.note && <div className="text-xs mt-1.5" style={{ color: T.muted }}>“{t.data.note}”</div>}
          {targetsInfo.source !== 'trainer' && (
            <div className="flex items-center justify-between gap-2 mt-2 pt-2" style={{ borderTop: `1px solid ${T.border}` }}>
              <span className="text-xs" style={{ color: T.faint }}>You’re using your own targets.</span>
              <button onClick={onFollowTrainer} className="text-xs shrink-0" style={{ color: T.lime, fontWeight: 700 }}>Use {t.by.name}’s</button>
            </div>
          )}
        </div>
      ) : <Note style={{ marginBottom: 8 }}>No targets from {links.length && agents.length ? 'your trainer or assistant' : links.length ? 'your trainer' : agents.length > 1 ? 'your assistants' : 'your assistant'} yet — the Coach uses your own.</Note>}
      {goals.length > 0 && (
        <div className="flex flex-col gap-1.5 mb-2">
          {goals.map((a) => (
            <div key={a.id} className="flex items-start gap-2">
              <Flag size={13} style={{ color: T.orange, marginTop: 2, flexShrink: 0 }} />
              <div className="flex-1 min-w-0 text-sm" style={{ color: T.text, lineHeight: 1.4 }}>
                {a.data.text}
                <div className="text-xs" style={{ color: T.faint }}>{a.by.name} · {shortDate(a.at)}{a.data.due ? ` · by ${fmtDate(a.data.due, { month: 'short', day: 'numeric' })}` : ''}</div>
              </div>
              <button onClick={() => onDismiss(a.id)} title="Dismiss" aria-label="Dismiss" style={{ color: T.faint }}><X size={13} /></button>
            </div>
          ))}
        </div>
      )}
      {notes.length > 0 && (
        <div className="flex flex-col gap-1.5">
          {notes.slice(0, 5).map((a) => (
            <div key={a.id} className="flex items-start gap-2">
              <StickyNote size={13} style={{ color: T.muted, marginTop: 2, flexShrink: 0 }} />
              <div className="flex-1 min-w-0 text-sm" style={{ color: T.muted, lineHeight: 1.4 }}>
                {a.data.text}
                <div className="text-xs" style={{ color: T.faint }}>{a.by.name} · {shortDate(a.at)}</div>
              </div>
              <button onClick={() => onDismiss(a.id)} title="Dismiss" aria-label="Dismiss" style={{ color: T.faint }}><X size={13} /></button>
            </div>
          ))}
        </div>
      )}
      <Note style={{ marginTop: 10 }}>{describeAccess(links, agents)}</Note>
    </Card>
  );
}

/* ================= Coach tab: the Elite coach chat ================= */
export function CoachChat({ syncCode, chatLog, setChatLog }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [left, setLeft] = useState(null);
  const endRef = useRef(null);
  useEffect(() => { try { endRef.current && endRef.current.scrollIntoView({ block: 'nearest' }); } catch {} }, [chatLog.length, busy]);
  const send = async () => {
    const q = text.trim();
    if (!q || busy) return;
    const mine = { role: 'user', text: q, at: Date.now() };
    const history = [...chatLog, mine];
    setChatLog(history.slice(-100)); setText(''); setErr(''); setBusy(true);
    const r = await eliteApi('member.chat', { code: syncCode, today: todayISO(), messages: history.slice(-12).map((m) => ({ role: m.role, text: m.text })) });
    setBusy(false);
    if (!r.ok) {
      // nothing half-sent stays in the history: the question goes back in the box
      setChatLog((log) => log.filter((m) => m !== mine));
      setText(q); setErr(r.error);
      if (typeof r.left === 'number') setLeft(r.left);
      return;
    }
    setChatLog((log) => [...log, { role: 'assistant', text: r.reply, at: Date.now() }].slice(-100));
    setLeft(r.left);
  };
  return (
    <Card>
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-2"><MessageCircle size={15} style={{ color: T.lime }} /><Label>Ask your coach</Label></div>
        {chatLog.length > 0 && <button onClick={() => { setChatLog([]); setErr(''); }} className="text-xs" style={{ color: T.faint }}>clear</button>}
      </div>
      {chatLog.length === 0 && (
        <Note style={{ marginBottom: 10 }}>It sees your targets, the last week of food, your weigh-ins, workouts and what your trainer set. Ask what to eat tonight, how your week went, or what to buy.</Note>
      )}
      {chatLog.length > 0 && (
        <div className="flex flex-col gap-2 mb-3 overflow-auto" style={{ maxHeight: 340 }} data-noswipe>
          {chatLog.slice(-30).map((m, i) => (
            <div key={i} className="rounded-xl px-3 py-2 text-sm" style={{
              alignSelf: m.role === 'user' ? 'flex-end' : 'flex-start', maxWidth: '88%', whiteSpace: 'pre-wrap', lineHeight: 1.5,
              background: m.role === 'user' ? T.limeDim : T.panel2, border: `1px solid ${m.role === 'user' ? 'rgba(203,255,58,0.3)' : T.border}`,
              color: m.role === 'user' ? T.text : T.muted,
            }}>{m.text}</div>
          ))}
          {busy && <div className="text-xs" style={{ color: T.faint }}>Coach is thinking…</div>}
          <div ref={endRef} />
        </div>
      )}
      <div className="flex gap-2">
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} placeholder="Ask anything about your food or training"
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
          className="flex-1 rounded-lg px-3 py-2 text-sm outline-none" style={{ background: T.panel2, border: `1px solid ${T.border}`, color: T.text, resize: 'none', fontFamily: 'inherit', minWidth: 0 }} />
        <button onClick={send} disabled={busy} title="Send" aria-label="Send" className="rounded-lg px-3 shrink-0 flex items-center justify-center" style={{ background: T.lime, color: '#0c0c0e', opacity: busy ? 0.6 : 1 }}><Send size={16} /></button>
      </div>
      <Err>{err}</Err>
      <Note style={{ marginTop: 8 }}>Coaching, not medical advice. {left != null ? `${left} of 40 messages left today.` : '40 messages a day.'} To answer, each message goes with a summary of your data to MacroForge’s server and Anthropic’s AI; the conversation is kept on this device only.</Note>
    </Card>
  );
}

/* ================= Settings → I'm a personal trainer ================= */
export function TrainerModal({ open, onClose, acct, setAcct }) {
  const [name, setName] = useState('');
  const [keyIn, setKeyIn] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [fresh, setFresh] = useState(false); // just created: show the recovery key once, prominently
  const [showKey, setShowKey] = useState(false);
  const [clients, setClients] = useState(null);
  const [openClient, setOpenClient] = useState(null);
  const [confirmDel, setConfirmDel] = useState(0);
  const load = async (key = acct?.key) => {
    if (!key) return;
    setBusy('load');
    const r = await eliteApi('trainer.me', { key });
    setBusy('');
    if (!r.ok) { setErr(r.error); return; }
    setErr('');
    setClients(r.clients);
    if (acct && (r.trainer.name !== acct.name || r.trainer.code !== acct.code)) setAcct({ ...acct, ...r.trainer });
  };
  useEffect(() => {
    if (!open) { setErr(''); setOpenClient(null); setShowKey(false); setConfirmDel(0); setFresh(false); return; }
    if (acct?.key) load();
  }, [open]);
  const create = async () => {
    if (!name.trim() || busy) return;
    setBusy('create'); setErr('');
    const r = await eliteApi('trainer.create', { name });
    setBusy('');
    if (!r.ok) { setErr(r.error); return; }
    setAcct({ key: r.key, ...r.trainer });
    setFresh(true); setClients([]);
  };
  const recover = async () => {
    if (!keyIn.trim() || busy) return;
    setBusy('recover'); setErr('');
    const r = await eliteApi('trainer.me', { key: keyIn });
    setBusy('');
    if (!r.ok) { setErr(r.error); return; }
    setAcct({ key: keyIn.trim().toUpperCase(), ...r.trainer });
    setClients(r.clients); setKeyIn('');
  };
  const del = async () => {
    if (confirmDel < 1) { setConfirmDel(1); setTimeout(() => setConfirmDel(0), 4000); return; }
    setBusy('delete');
    const r = await eliteApi('trainer.delete', { key: acct.key });
    setBusy('');
    if (!r.ok) { setErr(r.error); return; }
    setAcct(null); setClients(null); setConfirmDel(0);
  };

  if (openClient && acct) {
    return (
      <Modal open={open} onClose={onClose} title={openClient.memberName} icon={<Users size={16} style={{ color: T.lime }} />}>
        <ClientPanel acct={acct} client={openClient} onBack={() => { setOpenClient(null); load(); }} />
      </Modal>
    );
  }

  return (
    <Modal open={open} onClose={onClose} title="Trainer" icon={<Dumbbell size={16} style={{ color: T.lime }} />}>
      {!acct ? (
        <>
          <div className="text-sm mb-3" style={{ color: T.muted, lineHeight: 1.6 }}>
            A free trainer account. Clients with MacroForge Elite add you with your trainer code and choose what you can see and change: log the sessions you train them in, add to their shopping list, set their targets and goals. You never get their sync code.
          </div>
          <Label style={{ marginBottom: 4 }}>Your name, as clients know you</Label>
          <div className="flex gap-2 mb-1">
            <div className="flex-1"><TextField value={name} onChange={setName} placeholder="e.g. Coach Dana" onEnter={create} /></div>
            <SmallBtn onClick={create} disabled={!!busy}>{busy === 'create' ? '…' : 'Create'}</SmallBtn>
          </div>
          <div className="flex items-center gap-3 my-4"><div className="flex-1" style={{ height: 1, background: T.border }} /><span className="text-xs" style={{ color: T.faint }}>or, on another device</span><div className="flex-1" style={{ height: 1, background: T.border }} /></div>
          <Label style={{ marginBottom: 4 }}>Your recovery key</Label>
          <div className="flex gap-2">
            <CodeInput value={keyIn} onChange={setKeyIn} placeholder="TK-XXXX-…" onEnter={recover} />
            <SmallBtn onClick={recover} disabled={!!busy}><KeyRound size={12} /> {busy === 'recover' ? '…' : 'Use key'}</SmallBtn>
          </div>
          <Err>{err}</Err>
        </>
      ) : (
        <>
          {fresh && (
            <div className="rounded-xl p-3 mb-3" style={{ background: 'rgba(255,122,69,0.08)', border: '1px solid rgba(255,122,69,0.5)' }}>
              <div className="text-sm mb-1" style={{ color: T.text, fontWeight: 700 }}>Save your recovery key now</div>
              <Note style={{ marginBottom: 8, color: T.muted }}>It’s the only way into this trainer account on another device, or on this one if its data is cleared. MacroForge can’t show it to you again. Anyone holding it can act as you, so keep it private.</Note>
              <div className="flex items-center justify-between gap-2 rounded-lg px-3 py-2" style={{ background: T.bg, border: `1px solid ${T.border}` }}>
                <span style={{ ...mono, fontSize: 11.5, color: T.text, wordBreak: 'break-all' }}>{acct.key}</span>
                <CopyBtn text={acct.key} />
              </div>
            </div>
          )}
          <div className="rounded-xl p-3 mb-3" style={{ background: T.bg, border: `1px solid ${T.borderHi}` }}>
            <div className="text-sm" style={{ color: T.text, fontWeight: 700 }}>{acct.name}</div>
            <div className="flex items-center justify-between gap-2 mt-1">
              <span style={{ ...mono, fontSize: 18, fontWeight: 700, letterSpacing: '0.1em', color: T.lime }}>{acct.code}</span>
              <CopyBtn text={acct.code} label="copy code" />
            </div>
            <Note style={{ marginTop: 4 }}>Give clients this code. On their phone: Settings → Elite → Add your trainer. It grants nothing by itself.</Note>
          </div>
          <div className="flex items-center justify-between px-1 mb-2">
            <Label>Clients{clients ? ` · ${clients.length}` : ''}</Label>
            <button onClick={() => load()} className="text-xs flex items-center gap-1" style={{ color: T.faint }}><RefreshCw size={11} /> {busy === 'load' ? 'loading…' : 'refresh'}</button>
          </div>
          {clients && clients.length === 0 && <Note style={{ marginBottom: 10 }}>No clients yet. When a client adds your code, they show up here.</Note>}
          <div className="flex flex-col gap-1.5 mb-4">
            {(clients || []).map((c) => (
              <button key={c.clientId} onClick={() => setOpenClient(c)} className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-left w-full" style={{ background: T.panel2, border: `1px solid ${T.border}` }}>
                <div className="flex-1 min-w-0">
                  <div className="text-sm truncate" style={{ color: T.text, fontWeight: 700 }}>{c.memberName}</div>
                  <div className="text-xs" style={{ color: c.eliteActive ? T.faint : T.orange }}>{c.eliteActive ? `${c.scopes.length} permission${c.scopes.length === 1 ? '' : 's'} · since ${shortDate(c.created)}` : 'Elite paused — access paused'}</div>
                </div>
                <ChevronRight size={16} style={{ color: T.faint }} />
              </button>
            ))}
          </div>
          <div className="rounded-xl p-3 mb-3" style={{ background: T.panel2, border: `1px solid ${T.border}` }}>
            <div className="flex items-center justify-between">
              <span className="text-xs" style={{ color: T.muted, fontWeight: 700 }}>Recovery key</span>
              <button onClick={() => setShowKey((v) => !v)} className="text-xs flex items-center gap-1" style={{ color: T.lime, fontWeight: 700 }}>{showKey ? <><EyeOff size={12} /> hide</> : <><Eye size={12} /> show</>}</button>
            </div>
            {showKey && (
              <div className="flex items-center justify-between gap-2 mt-2">
                <span style={{ ...mono, fontSize: 11.5, color: T.text, wordBreak: 'break-all' }}>{acct.key}</span>
                <CopyBtn text={acct.key} />
              </div>
            )}
            <Note style={{ marginTop: 6 }}>Enter it on another device to use this trainer account there. Keep it private.</Note>
          </div>
          <div className="flex gap-2">
            <button onClick={() => { setAcct(null); setClients(null); }} className="flex-1 rounded-lg py-2 text-xs" style={{ background: T.panel2, border: `1px solid ${T.border}`, color: T.muted, fontWeight: 600 }}>Sign out here</button>
            <button onClick={del} className="flex-1 rounded-lg py-2 text-xs" style={{ background: 'transparent', border: '1px solid rgba(255,107,107,0.4)', color: '#ff8a8a', fontWeight: 600 }}>
              {busy === 'delete' ? 'Deleting…' : confirmDel ? 'Tap again — deletes account' : 'Delete trainer account'}
            </button>
          </div>
          <Note style={{ marginTop: 6 }}>Signing out keeps the account; you’ll need the recovery key to come back. Deleting it removes you from every client. They keep everything you added.</Note>
          <Err>{err}</Err>
        </>
      )}
    </Modal>
  );
}

/* ---------- one client, from the trainer's side ---------- */
const blankSet = () => ({ weight: '', reps: '' });
const blankEx = () => ({ name: '', sets: [blankSet(), blankSet(), blankSet()] });

function ClientPanel({ acct, client, onBack }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState('');
  const [tab, setTab] = useState('summary');
  const [editing, setEditing] = useState(null); // one of his own workouts, being corrected
  const [confirmRemove, setConfirmRemove] = useState(false);
  // a paused client (Elite lapsed) shows only the reason and "Remove client"
  const [paused, setPaused] = useState(client.eliteActive === false);
  const can = (s) => !paused && (data?.client?.scopes || client.scopes || []).includes(s);
  const load = async () => {
    setBusy('load');
    const r = await eliteApi('trainer.client', { key: acct.key, clientId: client.clientId, today: todayISO() });
    setBusy('');
    if (!r.ok) { setErr(r.error); setData(null); setPaused(r.reason === 'elite'); return; }
    setErr(''); setData(r); setPaused(false);
  };
  useEffect(() => { load(); }, [client.clientId]);
  const run = async (action, body, done) => {
    setBusy(action); setErr(''); setMsg('');
    const r = await eliteApi(action, { key: acct.key, clientId: client.clientId, ...body });
    setBusy('');
    if (!r.ok) { setErr(r.error); return false; }
    setMsg(done); load();
    return true;
  };
  const removeClient = async () => {
    if (!confirmRemove) { setConfirmRemove(true); setTimeout(() => setConfirmRemove(false), 3500); return; }
    const r = await eliteApi('trainer.unlink', { key: acct.key, clientId: client.clientId });
    if (!r.ok) { setErr(r.error); return; }
    onBack();
  };
  const s = data?.summary;
  const unit = s?.unit || 'lb';
  const tabs = [
    { id: 'summary', label: 'Summary', show: true },
    { id: 'workout', label: 'Log workout', show: can('log_workouts') },
    { id: 'targets', label: 'Targets & goals', show: can('set_targets') },
    { id: 'shopping', label: 'Shopping', show: can('add_shopping') },
  ].filter((x) => x.show);
  return (
    <div>
      <button onClick={onBack} className="flex items-center gap-1 text-xs mb-3" style={{ color: T.faint }}><ChevronLeft size={14} /> All clients</button>
      <div className="flex gap-1.5 mb-3 overflow-x-auto" data-noswipe>{tabs.map((x) => <Chip key={x.id} active={tab === x.id} onClick={() => { setTab(x.id); setEditing(null); setMsg(''); setErr(''); }}>{x.label}</Chip>)}</div>
      {msg && <div className="flex items-center gap-1.5 text-xs mb-2" style={{ color: T.lime }}><Check size={13} /> {msg}</div>}
      <Err>{err}</Err>
      {busy === 'load' && !data && <Note>Loading…</Note>}
      {tab === 'summary' && s && (
        <ClientSummary s={s} synced={data.synced} unit={unit} onRemoveAssignment={(id) => run('trainer.removeAssignment', { assignmentId: id }, 'Removed.')} canEdit={can('set_targets')}
          onEditWorkout={can('log_workouts') ? (w) => { setEditing(w); setTab('workout'); setMsg(''); setErr(''); } : null}
          onRemoveWorkout={can('log_workouts') ? (id) => run('trainer.removeWorkout', { workoutId: id }, `Workout removed from ${client.memberName}’s Train tab.`) : null}
          onRemoveShopping={can('add_shopping') ? (id) => run('trainer.removeShopping', { itemId: id }, `Removed from ${client.memberName}’s shopping list.`) : null} />
      )}
      {tab === 'workout' && (
        <WorkoutForm key={editing ? editing.id : 'new'} initial={editing} unit={unit} busy={busy === 'trainer.logWorkout' || busy === 'trainer.editWorkout'}
          onCancel={editing ? () => { setEditing(null); setTab('summary'); } : null}
          onSave={async (workout) => {
            if (!editing) return run('trainer.logWorkout', { workout }, `Workout logged to ${client.memberName}’s Train tab.`);
            const ok = await run('trainer.editWorkout', { workoutId: editing.id, workout }, `Workout updated on ${client.memberName}’s Train tab.`);
            if (ok) { setEditing(null); setTab('summary'); }
            return ok;
          }} />
      )}
      {tab === 'targets' && <TargetsForm s={s} busy={busy} onTargets={(d) => run('trainer.assign', { kind: 'targets', data: d }, `Targets set. ${client.memberName}’s Coach now uses them.`)} onGoal={(d) => run('trainer.assign', { kind: 'goal', data: d }, 'Goal added.')} onNote={(d) => run('trainer.assign', { kind: 'note', data: d }, 'Note added.')} />}
      {tab === 'shopping' && <ShoppingForm busy={busy === 'trainer.addShopping'} onSave={(items) => run('trainer.addShopping', { items }, `Added to ${client.memberName}’s shopping list.`)} />}
      <div className="mt-5 pt-3" style={{ borderTop: `1px solid ${T.border}` }}>
        <button onClick={removeClient} className="w-full rounded-lg py-2 text-xs" style={{ background: 'transparent', border: '1px solid rgba(255,107,107,0.4)', color: '#ff8a8a', fontWeight: 600 }}>
          {confirmRemove ? `Tap again — remove ${client.memberName}` : 'Remove client'}
        </button>
        <Note style={{ marginTop: 6 }}>Removing a client ends your access. They keep everything you added.</Note>
      </div>
    </div>
  );
}

function ClientSummary({ s, synced, unit, onRemoveAssignment, canEdit, onEditWorkout, onRemoveWorkout, onRemoveShopping }) {
  const [confirm, setConfirm] = useState('');
  const twoTap = (id, fn) => { if (confirm !== id) { setConfirm(id); setTimeout(() => setConfirm(''), 3500); return; } setConfirm(''); fn(); };
  if (!synced) return <Note>This client hasn’t synced any data yet. Ask them to open MacroForge with sync on.</Note>;
  const f = s.food;
  const mine = s.yourWorkouts || [];
  const items = s.yourShopping || [];
  return (
    <div className="flex flex-col gap-3">
      {f && (
        <Card style={{ padding: 12 }}>
          <div className="flex items-center justify-between mb-2">
            <Label>Today</Label>
            <span className="text-xs" style={{ color: f.targets.byYou ? T.lime : T.faint }}>
              {f.targets.kcal > 0 ? `${whoseTargets(f.targets)} · ${f.targets.kcal} kcal` : 'no targets set'}
            </span>
          </div>
          <div className="grid grid-cols-4 gap-2" style={{ ...mono, fontSize: 12 }}>
            {MK.map((k) => (
              <div key={k}><div style={{ color: MACROS[k].color, fontWeight: 700 }}>{Math.round(f.today[k])}g</div><div style={{ color: T.faint, fontSize: 10.5 }}>/ {f.targets[k] || '—'}</div><div style={{ color: T.faint, fontSize: 10.5 }}>{k}</div></div>
            ))}
            <div><div style={{ color: T.text, fontWeight: 700 }}>{f.today.kcal}</div><div style={{ color: T.faint, fontSize: 10.5 }}>/ {f.targets.kcal || '—'}</div><div style={{ color: T.faint, fontSize: 10.5 }}>kcal</div></div>
          </div>
          <div className="mt-3"><Label style={{ marginBottom: 6 }}>Last 14 days</Label></div>
          <div className="flex gap-1">
            {f.days.map((d) => (
              <div key={d.date} title={`${d.date}: ${d.kcal} kcal`} className="flex-1 rounded" style={{ height: 14, background: !d.logged ? T.panel2 : T.lime, opacity: d.logged ? 0.2 + (d.score ?? 0.5) * 0.8 : 1 }} />
            ))}
          </div>
          <Note style={{ marginTop: 6 }}>{f.loggedDays}/14 days logged · avg {f.avgKcal || '—'} kcal{f.proteinHitDays != null ? ` · protein hit ${f.proteinHitDays}/${f.loggedDays || 0}` : ''}</Note>
        </Card>
      )}
      {s.weight && (
        <Card style={{ padding: 12 }}>
          <Label style={{ marginBottom: 6 }}>Weight · last 30 days</Label>
          {s.weight.weighIns.length ? (
            <div className="text-sm" style={{ color: T.text }}>
              <span style={{ ...mono, fontWeight: 700 }}>{s.weight.weighIns[s.weight.weighIns.length - 1].trend} {unit}</span>
              <span className="text-xs" style={{ color: T.faint }}> trend · {s.weight.weighIns.length} weigh-ins{s.weight.change != null ? ` · ${s.weight.change > 0 ? '+' : ''}${s.weight.change} ${unit}` : ''}</span>
            </div>
          ) : <Note>No weigh-ins in the last 30 days.</Note>}
        </Card>
      )}
      {s.training && (
        <Card style={{ padding: 12 }}>
          <Label style={{ marginBottom: 6 }}>Workouts · last 14 days</Label>
          {s.training.workouts.length ? s.training.workouts.slice(0, 6).map((w, i) => (
            <div key={i} className="flex items-center justify-between py-1" style={{ borderTop: i ? `1px solid ${T.border}` : 'none' }}>
              <div className="min-w-0">
                <div className="text-sm truncate" style={{ color: T.text, fontWeight: 600 }}>{w.title || 'Session'}</div>
                <div className="text-xs" style={{ color: T.faint }}>{fmtDate(w.date, { month: 'short', day: 'numeric' })} · {w.exercises.length} exercises{w.loggedBy ? ` · logged by ${w.loggedBy.name}` : ''}</div>
              </div>
              <span style={{ ...mono, fontSize: 12, color: T.lime }}>{w.volume} {unit}</span>
            </div>
          )) : <Note>No workouts in the last 14 days.</Note>}
        </Card>
      )}
      {!s.food && !s.weight && !s.training && <Note>This client hasn’t shared any of their data with you — only what you set is shown.</Note>}
      {onEditWorkout && mine.length > 0 && (
        <Card style={{ padding: 12 }}>
          <Label style={{ marginBottom: 6 }}>Sessions you logged · last 30 days</Label>
          {mine.map((w, i) => (
            <div key={w.id} className="flex items-center justify-between gap-2 py-1" style={{ borderTop: i ? `1px solid ${T.border}` : 'none' }} data-your-workout={w.id}>
              <div className="min-w-0">
                <div className="text-sm truncate" style={{ color: T.text, fontWeight: 600 }}>{w.title || 'Session'}</div>
                <div className="text-xs" style={{ color: T.faint }}>{fmtDate(w.date, { month: 'short', day: 'numeric' })} · {w.exercises.length} exercises{w.editedAt ? ` · edited ${shortDate(w.editedAt)}` : ''}</div>
              </div>
              <div className="flex gap-1.5 shrink-0">
                <SmallBtn onClick={() => onEditWorkout(w)}>Edit</SmallBtn>
                <SmallBtn danger onClick={() => twoTap(`w:${w.id}`, () => onRemoveWorkout(w.id))}>{confirm === `w:${w.id}` ? 'Tap again' : <Trash2 size={12} />}</SmallBtn>
              </div>
            </div>
          ))}
        </Card>
      )}
      {onRemoveShopping && items.length > 0 && (
        <Card style={{ padding: 12 }}>
          <Label style={{ marginBottom: 6 }}>Your items still on their list</Label>
          {items.map((g, i) => (
            <div key={g.id} className="flex items-center justify-between gap-2 py-1" style={{ borderTop: i ? `1px solid ${T.border}` : 'none' }} data-your-item={g.id}>
              <div className="text-sm truncate" style={{ color: T.text }}>{g.name}{g.qty && g.qty !== 1 ? ` ×${g.qty}` : ''} <span className="text-xs" style={{ color: T.faint }}>· {g.category}</span></div>
              <SmallBtn danger onClick={() => twoTap(`g:${g.id}`, () => onRemoveShopping(g.id))}>{confirm === `g:${g.id}` ? 'Tap again' : <Trash2 size={12} />}</SmallBtn>
            </div>
          ))}
          <Note style={{ marginTop: 6 }}>Once they tick an item off, it stays on their list.</Note>
        </Card>
      )}
      {s.assignments.length > 0 && (
        <Card style={{ padding: 12 }}>
          <Label style={{ marginBottom: 6 }}>What you’ve set</Label>
          {s.assignments.slice(0, 12).map((a) => (
            <div key={a.id} className="flex items-start gap-2 py-1">
              {a.kind === 'targets' ? <Target size={13} style={{ color: T.lime, marginTop: 2 }} /> : a.kind === 'goal' ? <Flag size={13} style={{ color: T.orange, marginTop: 2 }} /> : <StickyNote size={13} style={{ color: T.muted, marginTop: 2 }} />}
              <div className="flex-1 min-w-0 text-xs" style={{ color: T.muted, lineHeight: 1.45 }}>
                {a.kind === 'targets' ? `${a.data.protein}p / ${a.data.carbs}c / ${a.data.fat}f · ${Math.round(calsFrom(a.data.protein, a.data.carbs, a.data.fat))} kcal` : a.data.text}
                <span style={{ color: T.faint }}> · {shortDate(a.at)}</span>
              </div>
              {canEdit && <button onClick={() => onRemoveAssignment(a.id)} title="Remove" aria-label="Remove" style={{ color: T.faint }}><Trash2 size={12} /></button>}
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}

function WorkoutForm({ unit, busy, onSave, initial, onCancel }) {
  // correcting a session he logged starts from what is on record
  const [date, setDate] = useState(initial ? initial.date : todayISO());
  const [title, setTitle] = useState(initial ? initial.title || '' : '');
  const [exs, setExs] = useState(() => (initial && initial.exercises.length
    ? initial.exercises.map((x) => ({ name: x.name, sets: x.sets.length ? x.sets.map((st) => ({ weight: st.weight ? String(st.weight) : '', reps: st.reps ? String(st.reps) : '' })) : [blankSet()] }))
    : [blankEx()]));
  const upd = (i, patch) => setExs((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const updSet = (i, k, patch) => setExs((xs) => xs.map((x, j) => (j === i ? { ...x, sets: x.sets.map((st, m) => (m === k ? { ...st, ...patch } : st)) } : x)));
  const save = async () => {
    const workout = { date, title, exercises: exs.filter((x) => x.name.trim()).map((x) => ({ name: x.name, sets: x.sets.filter((st) => st.weight !== '' || st.reps !== '') })) };
    if (await onSave(workout)) { setTitle(''); setExs([blankEx()]); }
  };
  return (
    <div className="flex flex-col gap-2.5">
      <div className="grid grid-cols-2 gap-2">
        <div><Label>Date</Label><input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-full rounded-lg px-2.5 py-1.5 text-sm outline-none mt-1" style={{ background: T.panel2, border: `1px solid ${T.border}`, color: T.text, ...mono }} /></div>
        <div><Label>Title</Label><div className="mt-1"><TextField value={title} onChange={setTitle} placeholder="Session" /></div></div>
      </div>
      {exs.map((x, i) => (
        <div key={i} className="rounded-xl p-2.5" style={{ background: T.bg, border: `1px solid ${T.border}` }}>
          <div className="flex items-center gap-2 mb-2">
            <div className="flex-1"><TextField value={x.name} onChange={(v) => upd(i, { name: v })} placeholder="Exercise" bold /></div>
            {exs.length > 1 && <button onClick={() => setExs((xs) => xs.filter((_, j) => j !== i))} style={{ color: T.faint }}><X size={14} /></button>}
          </div>
          {x.sets.map((st, k) => (
            <div key={k} className="flex items-center gap-2 mb-1.5">
              <span style={{ width: 20, ...mono, fontSize: 11, color: T.faint }}>{k + 1}</span>
              <div className="flex-1"><NumField value={st.weight} onChange={(v) => updSet(i, k, { weight: v })} placeholder={unit} align="center" /></div>
              <div className="flex-1"><NumField value={st.reps} onChange={(v) => updSet(i, k, { reps: v })} placeholder="reps" align="center" /></div>
            </div>
          ))}
          <button onClick={() => upd(i, { sets: [...x.sets, { ...(x.sets[x.sets.length - 1] || blankSet()) }] })} className="text-xs flex items-center gap-1" style={{ color: T.lime, fontWeight: 600 }}><Plus size={12} /> add set</button>
        </div>
      ))}
      <button onClick={() => setExs((xs) => [...xs, blankEx()])} className="rounded-lg py-2 text-xs flex items-center justify-center gap-1" style={{ background: T.panel2, border: `1px solid ${T.border}`, color: T.muted, fontWeight: 600 }}><Plus size={12} /> Add exercise</button>
      {initial && <Note style={{ color: T.muted }}>Correcting “{initial.title || 'Session'}” from {fmtDate(initial.date, { month: 'short', day: 'numeric' })}. It stays marked as logged by you, with the edit date.</Note>}
      <div className="flex gap-2">
        {onCancel && <button onClick={onCancel} className="flex-1 rounded-xl py-2.5 text-sm" style={{ background: T.panel2, border: `1px solid ${T.border}`, color: T.muted, fontWeight: 700 }}>Cancel</button>}
        <div className="flex-1"><PrimaryBtn onClick={save} full dim={!exs.some((x) => x.name.trim())}><Dumbbell size={15} /> {busy ? 'Saving…' : initial ? 'Save changes' : 'Log workout'}</PrimaryBtn></div>
      </div>
      <Note>Weights in {unit}, the client’s unit. It appears on their Train tab marked as logged by you.</Note>
    </div>
  );
}

function TargetsForm({ s, busy, onTargets, onGoal, onNote }) {
  const cur = s?.food?.targets;
  const [p, setP] = useState(''); const [c, setC] = useState(''); const [f, setF] = useState('');
  const [why, setWhy] = useState('');
  const [goal, setGoal] = useState(''); const [due, setDue] = useState('');
  const [note, setNote] = useState('');
  const kcal = Math.round(calsFrom(p, c, f));
  return (
    <div className="flex flex-col gap-4">
      <div>
        <Label style={{ marginBottom: 6 }}>Daily targets</Label>
        {cur && cur.kcal > 0 && <Note style={{ marginBottom: 6 }}>In use now: {cur.protein}p / {cur.carbs}c / {cur.fat}f ({whoseTargets(cur)}).</Note>}
        <div className="grid grid-cols-3 gap-2 mb-2">
          {MK.map((k) => (
            <div key={k}>
              <div className="flex items-center gap-1 mb-1"><MIcon k={k} size={11} /><span className="text-xs" style={{ color: T.muted, fontWeight: 600 }}>{MACROS[k].label}</span></div>
              <NumField value={{ protein: p, carbs: c, fat: f }[k]} onChange={{ protein: setP, carbs: setC, fat: setF }[k]} align="center" />
            </div>
          ))}
        </div>
        <div className="mb-2"><TextField value={why} onChange={setWhy} placeholder="Why, in a line (optional)" /></div>
        <PrimaryBtn onClick={async () => { if (await onTargets({ protein: p, carbs: c, fat: f, note: why })) { setP(''); setC(''); setF(''); setWhy(''); } }} full dim={!(num(p) || num(c) || num(f))}>
          <Target size={15} /> {busy === 'trainer.assign' ? 'Saving…' : `Set targets${kcal ? ` · ${kcal} kcal` : ''}`}
        </PrimaryBtn>
        <Note style={{ marginTop: 6 }}>Their Coach uses your targets, labelled as yours. They can still set their own; whichever is newer is used.</Note>
      </div>
      <div>
        <Label style={{ marginBottom: 6 }}>Goal</Label>
        <div className="mb-2"><TextField value={goal} onChange={setGoal} placeholder="e.g. Squat 225 for 5" /></div>
        <div className="flex gap-2 items-center">
          <input type="date" value={due} onChange={(e) => setDue(e.target.value)} className="flex-1 rounded-lg px-2.5 py-1.5 text-sm outline-none" style={{ background: T.panel2, border: `1px solid ${T.border}`, color: T.text, ...mono }} />
          <SmallBtn onClick={async () => { if (await onGoal({ text: goal, due })) { setGoal(''); setDue(''); } }}><Flag size={12} /> Add goal</SmallBtn>
        </div>
      </div>
      <div>
        <Label style={{ marginBottom: 6 }}>Note</Label>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="Shown on their Coach tab"
          className="w-full rounded-lg px-3 py-2 text-sm outline-none mb-2" style={{ background: T.panel2, border: `1px solid ${T.border}`, color: T.text, resize: 'vertical', fontFamily: 'inherit' }} />
        <SmallBtn onClick={async () => { if (await onNote({ text: note })) setNote(''); }}><StickyNote size={12} /> Add note</SmallBtn>
      </div>
    </div>
  );
}

function ShoppingForm({ busy, onSave }) {
  const blank = () => ({ name: '', category: 'Protein', qty: '1', protein: '', carbs: '', fat: '' });
  const [items, setItems] = useState([blank()]);
  const upd = (i, patch) => setItems((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const save = async () => {
    const list = items.filter((x) => x.name.trim());
    if (list.length && (await onSave(list))) setItems([blank()]);
  };
  return (
    <div className="flex flex-col gap-2.5">
      {items.map((x, i) => (
        <div key={i} className="rounded-xl p-2.5" style={{ background: T.bg, border: `1px solid ${T.border}` }}>
          <div className="flex gap-2 mb-2">
            <div className="flex-1"><TextField value={x.name} onChange={(v) => upd(i, { name: v })} placeholder="e.g. Chicken thighs" bold /></div>
            <Select value={x.category} onChange={(v) => upd(i, { category: v })} options={GROCERY_CATEGORIES} />
            {items.length > 1 && <button onClick={() => setItems((xs) => xs.filter((_, j) => j !== i))} style={{ color: T.faint }}><X size={14} /></button>}
          </div>
          <div className="grid grid-cols-4 gap-2">
            <div><Label>Qty</Label><div className="mt-1"><NumField value={x.qty} onChange={(v) => upd(i, { qty: v })} align="center" /></div></div>
            {MK.map((k) => (
              <div key={k}><Label>{MACROS[k].short}</Label><div className="mt-1"><NumField value={x[k]} onChange={(v) => upd(i, { [k]: v })} align="center" /></div></div>
            ))}
          </div>
        </div>
      ))}
      <button onClick={() => setItems((xs) => [...xs, blank()])} className="rounded-lg py-2 text-xs flex items-center justify-center gap-1" style={{ background: T.panel2, border: `1px solid ${T.border}`, color: T.muted, fontWeight: 600 }}><Plus size={12} /> Another item</button>
      <PrimaryBtn onClick={save} full dim={!items.some((x) => x.name.trim())}><ShoppingCart size={15} /> {busy ? 'Adding…' : 'Add to their list'}</PrimaryBtn>
      <Note>Macros are per serving and optional. Items show on their Plan tab’s shopping list with your name.</Note>
    </div>
  );
}

/* ================= Settings → Elite admin (developer mode only) =================
   Shown only with the developer token (#admin=…). Every action is checked
   against ADMIN_TOKEN on the server; this screen holds no rule of its own. */
const STATUS_LABEL = { unused: 'Not used yet', active: 'Active', paused: 'Paused', lapsed: 'Ended (date passed)', ended: 'Ended (synced copy deleted)', gone: 'Gone' };
export function EliteAdminModal({ open, onClose, token }) {
  const [count, setCount] = useState('1');
  const [days, setDays] = useState('');
  const [minted, setMinted] = useState(null); // {codes, days} — shown once
  const [codes, setCodes] = useState(null);
  const [trainers, setTrainers] = useState(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [confirm, setConfirm] = useState('');
  const load = async () => {
    setBusy('load'); setErr('');
    const [c, t] = await Promise.all([eliteApi('admin.listCodes', { token }), eliteApi('admin.listTrainers', { token })]);
    setBusy('');
    if (!c.ok || !t.ok) { setErr((!c.ok ? c : t).error); return; }
    setCodes(c.codes); setTrainers(t.trainers);
  };
  useEffect(() => { if (open) load(); else { setMinted(null); setConfirm(''); } }, [open]);
  const mint = async () => {
    if (busy) return;
    setBusy('mint'); setErr('');
    const r = await eliteApi('admin.mintCodes', { token, count: num(count) || 1, ...(num(days) > 0 ? { days: num(days) } : {}) });
    setBusy('');
    if (!r.ok) { setErr(r.error); return; }
    setMinted({ codes: r.codes, days: r.days });
    load();
  };
  const setActive = async (id, active) => {
    setBusy(`set:${id}`); setErr('');
    const r = await eliteApi('admin.setElite', { token, codeId: id, active });
    setBusy('');
    if (!r.ok) { setErr(r.error); return; }
    load();
  };
  const removeTrainer = async (code) => {
    if (confirm !== code) { setConfirm(code); setTimeout(() => setConfirm(''), 3500); return; }
    setBusy(`rm:${code}`); setErr(''); setConfirm('');
    const r = await eliteApi('admin.removeTrainer', { token, trainerCode: code });
    setBusy('');
    if (!r.ok) { setErr(r.error); return; }
    load();
  };
  const day = (iso) => (iso ? shortDate(iso) : '—');
  return (
    <Modal open={open} onClose={onClose} title="Elite admin" icon={<Crown size={16} style={{ color: T.lime }} />}>
      <Label style={{ marginBottom: 6 }}>Make Elite codes</Label>
      <div className="grid grid-cols-2 gap-2 mb-2">
        <div><Note>How many (up to 20)</Note><div className="mt-1"><NumField value={count} onChange={setCount} align="center" /></div></div>
        <div><Note>Days (blank = no end)</Note><div className="mt-1"><NumField value={days} onChange={setDays} align="center" placeholder="—" /></div></div>
      </div>
      <SmallBtn onClick={mint} disabled={!!busy}><Plus size={12} /> {busy === 'mint' ? 'Making…' : 'Make codes'}</SmallBtn>
      {minted && (
        <div className="rounded-xl p-3 mt-3" style={{ background: T.bg, border: '1px solid rgba(203,255,58,0.35)' }}>
          <div className="text-xs mb-2" style={{ color: T.lime, fontWeight: 700 }}>Copy these now — they are not shown again{minted.days ? ` · ${minted.days} days each` : ' · no end date'}</div>
          {minted.codes.map((c) => (
            <div key={c} className="flex items-center justify-between gap-2 py-0.5"><span style={{ ...mono, fontSize: 12, color: T.text }} data-minted-code>{c}</span><CopyBtn text={c} /></div>
          ))}
        </div>
      )}
      <div className="flex items-center justify-between mt-5 mb-2">
        <Label>Codes</Label>
        <button onClick={load} className="text-xs flex items-center gap-1" style={{ color: T.faint }}><RefreshCw size={12} /> refresh</button>
      </div>
      {codes && codes.length === 0 && <Note>No codes made since the list began.</Note>}
      {codes && codes.map((c) => (
        <div key={c.id} className="flex items-center justify-between gap-2 py-1.5" style={{ borderTop: `1px solid ${T.border}` }} data-code-row={c.label}>
          <div className="min-w-0">
            <div style={{ ...mono, fontSize: 12, color: T.text }}>#{c.label} · <span style={{ color: c.status === 'active' ? T.lime : T.muted }}>{STATUS_LABEL[c.status] || c.status}</span></div>
            <div className="text-xs" style={{ color: T.faint }}>made {day(c.minted)}{c.days ? ` · ${c.days} days` : ''} · used {day(c.redeemed)}{c.until ? ` · until ${day(c.until)}` : ''}</div>
          </div>
          {(c.status === 'active') && <SmallBtn danger onClick={() => setActive(c.id, false)} disabled={!!busy}><Pause size={12} /> Pause</SmallBtn>}
          {(c.status === 'paused' || c.status === 'lapsed') && <SmallBtn onClick={() => setActive(c.id, true)} disabled={!!busy}><Play size={12} /> Resume</SmallBtn>}
        </div>
      ))}
      <Note style={{ marginTop: 6 }}>A code is shown once, when it is made; here it is the start of its fingerprint. Codes made before this list existed are not on it — pause those with their code (admin.setElite). Pausing deletes nothing and keeps the end date; Resume on a paused code keeps it too. Resume on a code shown as ended (date passed) makes it open-ended.</Note>
      <Label style={{ marginTop: 18, marginBottom: 6 }}>Trainers</Label>
      {trainers && trainers.length === 0 && <Note>No trainer accounts.</Note>}
      {trainers && trainers.map((t) => (
        <div key={t.id} className="flex items-center justify-between gap-2 py-1.5" style={{ borderTop: `1px solid ${T.border}` }} data-trainer-row={t.code}>
          <div className="min-w-0">
            <div className="text-sm truncate" style={{ color: T.text, fontWeight: 600 }}>{t.name}</div>
            <div style={{ ...mono, fontSize: 11, color: T.faint }}>{t.code} · {t.clients} client{t.clients === 1 ? '' : 's'} · since {day(t.created)}</div>
          </div>
          <SmallBtn danger onClick={() => removeTrainer(t.code)} disabled={!!busy}><UserMinus size={12} /> {confirm === t.code ? 'Tap again' : 'Remove'}</SmallBtn>
        </div>
      ))}
      <Err>{err}</Err>
      {busy === 'load' && <Note style={{ marginTop: 6 }}>Loading…</Note>}
    </Modal>
  );
}
