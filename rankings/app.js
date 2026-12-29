'use strict';
/* ZyCom rankings. Unlisted page: nothing on the main app links here. Uses ../config.js and ./elo.js. */

/* null = work the tier starting points out from the results. To lock in your own, use numbers above or below 1500, e.g.
   const TIER_START = { Mythical: 1700, Legendary: 1640, Champion: 1580, Elite: 1540, Expert: 1500, Premier: 1460, Ace: 1420, Open: 1350 }; */
const TIER_START = null;
const SKIP_EVENTS = [/little cup/i];      // Battle Frontier events that should not count

const CACHE_KEY = 'zc-rank-v2', OLD_KEY = 'zc-rank-old-v1';
const ORIGIN = (RELAY || API_ORIGIN).trim().replace(/\/$/, '');
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let DATA = null;                                            // {sets, names, games, failed, events, older}
let RESULT = null;                                          // {offsets, movers, test}
const ui = { mode: 'tiered', min: 10, q: '', limit: 100 };

async function getJson(path) {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(ORIGIN + path);
      if (!r.ok) throw new Error('Zygarden answered ' + r.status);
      return await r.json();
    } catch (e) {
      if (attempt) throw e;
      await new Promise(res => setTimeout(res, 1200));
    }
  }
}

const loadCache = () => { try { return JSON.parse(localStorage.getItem(CACHE_KEY)) || {}; } catch { return {}; } };
const saveCache = c => { try { localStorage.setItem(CACHE_KEY, JSON.stringify(c)); } catch {} };

const tierOf = name => TIERS.find(t => new RegExp('\\b' + t + '\\b', 'i').test(name)) || null;
const regionOf = name => REGIONS.find(r => new RegExp('\\b' + r + '\\b', 'i').test(name)) || null;
const wanted = it => /battle frontier/i.test(it.name || '') && (it.round || 0) > 0 && !SKIP_EVENTS.some(re => re.test(it.name));

async function listTournaments() {
  const out = [];
  for (let page = 1, pages = 1; page <= pages && page <= 40; page++) {
    const d = await getJson(`/api/v2/communities/${BF_COMMUNITY}/tournaments?page=${page}&count=50`);
    pages = d.totalPages || 1;
    out.push(...(d.items || []));
  }
  return [...new Map(out.map(x => [x.id, x])).values()].filter(wanted);
}

/* One tournament, boiled down to who played whom: sets = [[idA, idB, gamesA, gamesB, round, full]] */
function compact(info, data) {
  const best = info.bestOfX || 3;
  const full = (x, y) => info.playAllBattles ? x + y === best : Math.max(x, y) >= Math.ceil(best / 2);
  const sets = [], names = {};
  const add = (m, round, isSub) => {
    const p = m.participant1, q = m.participant2;
    // a matchup with no sets under it only counts if it is player vs player (teams have no meta of their own)
    if (!p?.id || !q?.id || (!isSub && (!p.meta || !q.meta)) || p.name == null || q.name == null) return;
    const x = m.score1, y = m.score2;
    if (typeof x !== 'number' || typeof y !== 'number' || x + y === 0) return;
    names[p.id] = p.name; names[q.id] = q.name;
    sets.push([p.id, q.id, x, y, round, full(x, y) ? 1 : 0]);
  };
  const swiss = data.rounds || [];
  const last = Math.max(0, ...swiss.map((r, i) => r.round ?? i + 1));
  const rounds = [...swiss.map((r, i) => [r, r.round ?? i + 1]), ...(data.topCutRounds || []).map((r, i) => [r, last + i + 1])];
  for (const [r, n] of rounds) for (const m of r.matchups || []) {
    if (m.subMatchups?.length) m.subMatchups.forEach(sm => add(sm, n, true)); else add(m, n, false);
  }
  return { sets, names };
}

const baseUrl = it => `/api/v2/${it.tenantType || 'community'}/${it.tenantId || BF_COMMUNITY}/tournament/${it.id}`;

/* Reads every listed tournament that isn't saved yet. Results go into got; finished ones are also saved. */
async function readBrackets(items, cache, got, failed, what) {
  const queue = items.filter(it => !cache[it.id] && !got[it.id]);
  const total = queue.length;
  let done = 0, fresh = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (queue.length) {
      const it = queue.shift(), base = baseUrl(it);
      try {
        const [info, data] = await Promise.all([getJson(base), getJson(base + '/brackets')]);
        got[it.id] = compact(info, data);
        if (info.status?.id === 'complete' || info.status === 'complete') {  // unfinished ones are re-read next visit
          cache[it.id] = got[it.id];
          if (++fresh % 10 === 0) saveCache(cache);
        }
      } catch (e) { failed.push(`${it.name} (${e.message})`); }
      progress(++done, total, what);
    }
  }));
  saveCache(cache);
}

function progress(done, total, what) {
  $('bar').style.width = (done / total * 100) + '%';
  $('label').textContent = `${what}… ${done} of ${total}`;
}

/* Older seasons were run from a player's account, not the Battle Frontier community, so they aren't in its list.
   The only way to find them is through the tournament history of people who played in them: check the busiest players
   of each known tournament, then do the same for any older ones that turns up. Each player is only checked once. */
const OLD_NAME = /\bS\d+\s*C\d+\b|Season\s*\d+\W+Cycle\s*\d+|Worlds|World Championship|Battle Tower/i;
const PER_TOURNAMENT = 2;

async function findOlder(listed, cache, got, failed) {
  let old;
  try { old = JSON.parse(localStorage.getItem(OLD_KEY)); } catch {}
  old = old || { checked: [], items: {} };
  const checked = new Set(old.checked), known = new Set(listed.map(it => it.id));
  let batch = listed;
  for (let wave = 0; wave < 5 && batch.length; wave++) {
    const people = new Set();
    for (const it of batch) {
      const n = {};
      for (const [a, b] of (cache[it.id] || got[it.id])?.sets || []) { n[a] = (n[a] || 0) + 1; n[b] = (n[b] || 0) + 1; }
      Object.keys(n).sort((a, b) => n[b] - n[a]).slice(0, PER_TOURNAMENT).forEach(id => people.add(id));
    }
    const queue = [...people].filter(id => !checked.has(id)), total = queue.length;
    let done = 0;
    await Promise.all(Array.from({ length: 4 }, async () => {
      while (queue.length) {
        const id = queue.shift();
        try {
          let page = (await getJson(`/api/v2/trainer/${id}`)).tournaments;
          for (let i = 0; page && i < 20; i++) {
            for (const t of page.items || []) {
              const name = t.tournamentName || '';
              if (!known.has(t.id) && /battle frontier/i.test(name) && OLD_NAME.test(name) && !SKIP_EVENTS.some(re => re.test(name)))
                old.items[t.id] = { id: t.id, name, tenantId: t.tenantId, tenantType: t.tenantType, startDate: t.startDate };
            }
            page = page.nextPage ? await getJson(page.nextPage.replace(API_ORIGIN, '')) : null;
          }
          checked.add(id);
        } catch (e) { /* tried again next visit */ }
        progress(++done, total, 'Looking for older tournaments');
      }
    }));
    old.checked = [...checked];
    try { localStorage.setItem(OLD_KEY, JSON.stringify(old)); } catch {}
    batch = Object.values(old.items).filter(it => !known.has(it.id));
    batch.forEach(it => known.add(it.id));
    await readBrackets(batch, cache, got, failed, 'Reading older brackets');
  }
  return Object.values(old.items);
}

/* brackets/history.json holds finished tournaments, saved by tools/build_brackets.py. null if there isn't one. */
async function loadSaved() {
  try {
    const r = await fetch('../brackets/history.json', { cache: 'no-cache' });
    if (!r.ok) return null;
    const d = await r.json(), sets = {};
    const items = d.tournaments.map(t => {
      const names = {};
      sets[t.id] = {
        names,
        sets: t.sets.map(([a, b, ...rest]) => {
          const [idA, nameA] = d.players[a], [idB, nameB] = d.players[b];
          names[idA] = nameA; names[idB] = nameB;
          return [idA, idB, ...rest];
        }),
      };
      return t;
    });
    return { items, sets, updated: d.updated };
  } catch { return null; }
}

async function load() {
  $('loading').classList.remove('hidden'); $('out').innerHTML = ''; $('error').classList.add('hidden');
  $('bar').style.width = '3%'; $('label').textContent = 'Listing Battle Frontier tournaments…';
  const [listed, saved] = await Promise.all([listTournaments(), loadSaved()]);
  const cache = loadCache(), got = { ...saved?.sets }, failed = [];     // anything in the saved file is not fetched
  await readBrackets(listed, cache, got, failed, 'Reading new brackets');
  // the saved file already includes the older events; only go looking for them without it
  const older = saved ? saved.items : await findOlder(listed, cache, got, failed);
  const items = [...new Map([...older, ...listed].map(x => [x.id, x])).values()];

  const sets = [], names = {}, games = {};
  let events = 0, olderRead = 0;
  const listedIds = new Set(listed.map(it => it.id));
  // oldest first, so a player's newest name wins
  for (const it of items.sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)))) {
    const c = cache[it.id] || got[it.id];
    if (!c || !c.sets.length) continue;
    events++; if (!listedIds.has(it.id)) olderRead++;
    Object.assign(names, c.names);
    const start = Date.parse(it.startDate) || 0, tier = tierOf(it.name), region = regionOf(it.name);
    for (const [a, b, x, y, round, full] of c.sets) {
      // game totals count every game played, like the Player History page; ratings only use finished sets with a winner
      for (const [id, won, lost] of [[a, x, y], [b, y, x]]) {
        const g = games[id] || (games[id] = [0, 0]);
        g[0] += won; g[1] += lost;
      }
      if (full && x !== y) sets.push({ a, b, s: x > y ? 1 : 0, sweep: Math.min(x, y) === 0, tier, region, t: start + (round - 1) * 7 * 864e5 });
    }
  }
  DATA = { sets, names, games, failed, events, older: olderRead, saved: saved?.updated };
  $('loading').classList.add('hidden');
}

function compute() {
  const { sets } = DATA;
  const offsets = TIER_START
    ? Object.fromEntries(Object.entries(TIER_START).map(([t, v]) => [t, v - BASE]))
    : fitTierOffsets(sets, TIERS);
  const home = homeTiers(sets);
  const away = {};                                          // sets each player has in a tier other than their first
  for (const x of sets) if (x.tier) for (const id of [x.a, x.b]) if (home[id] !== x.tier) away[id] = (away[id] || 0) + 1;
  const movers = {};
  for (const id in away) if (away[id] >= 3) movers[home[id]] = (movers[home[id]] || 0) + 1;
  const count = {};
  for (const id in home) count[home[id]] = (count[home[id]] || 0) + 1;
  const start = ui.mode === 'tiered' ? id => BASE + (offsets[home[id]] || 0) : () => BASE;
  RESULT = { offsets, movers, count, players: runElo(sets, start), test: backtest(sets, TIERS, TIER_START ? offsets : null) };
}

function renderTable() {
  const q = ui.q.trim().toLowerCase();
  const ranked = Object.values(RESULT.players).filter(p => p.n >= ui.min).sort((a, b) => b.r - a.r);
  ranked.forEach((p, i) => { p.rank = i + 1; });
  const list = ranked.filter(p => !q || String(DATA.names[p.id]).toLowerCase().includes(q));
  const pct = x => (x * 100).toFixed(1) + '%';
  $('table').innerHTML = `<p class="caption">${ranked.length} players with at least ${ui.min} sets</p>
    <div class="tablewrap"><table class="rank-table"><thead><tr><th>#</th><th class="l">Trainer</th><th>Rating</th><th>Sets</th><th>Game%</th><th>Region</th></tr></thead><tbody>${
      list.slice(0, ui.limit).map(p => `<tr><td>${p.rank}</td><td class="l"><a href="../#history/${encodeURIComponent(DATA.names[p.id])}">${esc(DATA.names[p.id])}</a></td>
        <td><b>${Math.round(p.r)}</b></td><td>${p.w}–${p.l}</td><td>${pct(DATA.games[p.id][0] / (DATA.games[p.id][0] + DATA.games[p.id][1]))}</td><td>${esc(p.region || '—')}</td></tr>`).join('')
    }</tbody></table></div>${list.length > ui.limit ? '<div class="actions"><button class="btn" id="more" type="button">Show more</button></div>' : ''}`;
  const more = $('more');
  if (more) more.onclick = () => { ui.limit += 100; renderTable(); };
}

function render() {
  const { sets, events, older, failed, saved } = DATA, { offsets, movers, count, test } = RESULT;
  const seg = (v, label) => `<button type="button" data-mode="${v}" aria-pressed="${ui.mode === v}">${label}</button>`;
  const row = (label, t) => `<tr><td class="l">${label}</td><td>${(t.acc * 100).toFixed(1)}%</td><td>${t.loss.toFixed(3)}</td></tr>`;
  $('out').innerHTML = `
    <div class="seg scroll" id="mode">${seg('tiered', 'Tier starting points')}${seg('flat', 'Everyone equal')}</div>
    <p class="caption">${sets.length.toLocaleString()} sets from ${events} tournaments (${older} older ones)${saved ? ` · saved file from ${esc(saved)}` : ''}<br>Sets = best-of-3 matches won and lost. Game% = single games won, like Player History. A 3-0 moves ratings more than a 2-1.</p>
    ${failed.length ? `<div class="msg warn">Couldn't read ${failed.length}: ${failed.slice(0, 5).map(esc).join(', ')}</div>` : ''}
    <div class="filters">
      <label>Search<input id="q" class="field" type="search" autocapitalize="off" spellcheck="false" value="${esc(ui.q)}" placeholder="Trainer name"></label>
      <label>Minimum sets<select id="min" class="field">${[1, 5, 10, 20, 30].map(n => `<option ${n === ui.min ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
    </div>
    <div id="table"></div>
    <details class="poke"><summary>Tier starting points${TIER_START ? ' (your numbers)' : ''}</summary><div class="inner">
      <table class="rank-table"><thead><tr><th class="l">First tier</th><th>Starts at</th><th>Players</th><th>Played elsewhere</th></tr></thead><tbody>${
        TIERS.filter(t => t in offsets).map(t => `<tr><td class="l">${t}</td><td>${BASE + offsets[t]}</td><td>${count[t] || 0}</td><td>${movers[t] || 0}</td></tr>`).join('')
      }</tbody></table>
      <p class="caption">Few players in the last column means that tier's number is a weak estimate.</p></div></details>
    <details class="poke"><summary>How well do the ratings predict?</summary><div class="inner">
      <table class="rank-table"><thead><tr><th class="l">Start</th><th>Favorite won</th><th>Error (lower is better)</th></tr></thead><tbody>
        ${row('Everyone equal', test.flat)}${row('Tier starting points', test.tiered)}${row('Tiers, ignoring 3-0 vs 2-1', test.noMargin)}</tbody></table>
      <p class="caption">Tested on ${test.tiered.n} sets from the newest quarter of results. 50% is a coin flip.</p></div></details>
    <div class="actions"><button class="btn" id="refresh" type="button">Re-read everything</button></div>`;
  $('q').oninput = e => { ui.q = e.target.value; ui.limit = 100; renderTable(); };
  $('min').onchange = e => { ui.min = +e.target.value; ui.limit = 100; renderTable(); };
  $('mode').onclick = e => {
    const b = e.target.closest('[data-mode]');
    if (b && b.dataset.mode !== ui.mode) { ui.mode = b.dataset.mode; compute(); render(); }
  };
  $('refresh').onclick = () => { try { localStorage.removeItem(CACHE_KEY); localStorage.removeItem(OLD_KEY); } catch {} start(); };
  renderTable();
}

async function start() {
  try {
    try { localStorage.removeItem('zc-rank-v1'); } catch {}
    await load();
    if (!DATA.sets.length) throw new Error('no completed sets found');
    $('loading').classList.remove('hidden'); $('label').textContent = 'Working out ratings…';
    await new Promise(res => setTimeout(res, 30));
    compute(); render();
  } catch (e) {
    $('error').textContent = "Couldn't build the rankings: " + e.message;
    $('error').classList.remove('hidden');
  }
  $('loading').classList.add('hidden');
}
start();
