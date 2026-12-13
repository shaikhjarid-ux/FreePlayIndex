/** End-to-end checks in real Chrome: desktop, mobile, installed-PWA signals, offline, time travel. */
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from 'playwright';
import { startServer } from './serve.js';

const SHOTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../e2e-shots');
await mkdir(SHOTS, { recursive: true });
const PORT = 4199;
const BASE = `http://localhost:${PORT}`;
const server = await startServer(PORT);

let failures = 0;
const check = (ok: boolean, label: string, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && extra ? `  -> ${extra}` : ''}`);
  if (!ok) failures++;
};

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const errors: string[] = [];
const watch = (page: Page, tag: string) => {
  page.on('pageerror', (e) => errors.push(`${tag} pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/example\.invalid|Failed to load resource/.test(m.text())) errors.push(`${tag} console: ${m.text()}`); });
};
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/* ---------------- desktop ---------------- */
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  watch(page, 'desktop');

  await page.goto(BASE + '/');
  await page.waitForSelector('.feat .slide.is-active');
  check(await page.locator('.brand .wm').first().isVisible(), 'brand: wordmark visible');
  check((await page.locator('.feat .slide').count()) >= 3, 'home: featured carousel has slides');
  check(!(await page.locator('.lead, .hero').count()), 'home: no description block, motto only in footer/meta');
  const first = await page.locator('.feat .slide.is-active .slide__title').innerText();
  const expected = (await page.locator('.feat .fl .fl__t').nth(1).innerText()).trim();
  await page.click('.feat .fl >> nth=1');
  await page.waitForFunction((t) => document.querySelector('.feat .slide.is-active .slide__title')?.textContent?.trim() === t, expected);
  check(first.trim() !== expected, 'carousel: clicking a thumbnail activates that slide', `${first} -> ${expected}`);
  check((await page.locator('.feat .fl.is-active').count()) === 1 && (await page.locator('.feat .fl.is-active .fl__t').innerText()).trim() === expected, 'carousel: exactly one active thumbnail, matching the slide');
  const rail = page.locator('#always-free .rail');
  const before = await rail.evaluate((e) => e.scrollLeft);
  await page.click('#always-free [data-rail="1"]');
  await page.waitForTimeout(700);
  check((await rail.evaluate((e) => e.scrollLeft)) > before, 'rail: arrow scrolls the shelf');
  check(await page.locator('#always-free [data-rail="-1"]').isEnabled(), 'rail: back arrow enables after scrolling');
  check(await page.locator('.banner--dev').isVisible(), 'home: fixture data banner visible');
  await page.waitForSelector('#right-now .card');
  check((await page.locator('#right-now .card').count()) > 0, 'home: "Free right now" shows offers');
  check(await page.locator('#by-platform .tile').count() === 9, 'home: 9 platform tiles');
  check((await page.locator('.tile.is-empty').count()) > 0, 'home: empty platforms say "No verified listings yet"');
  check((await overflow(page)) <= 0, 'home: no horizontal overflow (desktop)');
  await page.screenshot({ path: `${SHOTS}/desktop-home.png`, fullPage: false });

  // header search -> discover
  await page.fill('#hq', 'dot');
  await page.waitForSelector('#ta [role=option]');
  check((await page.locator('#ta [role=option]').first().innerText()).includes('Dota 2'), 'suggest: typing shows live suggestions');
  await page.press('#hq', 'ArrowDown');
  check((await page.locator('#ta [role=option][aria-selected=true]').count()) === 1, 'suggest: arrow keys select an item');
  await page.press('#hq', 'Escape');
  check(await page.locator('#ta').isHidden(), 'suggest: Escape closes');
  await page.fill('#hq', 'dota');
  await page.press('#hq', 'Enter');
  await page.waitForURL(/\/discover\/\?q=dota/);
  await page.waitForSelector('#results .card');
  check((await page.locator('#results .card').count()) === 1, 'search: "dota" -> exactly 1 result');
  await page.fill('#dq', 'dotta');
  await page.waitForTimeout(300);
  check((await page.locator('#results .card').count()) === 1, 'search: typo "dotta" still finds Dota 2');
  await page.fill('#dq', 'racing');
  await page.waitForTimeout(300);
  check((await page.locator('#results .card__title').first().innerText()) === 'SuperTuxKart', 'search: genre "racing" -> SuperTuxKart');
  await page.fill('#dq', 'zzzzqqq');
  await page.waitForTimeout(300);
  check(await page.locator('.empty').isVisible(), 'search: empty state for no match');
  await page.fill('#dq', '');
  await page.waitForTimeout(300);

  // filters
  await page.check('input[name=access][value=open-source]');
  await page.waitForTimeout(150);
  check((await page.locator('#results .card').count()) === 3, 'filter: open-source -> 3 games');
  check(page.url().includes('access=open-source'), 'filter: state is in the URL');
  await page.uncheck('input[name=access][value=open-source]');
  await page.check('input[name=platform][value=browser]');
  await page.waitForTimeout(150);
  const titles = await page.locator('#results .card__title').allInnerTexts();
  check(titles.includes('Sample Browser Puzzle') && titles.includes('Sample Quest'), 'filter: browser platform', titles.join(','));
  check((await page.locator('input[name=platform][value=ios]').isDisabled()), 'filter: platforms with no data are disabled, not faked');
  await page.click('#active [data-rm=platform]');
  await page.waitForTimeout(150);
  check((await page.locator('#active .chip').count()) === 0, 'filter: removable chip clears filter');
  check(!(await page.locator('#results .card__title').allInnerTexts()).some((t) => /Expired|Pack|Beta/.test(t)), 'catalogue: expired-only games and add-ons are not listed as free games');
  await page.screenshot({ path: `${SHOTS}/desktop-discover.png` });

  // giveaways
  await page.goto(BASE + '/giveaways/');
  await page.waitForSelector('#giveaways-list .card');
  const tabText = await page.locator('.tab').allInnerTexts();
  check(tabText.some((t) => /Free weekends\s*1/.test(t)), 'giveaways: free weekend counted', tabText.join('|'));
  const tab = async (id: string) => { await page.click(`[data-tab=${id}]`); await page.waitForSelector(`[data-tab=${id}][aria-selected=true]`); };
  await tab('expired');
  check((await page.locator('#giveaways-list .card.is-expired').count()) === 1, 'giveaways: recently-expired tab shows the expired offer');
  await tab('other');
  const other = await page.locator('#giveaways-list .card').allInnerTexts();
  check(other.length === 2 && other.some((t) => /End date not provided by source/.test(t)), 'giveaways: add-ons separated; unknown end date stated, no fake countdown');
  await tab('active');
  const activeText = (await page.locator('#giveaways-list').innerText());
  check(!/Fixture Beta|Starter Loot/.test(activeText), 'giveaways: beta/items are NOT mixed into full-game list');
  await page.screenshot({ path: `${SHOTS}/desktop-giveaways.png` });

  // game page
  await page.goto(BASE + '/games/sample-quest/');
  await page.waitForSelector('#game-offers .offer');
  check((await page.locator('#game-offers .offer').count()) === 2, 'game: two store-specific offers on one de-duplicated game');
  check((await page.locator('.chip--temp').count()) >= 2 && (await page.locator('.chip--perm').count()) >= 1, 'game: temporary vs permanent labels both present and distinct');
  check(/redirects to the store/.test(await page.locator('#game-offers').innerText()), 'game: redirect links are labelled honestly');
  await page.screenshot({ path: `${SHOTS}/desktop-game.png`, fullPage: true });
  check(await page.locator('.buy__free').first().innerText() === 'FREE' && /Get the game/.test(await page.locator('.buy').innerText()), 'game: buy panel says FREE + real CTA for permanently free game');
  await page.goto(BASE + '/games/sample-expired-game/');
  await page.waitForSelector('.buy');
  const exp = await page.locator('.buy').innerText();
  check(/NOT FREE RIGHT NOW/.test(exp) && !/Claim|Get the game|Play free/.test(exp), 'game: expired-only game says NOT FREE and offers no claim button', exp.slice(0, 80));
  await page.goto(BASE + '/games/sample-open-ended/');
  await page.waitForSelector('.buy');
  const oe = await page.locator('.buy').innerText();
  check(/FREE NOW/.test(oe) && /Claim now/.test(oe) && /End date not provided by source/.test(oe), 'game: promo-only game shows FREE NOW + Claim + honest unknown end date', oe.slice(0, 120));
  await page.goto(BASE + '/games/dota-2/');
  check(/Never verified|Unverified|Checked/.test(await page.locator('.table').innerText()), 'game: availability / last-checked column present');
  check((await page.locator('script[type="application/ld+json"]').count()) === 1, 'game: structured data present');
  check((await page.locator('meta[name=robots][content=noindex]').count()) === 1, 'game: fixture pages are noindex');

  // time travel: 10 days later nothing may look current
  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const late = await ctx2.newPage();
  watch(late, 'timetravel');
  await late.clock.install({ time: Date.now() + 10 * 86_400_000 });
  await late.goto(BASE + '/');
  await late.waitForSelector('#offer-sections');
  await late.waitForTimeout(500);
  const home = await late.locator('#offer-sections').innerText();
  check(/No active giveaways/.test(home) && (await late.locator('#right-now .card').count()) === 0 && (await late.locator('.kick--temp').count()) === 0, 'stale: 10 days later home shows NO current giveaways or "Free now" labels', home.slice(0, 120));
  check(await late.locator('#status-banner .banner--warn').isVisible(), 'stale: out-of-date banner shown');
  await late.goto(BASE + '/giveaways/');
  await late.waitForSelector('#giveaways-list');
  await late.waitForTimeout(300);
  const lateTxt = await late.locator('#giveaways-list').innerText();
  check(!/\d+[hd] left/.test(lateTxt), 'stale: no countdowns remain on expired/unverified offers', lateTxt.slice(0, 160));
  await ctx2.close();
  await ctx.close();
}

/* ---------------- mobile + PWA + offline ---------------- */
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  watch(page, 'mobile');
  await page.goto(BASE + '/');
  await page.waitForSelector('#right-now .card');
  check((await overflow(page)) <= 0, 'mobile: home has no horizontal overflow');
  check(await page.locator('.bottom-nav').isVisible(), 'mobile: bottom app navigation visible');
  check(!(await page.locator('.nav').isVisible()), 'mobile: desktop nav hidden');
  await page.screenshot({ path: `${SHOTS}/mobile-home.png` });

  await page.goto(BASE + '/discover/');
  await page.waitForSelector('#results .card');
  check((await overflow(page)) <= 0, 'mobile: discover has no horizontal overflow');
  check(!(await page.locator('#filters').isVisible()), 'mobile: filter sheet closed by default');
  await page.tap('#open-filters');
  await page.waitForTimeout(350);
  check(await page.locator('#filters').isVisible(), 'mobile: filter sheet opens');
  await page.screenshot({ path: `${SHOTS}/mobile-filters.png` });
  await page.tap('label.check:has(input[value=linux])');
  const applyTxt = await page.locator('#apply').innerText();
  check(/Show 3 games/.test(applyTxt), 'mobile: apply button shows live result count', applyTxt);
  await page.tap('#apply');
  await page.waitForTimeout(350);
  check(!(await page.locator('#filters').isVisible()), 'mobile: sheet closes');
  await page.screenshot({ path: `${SHOTS}/mobile-discover.png` });

  await page.goto(BASE + '/giveaways/');
  await page.waitForSelector('#giveaways-list .card');
  check((await overflow(page)) <= 0, 'mobile: giveaways has no horizontal overflow');
  await page.goto(BASE + '/games/sample-quest/');
  await page.waitForSelector('.buy');
  check((await overflow(page)) <= 0, 'mobile: game page has no horizontal overflow');
  const r = await page.locator('.buy').boundingBox();
  check(!!r && r.x >= 0 && r.x + r.width <= 390, 'mobile: buy panel fits the screen', JSON.stringify(r));
  await page.goto(BASE + '/giveaways/');
  await page.waitForSelector('#giveaways-list .card');
  await page.screenshot({ path: `${SHOTS}/mobile-giveaways.png` });

  // PWA
  const manifestRes = await page.request.get(BASE + '/manifest.webmanifest');
  const m = await manifestRes.json();
  check(m.display === 'standalone' && m.name === 'FreePlayIndex' && m.short_name && m.start_url && m.theme_color && m.background_color, 'pwa: manifest core fields');
  check(m.icons.some((i: { purpose: string; sizes: string }) => i.purpose === 'maskable' && i.sizes === '512x512') && m.icons.some((i: { sizes: string; purpose: string }) => i.sizes === '192x192'), 'pwa: 192 + maskable 512 icons declared');
  for (const i of m.icons as { src: string }[]) check((await page.request.get(BASE + i.src)).ok(), `pwa: icon reachable ${i.src}`);
  await page.evaluate(() => navigator.serviceWorker.ready);
  const swState = await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state);
  check(swState === 'activated', 'pwa: service worker activated', String(swState));
  await page.reload(); // now controlled by the SW
  await page.evaluate(() => navigator.serviceWorker.ready);

  // warm the pages we expect to work offline
  for (const p of ['/', '/discover/', '/giveaways/', '/games/dota-2/']) { await page.goto(BASE + p); await page.waitForLoadState('networkidle'); }
  const cached = await page.evaluate(async () => (await Promise.all((await caches.keys()).map(async (k) => (await (await caches.open(k)).keys()).map((r) => new URL(r.url).pathname)))).flat());
  check(['/', '/discover/', '/offline/', '/data/catalogue.json'].every((u) => cached.includes(u)), 'pwa: app shell + catalogue precached', cached.join(','));

  // OFFLINE
  await ctx.setOffline(true);
  await page.goto(BASE + '/giveaways/');
  await page.waitForSelector('#giveaways-list');
  await page.waitForSelector('#status-banner .banner--warn');
  const banner = await page.locator('#status-banner').innerText();
  check(/can't be refreshed/i.test(banner), 'offline: clear "cannot be refreshed" notice', banner);
  check(/saved/i.test(banner), 'offline: data identified as saved, not live');
  await page.goto(BASE + '/discover/');
  await page.waitForSelector('#results .card');
  check((await page.locator('#results .card').count()) > 5, 'offline: catalogue search works from saved data');
  await page.goto(BASE + '/games/dota-2/');
  check(/Dota 2/.test(await page.locator('h1').innerText()), 'offline: previously visited game page opens');
  await page.goto(BASE + '/games/warframe/');
  check(/offline/i.test(await page.locator('h1').innerText()), 'offline: unvisited page falls back to offline page', await page.locator('h1').innerText());
  await page.screenshot({ path: `${SHOTS}/mobile-offline.png` });
  await ctx.setOffline(false);
  await ctx.close();
}

check(errors.length === 0, 'no console/page errors across runs', errors.slice(0, 5).join(' | '));
await browser.close();
server.close();
console.log(failures ? `\n${failures} FAILED` : '\nALL E2E CHECKS PASSED');
process.exit(failures ? 1 : 0);
