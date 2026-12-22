'use strict';
/* Meta Usage: usage and winrate for every Pokémon in the current cycle's Battle Frontier brackets,
   filterable by meta, tier and region. Same counting as the original Python script:
   - a Pokémon "plays" a game when it is on a team in a set that was fully played (sets with 0 or 2 games are skipped)
   - usage = plays / (all games x 2 teams), winrate = wins / plays, score = winrate x ln(plays) */

const USAGE_KEY = 'zc-usage-v2', USAGE_TTL = 30 * 60 * 1000;
let U = null;               // { t, T: [{tier, region, metas: {key: {denom, mons: {pk: [plays, wins, losses]}}}}], dict, unassigned }
let uLoading = false;
const uState = { meta: METAS[0].key, tiers: new Set(), regions: new Set(), min: DEFAULT_MIN_GAMES, q: '', sort: 'score', dir: -1, limit: 50 };

const parseRegion = n => REGIONS.find(r => new RegExp('\\b' + r + '\\b', 'i').test(n)) || 'Other';
const parseTier = n => TIERS.find(t => new RegExp('\\b' + t + '\\b', 'i').test(n)) || 'Other';

function classifyMeta(name) {
  for (const key of LIMITED_FIRST) {
    const m = METAS.find(x => x.key === key);
    if (m && m.match.test(name)) return key;
  }
  const m = METAS.find(x => !LIMITED_FIRST.includes(x.key) && x.match.test(name));
  return m ? m.key : null;
}

/* Turn one bracket response into per-meta totals */
function aggregate(data, dict, unassigned) {
  const metas = {};
  for (const round of data.rounds || []) for (const matchup of round.matchups || []) for (const sm of matchup.subMatchups || []) {
    const p1 = sm.participant1, p2 = sm.participant2;
    const metaName = p1?.meta?.name;
    if (!metaName || p1?.meta?.cpLimit === undefined || p1?.name == null || p2?.name == null ||
        typeof sm.score1 !== 'number' || typeof sm.score2 !== 'number') continue; // a team was missing a player: result is nonsense
    const games = sm.score1 + sm.score2;
    if (games === 0 || games === 2) continue;                                       // a full match wasn't played
    const key = classifyMeta(metaName);
    if (!key) { unassigned[metaName] = (unassigned[metaName] || 0) + games; continue; }
    const bucket = metas[key] || (metas[key] = { denom: 0, mons: {} });
    bucket.denom += games * 2;
    for (const [p, wins] of [[p1, sm.score1], [p2, sm.score2]]) {
      for (const m of p.roster || []) {
        const id = m.id || String(m.name).toLowerCase().replace(/[^a-z0-9]+/g, '_');
        const pk = id + (m.isShadow ? '|s' : '');
        if (!dict[pk]) dict[pk] = { id, name: m.name, shadow: !!m.isShadow, dex: m.dexNumber };
        const c = bucket.mons[pk] || (bucket.mons[pk] = [0, 0, 0]);
        c[0] += games; c[1] += wins; c[2] += games - wins;
      }
    }
  }
  return metas;
}

async function loadUsage(force) {
  if (uLoading) return;
  const sig = TOURNAMENTS.map(t => t[1]).join(',');
  if (!force) {
    const c = store.get(USAGE_KEY);
    if (c && c.sig === sig && Date.now() - c.t < USAGE_TTL) { U = c; return; }
  }
  uLoading = true;
  const dict = {}, unassigned = {}, cycles = {}, T = [], failed = [];
  let done = 0;
  const bar = $('u-bar'), label = $('u-progress');
  $('u-loading').classList.remove('hidden');
  const queue = TOURNAMENTS.slice();
  const worker = async () => {
    while (queue.length) {
      const [tlabel, id] = queue.shift();
      try {
        const base = `/api/v2/community/${BF_COMMUNITY}/tournament/${id}`;
        // the tournament's own name ("Battle Frontier: NA Mythical S3C1") says its region, tier and cycle
        const [data, info] = await Promise.all([zgJson(base + '/brackets'), zgJson(base).catch(() => null)]);
        const name = info?.name || tlabel;
        const cycle = standardizeName(name);
        if (cycle && /^S\d+C\d+$/.test(cycle)) cycles[cycle] = (cycles[cycle] || 0) + 1;
        T.push({ tier: parseTier(name), region: parseRegion(name), metas: aggregate(data, dict, unassigned) });
      } catch (e) { failed.push(tlabel + (e?.message ? ` (${e.message})` : '')); }
      done++; bar.style.width = (done / TOURNAMENTS.length * 100) + '%';
      label.textContent = `Loading brackets… ${done} of ${TOURNAMENTS.length}`;
    }
  };
  await Promise.all(Array.from({ length: 5 }, worker));
  uLoading = false;
  $('u-loading').classList.add('hidden');
  const cycle = Object.entries(cycles).sort((a, b) => b[1] - a[1])[0]?.[0] || CYCLE_LABEL;
  U = { t: Date.now(), sig, T, dict, unassigned, failed, cycle };
  if (T.length) store.set(USAGE_KEY, U);
}

function compute() {
  const { meta, tiers, regions } = uState;
  const mons = {}; let denom = 0, tcount = 0;
  for (const t of U.T) {
    if (tiers.size && !tiers.has(t.tier)) continue;
    if (regions.size && !regions.has(t.region)) continue;
    const b = t.metas[meta]; if (!b) continue;
    tcount++; denom += b.denom;
    for (const [pk, c] of Object.entries(b.mons)) {
      const a = mons[pk] || (mons[pk] = [0, 0, 0]);
      a[0] += c[0]; a[1] += c[1]; a[2] += c[2];
    }
  }
  const rows = Object.entries(mons).map(([pk, [plays, wins, losses]]) => {
    const wr = plays ? wins / plays : 0;
    return { pk, ...U.dict[pk], plays, wins, losses, usage: denom ? plays / denom : 0, wr, score: wr * Math.log(plays) };
  });
  return { rows, games: denom / 2, tcount };
}

const pct = (x, d = 1) => (x * 100).toFixed(d) + '%';
const COLS = [
  ['name', 'Pokémon', 'l'], ['usage', 'Usage', ''], ['plays', 'Games', ''], ['wl', 'W–L', ''], ['wr', 'Win %', ''], ['score', 'Score', ''],
];

function renderUsage() {
  if (!U) return;
  const root = $('u-body');
  const present = new Set(U.T.map(t => t.tier)), presentR = new Set(U.T.map(t => t.region));
  const tierList = [...TIERS, 'Other'].filter(t => present.has(t)), regionList = [...REGIONS, 'Other'].filter(r => presentR.has(r));
  const { rows, games, tcount } = compute();
  const q = uState.q.trim().toLowerCase();
  let list = rows.filter(r => r.plays >= uState.min && (!q || r.name.toLowerCase().includes(q)));
  const k = uState.sort, d = uState.dir;
  list.sort((a, b) => {
    const av = k === 'name' ? a.name.toLowerCase() : k === 'wl' ? a.wins : a[k];
    const bv = k === 'name' ? b.name.toLowerCase() : k === 'wl' ? b.wins : b[k];
    return (av < bv ? -1 : av > bv ? 1 : 0) * d || b.plays - a.plays;
  });
  const shown = list.slice(0, uState.limit);
  const chip = (set, v, attr) => `<button class="chip ${set.has(v) ? 'on' : ''}" data-${attr}="${v}">${v}</button>`;
  const allT = !uState.tiers.size, allR = !uState.regions.size;
  const isTop = uState.tiers.size === TOP_TIERS.length && TOP_TIERS.every(t => uState.tiers.has(t));

  root.innerHTML = `
    <div class="seg scroll" id="u-meta">${METAS.map(m => `<button data-meta="${m.key}" aria-pressed="${m.key === uState.meta}">${escHtml(m.label)}</button>`).join('')}</div>
    <div class="step-label">Tier</div>
    <div class="chips"><button class="chip ${allT ? 'on' : ''}" data-tier="*">All</button>${tierList.map(t => chip(uState.tiers, t, 'tier')).join('')}
      <button class="chip ${isTop ? 'on' : ''}" data-tier="top">Top tiers</button></div>
    <div class="step-label">Region</div>
    <div class="chips"><button class="chip ${allR ? 'on' : ''}" data-region="*">All</button>${regionList.map(r => chip(uState.regions, r, 'region')).join('')}</div>
    <div class="filters">
      <label>Search<input id="u-q" class="field" type="search" autocomplete="off" placeholder="Pokémon name" value="${escHtml(uState.q)}"></label>
      <label>Min. games<input id="u-min" class="field" type="number" inputmode="numeric" min="0" value="${uState.min}"></label>
    </div>
    <p class="caption">${U.cycle || CYCLE_LABEL} · ${games.toLocaleString()} games across ${tcount} tournament${tcount === 1 ? '' : 's'} · ${list.length} Pokémon${list.length ? '' : ' (try lowering Min. games)'}</p>
    ${tcount ? `<div class="tablewrap"><table class="usage-table"><thead><tr>${COLS.map(([key, label, cls]) =>
      `<th class="${cls} sortable" data-sort="${key}">${label}${uState.sort === key ? (uState.dir < 0 ? ' ▾' : ' ▴') : ''}</th>`).join('')}</tr></thead><tbody>${
      shown.map(r => `<tr><td class="l"><span class="mon sm">${spriteImg(r.id, r.shadow, r.dex, r.name + (r.shadow ? ' (Shadow)' : ''))}</span><span class="pname">${escHtml(r.name)}${r.shadow ? ' <i class="shdtag">Shadow</i>' : ''}</span></td>
        <td>${pct(r.usage)}</td><td>${r.plays}</td><td>${r.wins}–${r.losses}</td>
        <td class="${r.wr >= .55 ? 'good' : r.wr <= .45 ? 'bad' : ''}">${pct(r.wr)}</td><td>${r.score.toFixed(2)}</td></tr>`).join('')}</tbody></table></div>
      ${list.length > shown.length ? `<div class="actions"><button class="btn" id="u-more">Show ${Math.min(50, list.length - shown.length)} more</button></div>` : ''}
      <p class="caption">Score = win % × ln(games), so a Pokémon with a big sample ranks above one with a lucky handful of games. Click a column to sort.</p>`
      : `<div class="empty">No bracket data for this meta with these filters.</div>`}
    ${Object.keys(U.unassigned).length ? `<details class="poke"><summary>Unassigned metas</summary><div class="inner"><p class="caption">These meta names didn’t match any of the five metas in config.js, so their games are left out:</p><ul class="plain">${Object.entries(U.unassigned).map(([n, g]) => `<li>${escHtml(n)} (${g} games)</li>`).join('')}</ul></div></details>` : ''}
    ${U.failed?.length ? `<div class="msg warn">Couldn’t load: ${U.failed.map(escHtml).join('; ')}. Those tournaments are missing from the numbers.</div>` : ''}
    <div class="actions"><button class="linkbtn" id="u-refresh">Refresh data</button><span class="caption">Updated ${new Date(U.t).toLocaleString()}</span></div>`;
}

$('u-body').addEventListener('click', e => {
  const t = e.target.closest('button, th'); if (!t) return;
  const ds = t.dataset;
  if (ds.meta) uState.meta = ds.meta;
  else if (ds.tier) {
    if (ds.tier === '*') uState.tiers.clear();
    else if (ds.tier === 'top') uState.tiers = new Set(TOP_TIERS);
    else uState.tiers.has(ds.tier) ? uState.tiers.delete(ds.tier) : uState.tiers.add(ds.tier);
  } else if (ds.region) {
    if (ds.region === '*') uState.regions.clear();
    else uState.regions.has(ds.region) ? uState.regions.delete(ds.region) : uState.regions.add(ds.region);
  } else if (ds.sort) {
    uState.dir = uState.sort === ds.sort ? -uState.dir : (ds.sort === 'name' ? 1 : -1); uState.sort = ds.sort;
  } else if (t.id === 'u-more') { uState.limit += 50; }
  else if (t.id === 'u-refresh') { refreshUsage(); return; }
  else return;
  if (!ds.sort && !t.id) uState.limit = 50;
  renderUsage();
});
$('u-body').addEventListener('input', e => {
  if (e.target.id === 'u-q') { uState.q = e.target.value; uState.limit = 50; renderKeepFocus('u-q'); }
  if (e.target.id === 'u-min') { uState.min = Math.max(0, parseInt(e.target.value, 10) || 0); uState.limit = 50; renderKeepFocus('u-min'); }
});
function renderKeepFocus(id) {
  const pos = $(id).selectionStart; renderUsage();
  const el = $(id); el.focus(); try { el.setSelectionRange(pos, pos); } catch {}
}

async function refreshUsage() {
  $('u-body').innerHTML = ''; ZG_CACHE.clear();
  await loadUsage(true); renderUsage();
}

async function usageActivate() {
  if (U || uLoading) return;
  $('u-error').classList.add('hidden');
  await loadUsage(false);
  if (!U || !U.T.length) {
    const failedNote = U?.failed?.[0] ? ' — ' + escHtml(U.failed[0]) : '';
    $('u-error').classList.remove('hidden');
    $('u-error').innerHTML = `Couldn’t load any tournament data from Zygarden${failedNote}. <button class="linkbtn" id="u-retry">Try again</button>`;
    $('u-retry').onclick = () => { U = null; usageActivate(); };
    U = null; return;
  }
  renderUsage();
}
