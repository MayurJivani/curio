// Full sale through the real UI: host on desktop, a phone and a tablet seat, plus the table display on a TV.
// Bots click whatever their seat may do until the final results, then the host calls another sale.
// Usage: npm run e2e  (CHROME=/path/to/chrome when the bundled revision is not installed)
import { chromium, type Page } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const PORT = 20000 + Math.floor(Math.random() * 20000), BASE = `http://localhost:${PORT}`, SHOTS = 'e2e/shots';
mkdirSync(SHOTS, { recursive: true });
const server = spawn('node_modules/.bin/tsx', ['server/index.ts'], { env: { ...process.env, PORT: String(PORT), DATA_DIR: mkdtempSync(join(tmpdir(), 'curio-e2e-')) }, stdio: 'inherit', detached: true });
await new Promise(r => setTimeout(r, 2000));

const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--disable-gpu'] });
const errors: string[] = [];
const VIEWS = {
  desktop: { viewport: { width: 1280, height: 800 } },
  phone: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
  tablet: { viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true },
  tv: { viewport: { width: 1920, height: 1080 } },
};
const open = async (view: keyof typeof VIEWS) => {
  const p = await (await browser.newContext({ ...VIEWS[view], reducedMotion: 'reduce' })).newPage();
  p.on('pageerror', e => errors.push(`${view}: ${e}`));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`${view}: ${m.text()}`); });
  return p;
};
const seen = new Set<string>();
const shot = async (p: Page, name: string) => {
  if (seen.has(name)) return;
  seen.add(name);
  await p.waitForTimeout(700);
  await p.screenshot({ path: `${SHOTS}/${name}.png` });
  const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  if (over > 1) overflow.push(`${name}: ${over}px wider than the screen`);
  // the landing page is a long read; the lobby and the game must fit
  if (/^[0-4]\d-/.test(name) && !name.startsWith('01-')) for (const s of await scrollers(p)) overflow.push(`${name}: scrolls ${s}`);
};
// In the game nothing may scroll vertically: not the page, not a panel. Only the hand strip pans sideways.
const scrollers = (p: Page) => p.evaluate(() => {
  const out: string[] = [];
  const doc = document.scrollingElement!;
  if (doc.scrollHeight > innerHeight + 1) out.push(`page by ${doc.scrollHeight - innerHeight}px`);
  for (const el of document.querySelectorAll<HTMLElement>('*')) {
    const st = getComputedStyle(el);
    if (/(auto|scroll)/.test(st.overflowY) && el.scrollHeight > el.clientHeight + 1) out.push(`<${el.tagName.toLowerCase()} ${el.getAttribute('aria-label') ?? el.className.slice(0, 40)}> by ${el.scrollHeight - el.clientHeight}px`);
  }
  return out;
});
const overflow: string[] = [];
const visible = (p: Page, name: string | RegExp) => p.getByRole('button', { name, exact: typeof name === 'string' }).first();
// Real clicks catch layout bugs (a nav or tray covering a control); log the blocker and carry on.
const blocked: string[] = [];
async function click(p: Page, view: string, name: string | RegExp) {
  const b = visible(p, name);
  try { await b.click({ timeout: 2500 }); }
  catch (e) {
    const msg = String((e as Error).message);
    const why = msg.match(/<[^>]+> (?:from <[^>]+> subtree )?intercepts pointer events/)?.[0] ?? msg.split('\n').filter(l => /-\s/.test(l)).at(-1)?.trim() ?? msg.split('\n')[0];
    blocked.push(`${view} "${name}": ${why}`);
    await b.evaluate((el: HTMLElement) => el.click()).catch(() => {});
  }
}
const has = (p: Page, name: string | RegExp) => visible(p, name).isVisible().catch(() => false);
const rnd = (n: number) => Math.floor(Math.random() * n);

let code = '';
try {
  const host = await open('desktop');
  await host.goto(BASE);
  await host.getByText('Good taste. Terrible investments.').waitFor();
  await host.waitForTimeout(1500);
  await shot(host, '01-landing-desktop');
  assert.equal(await host.getByText('The museum image did not load').count(), 0, 'landing has a broken painting');
  await host.getByPlaceholder('e.g. Peggy').fill('Iris');
  await click(host, 'desktop', /Open the saleroom/);
  await host.waitForURL(/\/r\/[A-Z]{4}$/);
  code = host.url().slice(-4);

  const seats: [Page, string][] = [[host, 'desktop']];
  for (const [view, name] of [['phone', 'June'], ['tablet', 'Tomas']] as const) {
    const p = await open(view);
    if (view === 'phone') { await p.goto(BASE); await p.waitForTimeout(1500); await shot(p, '01-landing-phone'); }
    await p.goto(`${BASE}/r/${code}`);
    await p.getByLabel('Your name').fill(name);
    await click(p, view, /Take a seat/);
    await p.getByText('Dealers present').waitFor();
    seats.push([p, view]);
  }
  await shot(seats[1][0], '02-lobby-phone');
  await shot(host, '02-lobby-desktop');
  await click(host, 'desktop', /Open the sale/);
  const tv = await open('tv');
  await tv.goto(`${BASE}/r/${code}/table`);

  // One pass: every seat does at most one thing it is allowed to do.
  const step = async (p: Page, view: string): Promise<boolean> => {
    const tag = async (n: string) => { await shot(p, `${n}-${view}`); };
    // painter names on hand cards must show in full, never clipped or ellipsised
    const clipped = await p.getByRole('list', { name: 'Paintings in your hand' }).locator('button span.font-semibold')
      .evaluateAll(els => els.filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent));
    if (clipped.length && !seen.has(`clip-${view}`)) { seen.add(`clip-${view}`); overflow.push(`${view}: painter name clipped: ${clipped[0]}`); }
    // every control in the lot column must be on top at its centre, not hidden under the hand or a banner
    const covered = await p.evaluate(() => [...document.querySelectorAll<HTMLElement>('section button')].filter(b => {
      const r = b.getBoundingClientRect();
      if (!r.width || !r.height) return false;
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return !top || !(b === top || b.contains(top));
    }).map(b => b.textContent?.trim() || b.getAttribute('aria-label')));
    if (covered.length && !seen.has(`cover-${view}`)) { seen.add(`cover-${view}`); await p.screenshot({ path: `${SHOTS}/96-covered-${view}.png` }); overflow.push(`${view}: covered ${covered.join(', ')}`); }
    if (await has(p, /^Open round/)) { await tag('20-round-results'); await click(p, view, /^Open round/); return true; }
    if (await has(p, 'See the table')) { await tag('20-round-results'); await click(p, view, 'See the table'); return true; }
    if (await p.getByText('Your lot. Choose a painting to offer.').isVisible()) {
      await tag('10-your-lot');
      const cards = p.getByRole('list', { name: 'Paintings in your hand' }).getByRole('button');
      await cards.nth(rnd(await cards.count())).click({ timeout: 2500 }).catch(e => blocked.push(`${view} hand card: ${String(e.message).split('\n')[0]}`));
      await tag('11-card-picked');
      if (await has(p, /^Offer/)) await click(p, view, /^Offer/);
      return true;
    }
    if (await has(p, 'Decline')) {
      await tag('12-double');
      const match = p.getByRole('list', { name: 'Paintings in your hand' }).locator('button:not([style*="opacity: 0.45"])');
      if (rnd(2) && await match.count()) {
        await match.first().click().catch(() => {});
        if (await has(p, 'Add to the lot')) { await click(p, view, 'Add to the lot'); return true; }
        await p.keyboard.press('Escape'); // not a match: the tap opened its catalogue entry
        await p.waitForTimeout(300);
      }
      await click(p, view, 'Decline');
      return true;
    }
    if (await has(p, /^Ask \$/)) { await tag('13-fixed-ask'); await click(p, view, /^Ask \$/); return true; }
    if (await has(p, /^Buy for/)) { await tag('14-fixed-buy'); await click(p, view, rnd(3) ? 'Pass' : /^Buy for/); return true; }
    if (await has(p, /^Seal my bid/)) {
      await tag('15-sealed');
      if (rnd(2)) await click(p, view, '+5k');
      await click(p, view, /^Seal my bid/);
      return true;
    }
    if (await has(p, /^Bid \$/)) {
      await tag('16-bidding');
      const out = await has(p, 'I’m out') ? 'I’m out' : await has(p, 'Pass') ? 'Pass' : null;
      if (out && rnd(3)) await click(p, view, out);
      else if (await visible(p, /^Bid \$/).isEnabled()) await click(p, view, /^Bid \$/);
      else if (out) await click(p, view, out);
      else return false;
      return true;
    }
    return false;
  };

  let idle = 0, moves = 0;
  while (!(await host.getByText('Another sale').isVisible())) {
    let acted = false;
    for (const [p, view] of seats) {
      await p.keyboard.press('Escape'); // a stray tap on a painting opens its catalogue entry
      if (await step(p, view)) { acted = true; moves++; await p.waitForTimeout(150); }
      const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      if (over > 1 && !seen.has(`wide-${view}`)) { seen.add(`wide-${view}`); await p.screenshot({ path: `${SHOTS}/98-wide-${view}.png` }); overflow.push(`${view} move ${moves}: ${over}px wider than the screen`); }
      const tall = await scrollers(p);
      if (tall.length && !seen.has(`tall-${view}`)) { seen.add(`tall-${view}`); await p.screenshot({ path: `${SHOTS}/97-tall-${view}.png` }); overflow.push(`${view} move ${moves}: scrolls ${tall.join(', ')}`); }
    }
    if (moves === 6) for (const [p, view] of seats) await shot(p, `30-midgame-${view}`);
    if (moves === 6) await shot(tv, '30-midgame-tv');
    if (moves >= 12 && !seen.has('hurried')) {
      // let the clock run down once: the last-ten-seconds warning must show to whoever is on the hook
      seen.add('hurried');
      const warn = (p: Page) => p.getByRole('status').filter({ hasText: /now|Going/ });
      await Promise.any(seats.map(([p]) => warn(p).waitFor({ timeout: 90_000 })));
      await host.waitForTimeout(5200); // into the red last five seconds
      for (const [p, view] of seats) await shot(p, `17-hurry-${view}`);
    }
    idle = acted ? 0 : idle + 1;
    if (idle > 60) {
      for (const [p, view] of seats) await p.screenshot({ path: `${SHOTS}/99-stuck-${view}.png` });
      throw new Error('no seat could act for 60 passes');
    }
    if (moves > 900) throw new Error('game did not finish in 900 moves');
    if (!acted) await host.waitForTimeout(200);
  }
  await host.waitForTimeout(1500);
  for (const [p, view] of seats) {
    await shot(p, `40-final-${view}`);
    assert.equal(await p.getByText('The museum image did not load').count(), 0, `${view} shows a broken painting`);
  }
  await shot(tv, '40-final-tv');

  await click(host, 'desktop', 'Another sale');
  await host.getByText('Dealers present').waitFor();
  await seats[1][0].getByText('Dealers present').waitFor();
  console.log(`moves ${moves}; blocked clicks ${blocked.length}`);
  blocked.forEach(b => console.log('  blocked', b));
  assert.deepEqual(errors, []);
  assert.deepEqual(overflow, []);
  console.log(`E2E PASS room ${code}`);
} catch (e) {
  console.error('E2E FAIL', e, errors, blocked);
  process.exitCode = 1;
} finally {
  await browser.close();
  process.kill(-server.pid!); // tsx forks node; kill the group
}
