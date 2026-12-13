/* An Elite redeem whose answer arrives after "Clear this device" (or after
   the device left sync) must write nothing back: no sync link, no Elite
   state (privacy branch leftover, 13 Dec 2026). The app runs redeemElite
   (src/lib/elite.js) with stillHere from App.jsx syncGuard; here the server
   answer is held until the "clear" has happened, as a slow network would.

   Each test runs the same redeem twice: once with the device still here (the
   control: it links and asks for status) and once cleared mid-way. */
import { describe, it, expect } from 'vitest';
// @ts-ignore — plain JS module
import { redeemElite } from '../src/lib/elite.js';

function device({ syncCode = '' } = {}) {
  const d = {
    epoch: 0,
    pendingCode: '',
    calls: [] as string[],
    clearDuring: '' as string, // the api action during which the device is cleared
    clear() { d.epoch += 1; d.pendingCode = ''; },
    guard() { const e = d.epoch; return () => d.epoch === e; },
    pending: { get: () => d.pendingCode, set: (c: string) => { d.pendingCode = c; } },
    answers: {} as Record<string, any>,
    async api(action: string) {
      d.calls.push(action);
      const answer = d.answers[action];
      // the answer is on its way back when the device is cleared
      if (d.clearDuring === action) d.clear();
      return answer;
    },
  };
  return Object.assign(d, { syncCode });
}

const ACTIVE = { ok: true, status: 200, elite: { active: true } };

describe('an Elite redeem answer that arrives after the device was cleared', () => {
  it('a device without sync: the answer is dropped, so sync is not switched back on', async () => {
    const control = device();
    control.answers['member.redeem'] = ACTIVE;
    const ok = await redeemElite({ api: control.api, eliteCode: 'EL-AAAA-BBBB-CCCC', syncCode: '', pending: control.pending, makeCode: () => 'ABCD-EFGH-JKMN-PQRS', stillHere: control.guard() });
    expect(ok).toEqual({ ok: true, code: 'ABCD-EFGH-JKMN-PQRS', created: true }); // control: the app would link and ask for status

    const d = device();
    d.answers['member.redeem'] = ACTIVE;
    d.clearDuring = 'member.redeem';
    const out = await redeemElite({ api: d.api, eliteCode: 'EL-AAAA-BBBB-CCCC', syncCode: '', pending: d.pending, makeCode: () => 'ABCD-EFGH-JKMN-PQRS', stillHere: d.guard() });
    expect(out).toEqual({ dropped: true });
    expect(d.pendingCode).toBe(''); // the clear's own wipe stands
  });

  it('a device with sync: the answer is dropped, so no Elite state comes back for the old code', async () => {
    const d = device({ syncCode: 'QWER-TYUP-ASDF-GHJK' });
    d.answers['member.redeem'] = ACTIVE;
    d.clearDuring = 'member.redeem';
    expect(await redeemElite({ api: d.api, eliteCode: 'EL-AAAA-BBBB-CCCC', syncCode: d.syncCode, pending: d.pending, makeCode: () => 'X', stillHere: d.guard() })).toEqual({ dropped: true });
    // control: not cleared, the same answer is used
    const c = device({ syncCode: 'QWER-TYUP-ASDF-GHJK' });
    c.answers['member.redeem'] = ACTIVE;
    expect(await redeemElite({ api: c.api, eliteCode: 'EL-AAAA-BBBB-CCCC', syncCode: c.syncCode, pending: c.pending, makeCode: () => 'X', stillHere: c.guard() })).toEqual({ ok: true, code: 'QWER-TYUP-ASDF-GHJK', created: false });
  });

  it('the retry after a lost answer (the code already spent): a clear during the status check drops it too', async () => {
    const d = device();
    d.pendingCode = 'ABCD-EFGH-JKMN-PQRS'; // from the first try, whose answer was lost
    d.answers['member.redeem'] = { ok: false, status: 404, error: 'That code isn’t valid or has already been used.' };
    d.answers['member.status'] = ACTIVE;
    d.clearDuring = 'member.status';
    expect(await redeemElite({ api: d.api, eliteCode: 'EL-AAAA-BBBB-CCCC', syncCode: '', pending: d.pending, makeCode: () => 'NEW', stillHere: d.guard() })).toEqual({ dropped: true });
    expect(d.calls).toEqual(['member.redeem', 'member.status']);
    // control: not cleared, the retry finds Elite on the same code
    const c = device();
    c.pendingCode = 'ABCD-EFGH-JKMN-PQRS';
    c.answers['member.redeem'] = d.answers['member.redeem'];
    c.answers['member.status'] = ACTIVE;
    expect(await redeemElite({ api: c.api, eliteCode: 'EL-AAAA-BBBB-CCCC', syncCode: '', pending: c.pending, makeCode: () => 'NEW', stillHere: c.guard() })).toEqual({ ok: true, code: 'ABCD-EFGH-JKMN-PQRS', created: true });
  });

  it('a refused code is reported as before', async () => {
    const d = device();
    d.answers['member.redeem'] = { ok: false, status: 400, error: 'That doesn’t look like an Elite code.' };
    expect(await redeemElite({ api: d.api, eliteCode: 'nope', syncCode: '', pending: d.pending, makeCode: () => 'ABCD-EFGH-JKMN-PQRS', stillHere: d.guard() })).toEqual({ error: 'That doesn’t look like an Elite code.' });
  });
});
