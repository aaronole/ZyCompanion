'use strict';
/* ZyCom rankings. Unlisted page: nothing on the main app links here. Uses ../config.js and ./elo.js. */

/* null = work the tier starting points out from the results. To lock in your own, use numbers above or below 1500, e.g.
   const TIER_START = { Mythical: 1700, Legendary: 1640, Champion: 1580, Elite: 1540, Expert: 1500, Premier: 1460, Ace: 1420, Open: 1350 }; */
const TIER_START = null;
const SKIP_EVENTS = [/little cup/i];      // Battle Frontier events that should not count

const CACHE_KEY = 'zc-rank-v1';
const ORIGIN = (RELAY || API_ORIGIN).trim().replace(/\/$/, '');
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let DATA = null;                                            // {sets, names, failed, events}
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

/* One tournament, boiled down to who beat whom: sets = [[winnerFirstId, otherId, 1 or 0, round]] */
function compact(info, data) {
  const best = info.bestOfX || 3;
  const full = (x, y) => info.playAllBattles ? x + y === best : Math.max(x, y) >= Math.ceil(best / 2);
  const sets = [], names = {};
  const add = (m, round) => {
    const p = m.participant1, q = m.participant2;
    // team-level entries have no meta of their own, so they are never mistaken for players
    if (!p?.id || !q?.id || !p.meta || !q.meta || p.name == null || q.name == null) return;
    const x = m.score1, y = m.score2;
    if (typeof x !== 'number' || typeof y !== 'number' || x === y || !full(x, y)) return;
    names[p.id] = p.name; names[q.id] = q.name;
    sets.push([p.id, q.id, x > y ? 1 : 0, round]);
  };
  const swiss = data.rounds || [];
  const last = Math.max(0, ...swiss.map((r, i) => r.round ?? i + 1));
  const rounds = [...swiss.map((r, i) => [r, r.round ?? i + 1]), ...(data.topCutRounds || []).map((r, i) => [r, last + i + 1])];
  for (const [r, n] of rounds) for (const m of r.matchups || []) {
    if (m.subMatchups?.length) m.subMatchups.forEach(sm => add(sm, n)); else add(m, n);
  }
  return { sets, names };
}

async function load() {
  const bar = $('bar'), label = $('label');
  $('loading').classList.remove('hidden'); $('out').innerHTML = ''; $('error').classList.add('hidden');
  bar.style.width = '3%'; label.textContent = 'Listing Battle Frontier tournaments…';
  const items = await listTournaments();
  const cache = loadCache(), failed = [];
  let done = 0, fresh = 0;
  const queue = items.filter(it => !cache[it.id]);
  const total = queue.length, got = {};
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (queue.length) {
      const it = queue.shift(), base = `/api/v2/community/${BF_COMMUNITY}/tournament/${it.id}`;
      try {
        const [info, data] = await Promise.all([getJson(base), getJson(base + '/brackets')]);
        got[it.id] = compact(info, data);
        if (info.status?.id === 'complete' || info.status === 'complete') {  // unfinished ones are re-read next visit
          cache[it.id] = got[it.id];
          if (++fresh % 10 === 0) saveCache(cache);
        }
      } catch (e) { failed.push(`${it.name} (${e.message})`); }
      done++; bar.style.width = (done / total * 100) + '%';
      label.textContent = `Reading brackets… ${done} of ${total}`;
    }
  }));
  saveCache(cache);

  const sets = [], names = {};
  let events = 0;
  // oldest first, so a player's newest name wins
  for (const it of items.sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)))) {
    const c = cache[it.id] || got[it.id];
    if (!c || !c.sets.length) continue;
    events++;
    Object.assign(names, c.names);
    const start = Date.parse(it.startDate) || 0, tier = tierOf(it.name);
    for (const [a, b, s, round] of c.sets) sets.push({ a, b, s, tier, t: start + (round - 1) * 7 * 864e5 });
  }
  DATA = { sets, names, failed, events };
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
    <div class="tablewrap"><table class="rank-table"><thead><tr><th>#</th><th class="l">Trainer</th><th>Rating</th><th>W–L</th><th>Win%</th><th>Tier</th></tr></thead><tbody>${
      list.slice(0, ui.limit).map(p => `<tr><td>${p.rank}</td><td class="l"><a href="../#history/${encodeURIComponent(DATA.names[p.id])}">${esc(DATA.names[p.id])}</a></td>
        <td><b>${Math.round(p.r)}</b></td><td>${p.w}–${p.l}</td><td>${pct(p.w / p.n)}</td><td>${esc(p.tier || '—')}</td></tr>`).join('')
    }</tbody></table></div>${list.length > ui.limit ? '<div class="actions"><button class="btn" id="more" type="button">Show more</button></div>' : ''}`;
  const more = $('more');
  if (more) more.onclick = () => { ui.limit += 100; renderTable(); };
}

function render() {
  const { sets, events, failed } = DATA, { offsets, movers, count, test } = RESULT;
  const seg = (v, label) => `<button type="button" data-mode="${v}" aria-pressed="${ui.mode === v}">${label}</button>`;
  const row = (label, t) => `<tr><td class="l">${label}</td><td>${(t.acc * 100).toFixed(1)}%</td><td>${t.loss.toFixed(3)}</td></tr>`;
  $('out').innerHTML = `
    <div class="seg scroll" id="mode">${seg('tiered', 'Tier starting points')}${seg('flat', 'Everyone equal')}</div>
    <p class="caption">${sets.length.toLocaleString()} sets from ${events} tournaments</p>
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
        ${row('Everyone equal', test.flat)}${row('Tier starting points', test.tiered)}</tbody></table>
      <p class="caption">Tested on ${test.tiered.n} sets from the newest quarter of results. 50% is a coin flip.</p></div></details>
    <div class="actions"><button class="btn" id="refresh" type="button">Re-read everything</button></div>`;
  $('q').oninput = e => { ui.q = e.target.value; ui.limit = 100; renderTable(); };
  $('min').onchange = e => { ui.min = +e.target.value; ui.limit = 100; renderTable(); };
  $('mode').onclick = e => {
    const b = e.target.closest('[data-mode]');
    if (b && b.dataset.mode !== ui.mode) { ui.mode = b.dataset.mode; compute(); render(); }
  };
  $('refresh').onclick = () => { try { localStorage.removeItem(CACHE_KEY); } catch {} start(); };
  renderTable();
}

async function start() {
  try {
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
