import { describe, it, expect } from 'vitest';
import { ageProblem, MIN_AGE, analyticsUrl, clearDeviceText } from './privacy';

describe('age (item 9)', () => {
  it('refuses under 13 with a plain message, accepts 13 and over', () => {
    expect(MIN_AGE).toBe(13);
    for (const a of ['12', 12, '5', '0', '12.9', ' 9 ']) expect(ageProblem(a)).toBe('MacroForge is for ages 13 and over.');
    for (const a of ['13', 13, '17', '45', '13.0']) expect(ageProblem(a)).toBe('');
  });
  it('says nothing about an empty or unreadable field (the form asks for it)', () => {
    for (const a of ['', null, undefined, 'abc']) expect(ageProblem(a)).toBe('');
  });
});

// a key, code, address or token anywhere in what analytics would be handed
const leaks = (u: string) => /[?&#](k|code|email|token|admin)=/i.test(u);

describe('what Vercel Analytics records (item 8)', () => {
  it('CONTROL: without the filter the check sees the key, the code and the token', () => {
    for (const u of ['https://macroforge.club/?k=AbCdEf123_-x', 'https://macroforge.club/join?code=ABCD-EFGH-JKMN-PQRS', 'https://macroforge.club/#admin=secret-token'])
      expect(leaks(u)).toBe(true);
  });
  it('with the filter, none of them reaches analytics', () => {
    for (const u of ['https://macroforge.club/?k=AbCdEf123_-x', 'https://macroforge.club/join?code=ABCD-EFGH-JKMN-PQRS', 'https://macroforge.club/#admin=secret-token', 'https://macroforge.club/?utm_source=x&email=a%40b.co'])
      expect(leaks(analyticsUrl(u))).toBe(false);
  });
  it('drops the invite key, the admin fragment and anything not on the list', () => {
    expect(analyticsUrl('https://macroforge.club/?k=AbCdEf123_-x')).toBe('https://macroforge.club/');
    expect(analyticsUrl('https://macroforge.club/#admin=secret-token')).toBe('https://macroforge.club/');
    expect(analyticsUrl('https://macroforge.club/join?k=1&code=ABCD-EFGH-JKMN-PQRS&email=a%40b.co&utm_source=reddit'))
      .toBe('https://macroforge.club/join?utm_source=reddit');
  });
  it('keeps the page path and campaign tags', () => {
    expect(analyticsUrl('https://macroforge.club/join?utm_source=reddit&utm_medium=post&utm_campaign=dec&utm_term=t&utm_content=c'))
      .toBe('https://macroforge.club/join?utm_source=reddit&utm_medium=post&utm_campaign=dec&utm_term=t&utm_content=c');
    expect(analyticsUrl('https://macroforge.club/')).toBe('https://macroforge.club/');
  });
  it('a relative or broken address keeps only its path', () => {
    expect(analyticsUrl('/?k=abc#admin=x')).toBe('/');
    expect(analyticsUrl('')).toBe('');
  });
});

describe('the clear-device confirm text (item 1)', () => {
  it('a linked device is told only it is cleared and the synced copy is a separate step', () => {
    const t = clearDeviceText({ syncLinked: true, trainerOnDevice: false }).join(' ');
    expect(t).toMatch(/leaves sync first, so only this device is cleared/);
    expect(t).toMatch(/synced copy and your other devices keep everything/);
    // deleting the synced copy has to come first: a cleared device can't reach it
    expect(t).toMatch(/To delete the synced copy too, do that first/);
    expect(t).toMatch(/Once this device has left sync it can’t/);
    expect(t).not.toMatch(/everything on|erases everything/i);
  });
  it('an unlinked device is not told about sync; a trainer account is mentioned only when there is one', () => {
    const plain = clearDeviceText({ syncLinked: false, trainerOnDevice: false }).join(' ');
    expect(plain).not.toMatch(/sync/i);
    expect(plain).not.toMatch(/trainer/i);
    expect(plain).toMatch(/can’t be undone/);
    expect(clearDeviceText({ syncLinked: false, trainerOnDevice: true }).join(' ')).toMatch(/recovery key/);
  });
});
