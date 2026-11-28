import { DURATIONS, GENRES, MOODS, USE_CASES, genreName, moodName, useCaseName } from "../shared/taxonomy.js";
import type { TrackView } from "../catalog/search.js";

export interface PageMeta {
  title: string;
  description: string;
  path: string;
  image?: string;
  type?: "website" | "music.song";
}

export function layout(meta: PageMeta, body: string, siteName: string, origin: string): string {
  const url = `${origin}${meta.path}`;
  const image = meta.image ?? `${origin}/og-default.svg`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(meta.title)}</title>
  <meta name="description" content="${escapeHtml(meta.description)}">
  <link rel="canonical" href="${escapeHtml(url)}">
  <meta property="og:title" content="${escapeHtml(meta.title)}">
  <meta property="og:description" content="${escapeHtml(meta.description)}">
  <meta property="og:type" content="${meta.type ?? "website"}">
  <meta property="og:url" content="${escapeHtml(url)}">
  <meta property="og:image" content="${escapeHtml(image)}">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/styles.css">
</head>
<body>
  <a class="skip" href="#content">Skip to music</a>
  <header class="top">
    <a class="mark" href="/">${markSvg()} <span>${escapeHtml(siteName)}</span></a>
    <form class="search" action="/search" method="get" role="search">
      <label class="sr" for="q">Search music</label>
      <input id="q" name="q" type="search" placeholder="Happy music for a travel vlog" autocomplete="off">
    </form>
    <nav class="nav">
      <a href="/moods">Moods</a>
      <a href="/genres">Genres</a>
      <a href="/uses">Uses</a>
      <a href="/collections">Collections</a>
    </nav>
  </header>
  <main id="content">${body}</main>
  <footer class="colophon">
    <p>${escapeHtml(siteName)} is open-source discovery software. Track licenses are printed on each track page. Seed tracks are CC0. Generated tracks follow the provider terms in force when they were made.</p>
    <p><a href="/about">About and licenses</a> · <a href="/admin">Library desk</a></p>
  </footer>
  <div id="player" class="player" hidden>
    <button type="button" id="player-toggle" aria-label="Play">Play</button>
    <div class="player-meta">
      <strong id="player-title"></strong>
      <span id="player-sub"></span>
    </div>
    <input id="player-seek" type="range" min="0" max="1000" value="0" aria-label="Seek">
    <span id="player-time">0:00</span>
    <input id="player-volume" type="range" min="0" max="1" step="0.01" value="0.9" aria-label="Volume">
    <a id="player-page" href="/">Track</a>
  </div>
  <script src="/player.js" defer></script>
</body>
</html>`;
}

export function homePage(input: {
  trending: TrackView[];
  recent: TrackView[];
  downloads: TrackView[];
  collections: Array<{ slug: string; title: string; description: string; count: number }>;
}): string {
  return `
  <section class="hero">
    <p class="kicker">Background music, with the license on the page</p>
    <h1>Find a bed that can sit under a voice.</h1>
    <p class="lede">Northroom is a catalogue for creators who need instrumental music with a real beginning, a usable middle, and an ending that does not step on the last line. Search by the film you are making.</p>
    <form class="hero-search" action="/search" method="get">
      <label class="sr" for="hero-q">Search</label>
      <input id="hero-q" name="q" type="search" placeholder="Emotional piano for a storytelling video">
      <button type="submit">Search</button>
    </form>
  </section>
  <section>
    <div class="section-head"><h2>Browse by mood</h2><a href="/moods">All moods</a></div>
    <div class="chips">${MOODS.map((mood) => `<a class="chip" href="/mood/${mood.slug}">${escapeHtml(mood.name)}</a>`).join("")}</div>
  </section>
  <section>
    <div class="section-head"><h2>Browse by genre</h2><a href="/genres">All genres</a></div>
    <div class="chips">${GENRES.map((genre) => `<a class="chip" href="/genre/${genre.slug}">${escapeHtml(genre.name)}</a>`).join("")}</div>
  </section>
  <section>
    <div class="section-head"><h2>Browse by use</h2><a href="/uses">All uses</a></div>
    <div class="chips">${USE_CASES.map((item) => `<a class="chip" href="/use/${item.slug}">${escapeHtml(item.name)}</a>`).join("")}</div>
  </section>
  ${rail("Trending", input.trending)}
  ${rail("Recently added", input.recent)}
  ${rail("Popular downloads", input.downloads)}
  <section>
    <div class="section-head"><h2>Collections</h2><a href="/collections">All collections</a></div>
    <div class="collection-grid">
      ${input.collections.map((item) => `<a class="collection-card" href="/c/${item.slug}"><strong>${escapeHtml(item.title)}</strong><span>${escapeHtml(item.description)}</span><em>${item.count} tracks</em></a>`).join("")}
    </div>
  </section>`;
}

export function trackCard(track: TrackView, origin: string): string {
  const cover = track.coverKey ? `${origin}/media/${encodePath(track.coverKey)}` : "/og-default.svg";
  const tags = [...track.moods.slice(0, 1).map(moodName), ...track.genres.slice(0, 1).map(genreName)];
  return `<article class="card">
    <a class="cover" href="/t/${track.slug}"><img src="${escapeHtml(cover)}" alt=""></a>
    <div class="card-body">
      <h3><a href="/t/${track.slug}">${escapeHtml(track.title)}</a></h3>
      <p class="tags">${tags.map((tag) => `<span>${escapeHtml(tag)}</span>`).join("")}</p>
      <p class="facts">${formatDuration(track.durationSeconds)}${track.bpm ? ` · ${track.bpm} BPM` : ""} · ${escapeHtml(track.vocals)}</p>
      <div class="actions">
        <button type="button" data-play="${track.slug}" data-title="${escapeHtml(track.title)}" data-src="/api/tracks/${track.slug}/audio">Play</button>
        <a href="/api/tracks/${track.slug}/download">Download</a>
      </div>
    </div>
  </article>`;
}

export function trackPage(track: TrackView, origin: string): string {
  const cover = track.coverKey ? `${origin}/media/${encodePath(track.coverKey)}` : "/og-default.svg";
  return `<article class="track-page">
    <img class="track-cover" src="${escapeHtml(cover)}" alt="">
    <div>
      <p class="kicker">${track.moods.map(moodName).map(escapeHtml).join(" · ")}</p>
      <h1>${escapeHtml(track.title)}</h1>
      <p class="lede">${escapeHtml(track.description)}</p>
      <dl class="facts-list">
        <div><dt>Duration</dt><dd>${formatDuration(track.durationSeconds)}</dd></div>
        <div><dt>BPM</dt><dd>${track.bpm ?? "—"}</dd></div>
        <div><dt>Energy</dt><dd>${escapeHtml(track.energy)}</dd></div>
        <div><dt>Vocals</dt><dd>${escapeHtml(track.vocals)}</dd></div>
        <div><dt>Instrumentation</dt><dd>${escapeHtml(track.instrumentation)}</dd></div>
        <div><dt>Genres</dt><dd>${track.genres.map(genreName).map(escapeHtml).join(", ")}</dd></div>
        <div><dt>Uses</dt><dd>${track.useCases.map(useCaseName).map(escapeHtml).join(", ")}</dd></div>
      </dl>
      <div class="actions">
        <button type="button" data-play="${track.slug}" data-title="${escapeHtml(track.title)}" data-src="/api/tracks/${track.slug}/audio">Play</button>
        <a class="button" href="/api/tracks/${track.slug}/download">Download</a>
        <button type="button" id="share" data-url="${origin}/t/${track.slug}">Copy link</button>
      </div>
      <section class="license">
        <h2>${escapeHtml(track.licenseName)}</h2>
        <p>${escapeHtml(track.licenseSummary)}</p>
        ${track.attribution ? `<p>Attribution: ${escapeHtml(track.attribution)}</p>` : "<p>Attribution is optional for this track.</p>"}
        <p>Provider: ${escapeHtml(track.provider)}${track.providerModel ? ` · ${escapeHtml(track.providerModel)}` : ""}</p>
      </section>
    </div>
  </article>
  <script type="application/ld+json">${JSON.stringify({
    "@context": "https://schema.org",
    "@type": "MusicRecording",
    name: track.title,
    description: track.description,
    duration: isoDuration(track.durationSeconds),
    url: `${origin}/t/${track.slug}`,
    genre: track.genres.map(genreName),
    byArtist: { "@type": "Organization", name: "Northroom" },
  })}</script>`;
}

export function filterPage(title: string, intro: string, tracks: TrackView[], origin: string): string {
  return `<section class="page-intro"><h1>${escapeHtml(title)}</h1><p>${escapeHtml(intro)}</p></section>
  <form class="filters" action="/search" method="get">
    <label>Mood <select name="mood"><option value="">Any</option>${MOODS.map((item) => `<option value="${item.slug}">${escapeHtml(item.name)}</option>`).join("")}</select></label>
    <label>Genre <select name="genre"><option value="">Any</option>${GENRES.map((item) => `<option value="${item.slug}">${escapeHtml(item.name)}</option>`).join("")}</select></label>
    <label>Use <select name="use"><option value="">Any</option>${USE_CASES.map((item) => `<option value="${item.slug}">${escapeHtml(item.name)}</option>`).join("")}</select></label>
    <label>Duration <select name="duration"><option value="">Any</option>${DURATIONS.map((item) => `<option value="${item.slug}">${escapeHtml(item.name)}</option>`).join("")}</select></label>
    <label>Energy <select name="energy"><option value="">Any</option><option>low</option><option>medium</option><option>high</option></select></label>
    <label>Vocals <select name="vocals"><option value="">Any</option><option value="instrumental">instrumental</option><option value="vocal">vocal</option></select></label>
    <button type="submit">Filter</button>
  </form>
  <div class="grid">${tracks.map((track) => trackCard(track, origin)).join("") || "<p>No tracks match yet.</p>"}</div>`;
}

export function rail(title: string, tracks: TrackView[]): string {
  if (tracks.length === 0) return "";
  return `<section><div class="section-head"><h2>${escapeHtml(title)}</h2></div><div class="grid">${tracks.map((track) => trackCard(track, "")).join("")}</div></section>`;
}

export function formatDuration(seconds: number): string {
  const whole = Math.round(seconds);
  const minutes = Math.floor(whole / 60);
  const remain = whole % 60;
  return `${minutes}:${String(remain).padStart(2, "0")}`;
}

function isoDuration(seconds: number): string {
  return `PT${Math.round(seconds)}S`;
}

function encodePath(key: string): string {
  return key.split("/").map(encodeURIComponent).join("/");
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function markSvg(): string {
  return `<svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#1c1915"/><path d="M8 22V10h3.2v8.2c1.2-1 2.6-1.6 4.3-1.6 3.2 0 5.2 1.9 5.2 5.1V22h-3.1v-1.1c0-1.5-.8-2.3-2.2-2.3-1.6 0-2.6 1.1-2.6 3V22H8z" fill="#f4efe6"/></svg>`;
}
