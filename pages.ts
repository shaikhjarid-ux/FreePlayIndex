import { brand } from '../brand.js';
import { genArt } from '../shared/art.js';
import { icon } from '../shared/icons.js';
import {
  accessChip, artwork, buyPanel, esc, gameCard, gameHref, GIVEAWAY_TABS, homeOfferSections, offerBlock,
  offersForTab, offersGrid, platformLabel, platformRow, rail, section,
} from '../shared/render.js';
import { indexCatalogue, isLive, offerStatus } from '../shared/offers.js';
import { ACCESS_INFO, FILTER_PLATFORMS, PLATFORM_INFO, platformMatches, slugify } from '../shared/taxonomy.js';
import type { Catalogue, Game } from '../shared/types.js';
import type { PageMeta } from './layout.js';

const DAY = 86_400_000;

export function buildPages(c: Catalogue, now: number): PageMeta[] {
  const idx = indexCatalogue(c);
  const sourceName = (id: string) => c.sources.find((s) => s.id === id)?.name ?? id;
  const discoverable = c.games.filter(
    (g) => g.kind === 'game' && (g.access.length > 0 || (idx.offersByGame.get(g.id) ?? []).some((o) => isLive(offerStatus(o, now)))),
  );
  const offersOf = (g: Game) => idx.offersByGame.get(g.id) ?? [];
  const cards = (games: Game[], n = 12) => games.slice(0, n).map((g) => gameCard(g, offersOf(g), now));
  const pages: PageMeta[] = [];

  const genreCounts = new Map<string, { name: string; n: number }>();
  for (const g of discoverable) for (const name of g.genres) {
    const k = slugify(name);
    genreCounts.set(k, { name, n: (genreCounts.get(k)?.n ?? 0) + 1 });
  }
  const genres = [...genreCounts.entries()].sort((a, b) => b[1].n - a[1].n || a[1].name.localeCompare(b[1].name));
  const platformCount = (p: (typeof FILTER_PLATFORMS)[number]) =>
    discoverable.filter((g) => [...g.platforms.map((x) => x.platform), ...offersOf(g).filter((o) => isLive(offerStatus(o, now))).map((o) => o.platform)].some((h) => platformMatches(h, p))).length;

  /* ---------- home ---------- */
  const minAdded = c.games.reduce((m, g) => (g.addedAt < m ? g.addedAt : m), '9999');
  const recent = discoverable.filter((g) => g.addedAt > minAdded && now - Date.parse(g.addedAt) <= 14 * DAY).sort((a, b) => b.addedAt.localeCompare(a.addedAt));
  const always = discoverable.filter((g) => g.access.includes('free-to-play'));
  const browser = discoverable.filter((g) => g.access.includes('browser'));
  const multi = discoverable.filter((g) => g.gameplay.includes('multiplayer'));
  const oss = discoverable.filter((g) => g.access.includes('open-source'));

  const cat = (href: string, label: string, ic: string, count: string) =>
    `<li><a class="cat-tile" href="${href}"><span class="cat-tile__art">${genArt(label)}</span><span class="cat-tile__txt">${icon(ic, 22)}<strong>${esc(label)}</strong><span>${esc(count)}</span></span></a></li>`;
  const n = (k: number) => (k ? `${k} game${k === 1 ? '' : 's'}` : 'None yet');

  const homeBody = `<div class="container">
  <div id="offer-sections" data-live="home-offers">${homeOfferSections(c, idx, now)}</div>
  ${section('browse', 'Browse by type', '', `<ul class="cat-tiles">
    ${cat('/giveaways/#keep', 'Free to keep', 'gift', 'Claim before it ends')}
    ${cat('/giveaways/#weekend', 'Free weekends', 'clock', 'Play for a limited time')}
    ${cat('/discover/?access=free-to-play', 'Free to play', 'play', n(always.length))}
    ${cat('/discover/?access=browser', 'Browser games', 'web', n(browser.length))}
    ${cat('/discover/?access=open-source', 'Open-source', 'code', n(oss.length))}
    ${cat('/discover/?play=multiplayer', 'Multiplayer', 'users', n(multi.length))}
  </ul>`)}
  ${rail('recent', 'Recently added', 'New to the catalogue in the last two weeks.', cards(recent), { href: '/discover/?sort=added', label: 'See all' })}
  ${rail('always-free', 'Always free', 'No claim deadline. Optional purchases may exist.', cards(always), { href: '/discover/?access=free-to-play', label: 'Browse all' })}
  ${rail('browser', 'Free browser games', 'Play instantly in your browser.', cards(browser), { href: '/discover/?access=browser', label: 'Browse all' })}
  ${rail('multiplayer', 'Free multiplayer', 'Per the source, or implied by genre.', cards(multi), { href: '/discover/?play=multiplayer', label: 'Browse all' })}
  ${rail('open-source', 'Free and open-source', 'Public source code.', cards(oss), { href: '/discover/?access=open-source', label: 'Browse all' })}
  ${section('by-platform', 'Explore by platform', '', `<ul class="tiles">${FILTER_PLATFORMS.map((p) => {
      const k = platformCount(p);
      return `<li><a class="tile${k ? '' : ' is-empty'}" href="/discover/?platform=${p}">${icon(PLATFORM_INFO[p].group, 26)}<strong>${esc(platformLabel(p))}</strong><span class="muted">${k ? n(k) : 'No verified listings yet'}</span></a></li>`;
    }).join('')}</ul>`)}
  ${genres.length ? section('by-genre', 'Explore by genre', '', `<ul class="quick">${genres.slice(0, 18).map(([k, v]) => `<li><a href="/discover/?genre=${esc(k)}">${esc(v.name)} <span class="muted">${v.n}</span></a></li>`).join('')}</ul>`) : ''}
</div>`;
  pages.push({
    id: 'home', path: '/', title: brand.name, description: brand.description, body: homeBody,
    jsonLd: { '@context': 'https://schema.org', '@type': 'WebSite', name: brand.name, description: brand.description, potentialAction: { '@type': 'SearchAction', target: '/discover/?q={query}', 'query-input': 'required name=query' } },
  });

  /* ---------- discover ---------- */
  pages.push({
    id: 'discover', path: '/discover/', title: 'Discover free games',
    description: 'Search and filter free games by platform, genre, how they are free, and multiplayer support.',
    body: `<div class="container"><div id="discover-root" data-total="${discoverable.length}">
      <h1 class="page-title">Discover</h1>
      <div class="skeleton-grid" aria-hidden="true">${'<div class="skeleton"></div>'.repeat(6)}</div>
      <noscript><p class="empty">Search and filters need JavaScript. Browse by <a href="/platforms/">platform</a> or see <a href="/giveaways/">giveaways</a>.</p></noscript>
    </div></div>`,
  });

  /* ---------- giveaways ---------- */
  pages.push({
    id: 'giveaways', path: '/giveaways/', title: 'Free game giveaways',
    description: 'Active free-to-keep offers, free weekends and recently expired promotions, with clear end dates.',
    body: `<div class="container">
      <div class="page-head"><h1 class="page-title">Giveaways</h1><p class="muted">Temporary promotions only. Always check the end date and what you actually get.</p></div>
      <div id="giveaways-root" data-live="giveaways">
        <div class="tabs" role="tablist" aria-label="Giveaway filters">${GIVEAWAY_TABS.map((t, i) => `<a role="tab" class="tab" href="#${t.id}" data-tab="${t.id}" aria-selected="${i === 0}">${t.label}</a>`).join('')}</div>
        <div id="giveaways-list">${offersGrid(c, idx, 'active', now)}</div>
      </div>
    </div>`,
  });

  /* ---------- platforms ---------- */
  pages.push({
    id: 'platforms', path: '/platforms/', title: 'Browse by platform',
    description: 'Free games for Windows, macOS, Linux, PlayStation, Xbox, Nintendo, Android, iOS and browsers.',
    body: `<div class="container"><div class="page-head"><h1 class="page-title">Platforms</h1><p class="muted">Coverage depends on our data sources. Where we have no verified listings, we say so.</p></div>
      <ul class="tiles tiles--big">${FILTER_PLATFORMS.map((p) => {
        const k = platformCount(p);
        return `<li><a class="tile${k ? '' : ' is-empty'}" href="/discover/?platform=${p}">${icon(PLATFORM_INFO[p].group, 30)}<strong>${esc(platformLabel(p))}</strong><span class="muted">${k ? n(k) : 'No verified listings yet'}</span></a></li>`;
      }).join('')}</ul></div>`,
  });

  /* ---------- about ---------- */
  const defs = (Object.keys(ACCESS_INFO) as (keyof typeof ACCESS_INFO)[])
    .map((k) => `<div class="def">${accessChip(k)}<p>${esc(ACCESS_INFO[k].explain)}</p></div>`).join('');
  pages.push({
    id: 'about', path: '/about/', title: 'How "free" is classified',
    description: 'What each free-access label means, where our data comes from, and how we handle expired or unverified offers.',
    body: `<div class="container prose">
      <h1 class="page-title">How "free" is classified</h1>
      <p>Green labels are permanently free. Amber labels are temporary promotions and are never presented as permanently free.</p>
      <div class="defs">${defs}</div>
      <h2>Data and verification</h2>
      <ul>
        <li>Every listing records its source and a last-checked time. Missing information is left blank, never invented.</li>
        <li>Offer status is recalculated from the current time. An offer past its end date shows as expired even on an older page.</li>
        <li>An offer not re-confirmed by a source within 48 hours is shown as <em>unverified</em>.</li>
        <li>Some sources give a redirect link rather than the store's own URL. We label these links as such.</li>
        <li>"PC" means the source did not name an operating system; it is not assumed to be Windows.</li>
        <li>Multiplayer tags marked as derived come from the genre (for example MMORPG), not from the source's own data.</li>
        <li>Cover art with a coloured pattern and a large letter is generated by us because no official artwork is available.</li>
      </ul>
      <h2>Sources</h2>
      <ul>${c.sources.map((s) => `<li>${s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.name)}</a>` : esc(s.name)}${s.lastSuccessfulUpdate ? ` - last successful update ${esc(s.lastSuccessfulUpdate.slice(0, 16).replace('T', ' '))} UTC` : ' - no successful update yet'}${s.lastError ? ` <span class="muted">(last error: ${esc(s.lastError)})</span>` : ''}</li>`).join('')}</ul>
    </div>`,
  });

  /* ---------- offline + 404 ---------- */
  pages.push({
    id: 'offline', path: '/offline/', title: 'You are offline', noindex: true, description: 'You are offline.',
    body: `<div class="container prose center">
      <h1 class="page-title">You're offline</h1>
      <p>This page isn't saved on your device. <strong>Live game availability can't be refreshed while you're offline</strong>, so giveaways you saw earlier may have ended.</p>
      <p class="actions"><a class="btn btn--primary" href="/">Open saved home page</a> <a class="btn" href="/discover/">Open saved catalogue</a></p>
    </div>`,
  });
  pages.push({
    id: '404', path: '/404.html', title: 'Page not found', noindex: true, description: 'Page not found.',
    body: `<div class="container prose center"><h1 class="page-title">Page not found</h1><p>That page doesn't exist.</p><p class="actions"><a class="btn btn--primary" href="/discover/">Browse free games</a></p></div>`,
  });

  /* ---------- game pages ---------- */
  for (const g of c.games) {
    const offers = offersOf(g);
    const sameGenre = discoverable.filter((o) => o.id !== g.id && o.genres.some((x) => g.genres.includes(x)));
    const sources = [...new Set([...Object.values(g.fieldSources), ...g.platforms.map((p) => p.sourceId), ...offers.map((o) => o.sourceId)])].filter((s) => s !== 'derived:genre');
    const platTable = g.platforms.length
      ? `<div class="table-wrap"><table class="table"><thead><tr><th>Platform</th><th>Store</th><th>How it's free</th><th>Checked</th><th>Link</th></tr></thead><tbody>${g.platforms.map((p) => platformRow(p, sourceName, now)).join('')}</tbody></table></div>`
      : '<p class="muted">No permanent platform listings. See promotions above.</p>';
    const body = `<div class="gh">${artwork(g, 'gh__bg')}<div class="gh__fade"></div>
      <div class="container gh__in">
        <nav class="crumbs" aria-label="Breadcrumb"><a href="/discover/">Discover</a> <span aria-hidden="true">/</span> <span>${esc(g.title)}</span></nav>
        <div class="chips">${g.access.map(accessChip).join('')}${g.isFixture ? '<span class="chip chip--status">Development fixture</span>' : ''}</div>
        <h1>${esc(g.title)}</h1>
        <p class="muted">${esc([g.developer, g.genres.slice(0, 2).join(' · ')].filter(Boolean).join(' · ') || 'Details not provided by source')}</p>
      </div></div>
    <div class="container game">
      <div class="game__grid">
        <div class="game__main">
          <section><h2>About</h2>${g.description ? `<p>${esc(g.description)}</p>` : '<p class="muted">No description provided by our sources.</p>'}</section>
          ${g.screenshots.length ? `<section><h2>Screenshots</h2><div class="shots">${g.screenshots.map((u) => `<img src="${esc(u)}" alt="${esc(g.title)} screenshot" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-art>`).join('')}</div><p class="muted small">Images from ${esc(sourceName(g.fieldSources.screenshots ?? 'steam'))}, hotlinked; they belong to their owners.</p></section>` : ''}
          <section id="game-offers" data-live="game-offers" data-game-id="${esc(g.id)}"><h2>Current promotions</h2>${offerBlock(g, offers, now, sourceName) || '<p class="muted">No promotions recorded for this game.</p>'}</section>
          <section><h2>Where to play</h2>${platTable}</section>
          ${g.systemRequirements ? `<section><h2>System requirements</h2><div class="reqs">${(['minimum', 'recommended'] as const).filter((k) => g.systemRequirements![k]).map((k) => `<div><h3>${k === 'minimum' ? 'Minimum' : 'Recommended'}</h3><pre>${esc(g.systemRequirements![k]!)}</pre></div>`).join('')}</div><p class="muted small">PC requirements as stated by ${esc(sourceName(g.fieldSources.systemRequirements ?? 'steam'))}.</p></section>` : ''}
          <section><h2>How we know</h2><p class="muted small">Sources: ${sources.map((s) => esc(sourceName(s))).join(', ') || 'none'}. Page built ${esc(new Date(now).toISOString().slice(0, 16).replace('T', ' '))} UTC; promotions above are re-checked against the clock when you open this page.</p></section>
        </div>
        <aside class="game__side"><div data-live="game-buy" data-game-id="${esc(g.id)}">${buyPanel(g, offers, now, sourceName)}</div></aside>
      </div>
      ${sameGenre.length ? rail('related', `More ${g.genres[0] ?? 'free'} games`, '', cards(sameGenre, 8)) : ''}
    </div>`;
    const free = g.access.includes('free-to-play') || g.access.includes('browser') || g.access.includes('open-source');
    pages.push({
      id: 'game', path: gameHref(g), title: `${g.title} - free to play?`,
      description: g.description ?? `${g.title}: how it is free, which platforms it is on, and whether it is currently available.`,
      body, noindex: !!g.isFixture,
      jsonLd: free ? {
        '@context': 'https://schema.org', '@type': 'VideoGame', name: g.title, description: g.description ?? undefined,
        genre: g.genres, applicationCategory: 'Game',
        gamePlatform: [...new Set(g.platforms.map((p) => platformLabel(p.platform)))],
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
      } : undefined,
    });
  }
  return pages;
}
