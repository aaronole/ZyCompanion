'use strict';
/* Meta Usage: usage and winrate for every Pokémon in the current event's Battle Frontier brackets,
   filterable by meta, tier and region. Same counting as the original Python script:
   - a Pokémon "plays" a game when it is on a team in a set that was fully played (sets with 0 or 2 games are skipped)
   - usage = plays / (all games x 2 teams), winrate = wins / plays, score = winrate x ln(plays) */

const USAGE_KEY = 'zc-usage-v4', USAGE_TTL = 30 * 60 * 1000;
let U = null;               // { t, T: [{tier, region, metas: {slot: {denom, mons: {pk: [plays, wins, losses]}}}}], dict, unassigned, labels, cycle }
let uLoading = false;
const uState = { meta: '0', tiers: new Set(), regions: new Set(), q: '', sort: 'score', dir: -1, limit: 50 };

const parseRegion = n => REGIONS.find(r => new RegExp('\\b' + r + '\\b', 'i').test(n)) || 'Other';
const parseTier = n => TIERS.find(t => new RegExp('\\b' + t + '\\b', 'i').test(n)) || 'Other';

/* Find the current event from the community's tournament list (newest first) */
const eventKey = name => {
  if (!/battle frontier/i.test(name || '')) return null;
  const c = standardizeName(name);
  return c ? c.replace(/-\d+$/, '') : null;   // S3BT-1 and S3BT-2 are one event
};
async function discoverEvent() {
  const usable = it => (it.participantCount || 0) > 0 && (it.round || 0) > 0 && (INCLUDE_TOP_CUTS || !/top\s*cut/i.test(it.name || ''));
  let key = EVENT_OVERRIDE || null, found = [];
  for (let page = 1; page <= LIST_PAGES; page++) {
    const data = await zgJson(`/api/v2/communities/${BF_COMMUNITY}/tournaments?page=${page}&count=50`);
    const items = data.items || data.tournaments?.items || (Array.isArray(data) ? data : []);
    if (!key) { const first = items.find(it => usable(it) && eventKey(it.name)); if (first) key = eventKey(first.name); }
    const mine = key ? items.filter(it => eventKey(it.name) === key && usable(it)) : [];
    found.push(...mine);
    if (!items.length || !(data.nextPage) || (found.length && !mine.length)) break;
  }
  if (!key || !found.length) throw new Error('no current event found in the tournament list');
  return { key, items: found };
}

/* Turn one bracket response into per-meta totals. Metas are matched to the tournament's own teamMetas. */
function aggregate(data, finder, dict, unassigned) {
  const metas = {};
  for (const round of data.rounds || []) for (const matchup of round.matchups || []) for (const sm of matchup.subMatchups || []) {
    const p1 = sm.participant1, p2 = sm.participant2;
    if (!p1?.meta || p1?.name == null || p2?.name == null ||
        typeof sm.score1 !== 'number' || typeof sm.score2 !== 'number') continue; // a team was missing a player: result is nonsense
    const games = sm.score1 + sm.score2;
    if (games === 0 || games === 2) continue;                                       // a full match wasn't played
    const slot = finder.slot(p1.meta);
    if (slot < 0) { const n = p1.meta.name || '?'; unassigned[n] = (unassigned[n] || 0) + games; continue; }
    const bucket = metas[slot] || (metas[slot] = { denom: 0, mons: {} });
    bucket.denom += games * 2;
    for (const [p, wins] of [[p1, sm.score1], [p2, sm.score2]]) {
      for (const m of p.roster || []) {
        const id = m.id || String(m.name).toLowerCase().replace(/[^a-z0-9]+/g, '_');
        const pk = id + (m.isShadow ? '|s' : '');
        if (!dict[pk]) dict[pk] = { id, name: m.name, shadow: !!m.isShadow, dex: m.dexEntry ?? m.dexNumber };
        const c = bucket.mons[pk] || (bucket.mons[pk] = [0, 0, 0]);
        c[0] += games; c[1] += wins; c[2] += games - wins;
      }
    }
  }
  return metas;
}

async function loadUsage(force) {
  if (uLoading) return;
  if (!force) {
    const c = store.get(USAGE_KEY);
    if (c && c.T && Date.now() - c.t < USAGE_TTL) { U = c; return; }
  }
  uLoading = true;
  const dict = {}, unassigned = {}, T = [], failed = [], votes = [];
  const bar = $('u-bar'), label = $('u-progress');
  $('u-loading').classList.remove('hidden');
  bar.style.width = '3%'; label.textContent = 'Finding the current event…';
  let ev = null;
  try {
    ev = await discoverEvent();
    let done = 0;
    const queue = ev.items.slice();
    const worker = async () => {
      while (queue.length) {
        const it = queue.shift();
        try {
          const base = `/api/v2/community/${BF_COMMUNITY}/tournament/${it.id}`;
          const [data, info] = await Promise.all([zgJson(base + '/brackets'), zgJson(base)]);
          const finder = metaSlotFinder(info.teamMetas);
          finder.metas.forEach((m, i) => { if (i >= 3) { const l = limitedLabel(m.name); (votes[i] = votes[i] || {})[l] = (votes[i][l] || 0) + 1; } });
          const name = it.name || info.name || '';
          T.push({ tier: parseTier(name), region: parseRegion(name), metas: aggregate(data, finder, dict, unassigned) });
        } catch (e) { failed.push((it.name || it.id) + (e?.message ? ` (${e.message})` : '')); }
        done++; bar.style.width = (done / ev.items.length * 100) + '%';
        label.textContent = `Loading brackets… ${done} of ${ev.items.length}`;
      }
    };
    await Promise.all(Array.from({ length: 5 }, worker));
  } catch (e) { failed.push(e?.message || 'unknown error'); }
  uLoading = false;
  $('u-loading').classList.add('hidden');
  // tab labels: the three leagues are fixed; each cup takes the name most tournaments gave it
  const slots = Math.max(3, ...T.flatMap(t => Object.keys(t.metas).map(k => +k + 1)));
  const labels = Array.from({ length: slots }, (_, i) => i < 3 ? LEAGUE_NAMES[i] :
    (Object.entries(votes[i] || {}).sort((a, b) => b[1] - a[1])[0]?.[0] || `Meta ${i + 1}`));
  U = { t: Date.now(), T, dict, unassigned, failed, labels, cycle: ev?.key || '' };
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
const COLS = [['name', 'Pokémon', 'l'], ['usage', 'Usage', ''], ['wl', 'W–L', ''], ['wr', 'Winrate', ''], ['score', 'Score', '']];

function sortRows(list, k, d) {
  return list.sort((a, b) => {
    const av = k === 'name' ? a.name.toLowerCase() : k === 'wl' ? a.wins : a[k];
    const bv = k === 'name' ? b.name.toLowerCase() : k === 'wl' ? b.wins : b[k];
    return (av < bv ? -1 : av > bv ? 1 : 0) * d || b.plays - a.plays;
  });
}
function usageTableHtml(shown, sort, dir) {
  return `<div class="tablewrap"><table class="usage-table"><colgroup><col><col class="c-pct"><col class="c-wl"><col class="c-pct"><col class="c-sc"></colgroup><thead><tr>${COLS.map(([key, label, cls]) =>
    `<th class="${cls} sortable ${sort === key ? 'sorted' : ''}" data-sort="${key}">${label}<span class="arr">${sort === key ? (dir < 0 ? ' ▾' : ' ▴') : ''}</span></th>`).join('')}</tr></thead><tbody>${
    shown.map(r => `<tr><td class="l"><div class="nm"><span class="mon sm">${spriteImg(r.id, r.shadow, r.dex, r.name + (r.shadow ? ' (Shadow)' : ''))}</span><span class="pname">${escHtml(r.name)}${r.shadow ? ' <i class="shdtag">Shadow</i>' : ''}</span></div></td>
      <td>${pct(r.usage)}</td><td>${r.wins}–${r.losses}</td>
      <td class="${r.wr >= .55 ? 'good' : r.wr <= .45 ? 'bad' : ''}">${pct(r.wr)}</td><td>${r.score.toFixed(2)}</td></tr>`).join('')}</tbody></table></div>`;
}

function renderUsage() {
  if (!U) return;
  const root = $('u-body');
  if (!U.labels[+uState.meta]) uState.meta = '0';
  const present = new Set(U.T.map(t => t.tier)), presentR = new Set(U.T.map(t => t.region));
  const tierList = [...TIERS, 'Other'].filter(t => present.has(t)), regionList = [...REGIONS, 'Other'].filter(r => presentR.has(r));
  const { rows, games, tcount } = compute();
  const q = uState.q.trim().toLowerCase();
  let list = rows.filter(r => !q || r.name.toLowerCase().includes(q));
  sortRows(list, uState.sort, uState.dir);
  const shown = list.slice(0, uState.limit);
  const chip = (set, v, attr) => `<button class="chip ${set.has(v) ? 'on' : ''}" data-${attr}="${v}">${v}</button>`;
  const allT = !uState.tiers.size, allR = !uState.regions.size;
  const metaBtn = (l, i) => `<button data-meta="${i}" aria-pressed="${String(i) === uState.meta}"><span class="full">${escHtml(l)}</span><span class="abbr">${escHtml(i < 3 ? LEAGUE_ABBR[i] : l)}</span></button>`;

  root.innerHTML = `
    <div class="seg scroll" id="u-meta">${U.labels.map((l, i) => metaBtn(l, i)).join('')}</div>
    <div class="step-label">Tier</div>
    <div class="chips"><button class="chip ${allT ? 'on' : ''}" data-tier="*">All</button>${tierList.map(t => chip(uState.tiers, t, 'tier')).join('')}</div>
    <div class="step-label">Region</div>
    <div class="chips"><button class="chip ${allR ? 'on' : ''}" data-region="*">All</button>${regionList.map(r => chip(uState.regions, r, 'region')).join('')}</div>
    <div class="filters">
      <label>Search<input id="u-q" class="field" type="search" autocomplete="off" placeholder="Pokémon name" value="${escHtml(uState.q)}"></label>
    </div>
    <p class="caption">${escHtml(U.cycle)} · ${games.toLocaleString()} games across ${tcount} tournament${tcount === 1 ? '' : 's'} · ${list.length} Pokémon</p>
    ${tcount ? `${usageTableHtml(shown, uState.sort, uState.dir)}
      ${list.length > shown.length ? `<div class="actions"><button class="btn" id="u-more">Show ${Math.min(50, list.length - shown.length)} more</button></div>` : ''}
      <p class="caption">Score = winrate × ln(games), so a Pokémon with a big sample ranks above one with a lucky handful of games. Click a column to sort.</p>`
      : `<div class="empty">No bracket data for this meta with these filters.</div>`}
    ${Object.keys(U.unassigned).length ? `<details class="poke"><summary>Unassigned metas</summary><div class="inner"><p class="caption">These metas weren’t found in their tournament’s meta list, so their games are left out:</p><ul class="plain">${Object.entries(U.unassigned).map(([n, g]) => `<li>${escHtml(n)} (${g} games)</li>`).join('')}</ul></div></details>` : ''}
    ${U.failed?.length ? `<div class="msg warn">Couldn’t load: ${U.failed.map(escHtml).join('; ')}. Those tournaments are missing from the numbers.</div>` : ''}
    <div class="actions"><button class="linkbtn" id="u-refresh">Refresh data</button><span class="caption">Updated ${new Date(U.t).toLocaleString()}</span></div>`;
}

$('u-body').addEventListener('click', e => {
  const t = e.target.closest('button, th'); if (!t) return;
  const ds = t.dataset;
  if (ds.meta) uState.meta = ds.meta;
  else if (ds.tier) {
    if (ds.tier === '*') uState.tiers.clear();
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
