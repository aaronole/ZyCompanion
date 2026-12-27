'use strict';
/* Single Tournament: search Zygarden's tournaments (all communities), then show usage and winrate for the one picked.
   Same counting and table as Meta Usage. A one-meta tournament is counted as a whole; with several metas
   (team tournaments) each meta gets its own numbers. No tier or region filters. */

const T_STATUSES = [
  ['Pending', ['draft', 'pending', 'readyToStart']],
  ['Ongoing', ['inProgress', 'readyToProgress', 'awaitMatchupReveal', 'teamUpdating', 'battlePartyUpdating', 'readyToFinish']],
  ['Completed', ['complete']],
];
const T_PAGE = 20;
const tSearch = { q: '', on: new Set(T_STATUSES.map(s => s[0])), items: [], page: 0, pages: 0, total: 0, token: 0 };
let tView = null, tToken = 0;      // the open tournament

const statusGroup = s => T_STATUSES.find(g => g[1].includes(s))?.[0] || s || '';
const fmtDate = d => d ? new Date(d).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '';
const tStatus = html => { $('t-status').innerHTML = html; };

/* ---------- search ---------- */
function searchPath(page) {
  const q = tSearch.q.replace(/[(),|]/g, ' ').replace(/\s+/g, ' ').trim();   // these would break Zygarden's filter syntax
  const status = T_STATUSES.filter(g => tSearch.on.has(g[0])).flatMap(g => g[1]).map(s => 'status=' + s).join('|');
  const filter = [q ? 'name=*' + q : '', `(${status})`].filter(Boolean).join(',');
  return `/api/v2/tournaments?filter=${encodeURIComponent(filter).replace(/\*/g, '%2A')}&page=${page}&count=${T_PAGE}`;
}

async function runSearch(more) {
  const my = ++tSearch.token;
  if (!more) { tSearch.items = []; tSearch.page = 0; closeTournament(); }
  if (!tSearch.on.size) { $('t-list').innerHTML = ''; tStatus('<div class="msg info">Pick at least one status.</div>'); return; }
  tStatus('<p class="caption">Searching…</p>');
  try {
    const path = searchPath(tSearch.page + 1);
    ZG_CACHE.delete(ZG_ORIGIN + path);                                        // statuses change, so always ask again
    const data = await zgJson(path);
    if (my !== tSearch.token) return;
    tSearch.page++; tSearch.pages = data.totalPages || 1; tSearch.total = data.totalCount ?? 0;
    tSearch.items.push(...(data.items || []));
    tStatus('');
    renderResults();
  } catch (e) {
    if (my !== tSearch.token) return;
    tStatus(`<div class="msg warn">Couldn’t search Zygarden${e?.message ? ' — ' + escHtml(e.message) : ''}.</div>`);
  }
}

function renderResults() {
  const { items, total, page, pages } = tSearch;
  $('t-list').innerHTML = !items.length ? '<div class="empty">No tournaments found.</div>' :
    `<div class="step-label">${total} tournament${total === 1 ? '' : 's'}</div><div class="picker">${items.map((it, i) =>
      `<button class="pick" data-i="${i}">${escHtml(it.name)}<small>${[statusGroup(it.status), fmtDate(it.startDate), `${it.participantCount ?? 0} players`, it.createdBy?.name].filter(Boolean).map(escHtml).join(' · ')}</small></button>`).join('')}</div>` +
    (page < pages ? '<div class="actions"><button class="btn" id="t-more">Show more</button></div>' : '');
}

/* ---------- one tournament ---------- */
function closeTournament() { tToken++; tView = null; $('t-view').innerHTML = ''; $('t-list').classList.remove('hidden'); }

/* A set counts when a full match was played */
function fullMatch(s1, s2, info) {
  const best = info.bestOfX || 3;
  return info.playAllBattles ? s1 + s2 === best : Math.max(s1, s2) >= Math.ceil(best / 2);
}

function tournamentBuckets(info, data) {
  const metas = uniqMetas(info.teamMetas), single = metas.length <= 1;
  const bf = info.tenantId === BF_COMMUNITY;                                  // only Battle Frontier has the fixed GL/UL/ML order
  const finder = metaSlotFinder(info.teamMetas), buckets = new Map(), dict = {};
  const rounds = [...(data.rounds || []), ...(data.topCutRounds || []).filter(r => r.matchups)];
  for (const round of rounds) for (const matchup of round.matchups || []) for (const sm of matchup.subMatchups || [matchup]) {
    const p1 = sm.participant1, p2 = sm.participant2;
    if (p1?.name == null || p2?.name == null || typeof sm.score1 !== 'number' || typeof sm.score2 !== 'number' ||
        !fullMatch(sm.score1, sm.score2, info)) continue;
    let key = 'all', label, abbr, order = 0;
    if (single) label = abbr = cleanMetaName((metas[0] || info.meta || p1.meta)?.name) || 'All';
    else {
      const meta = p1.meta; if (!meta) continue;
      const slot = finder.slot(meta), name = slot >= 0 ? finder.metas[slot].name : meta.name;
      key = slot >= 0 ? slot : meta.id; order = slot >= 0 ? slot : 99;
      label = bf && slot >= 0 ? metaLabel(slot, name) : cleanMetaName(name);
      abbr = bf && slot >= 0 && slot < 3 ? LEAGUE_ABBR[slot] : label;
    }
    const b = buckets.get(key) || { label, abbr, order, games: 0, mons: {} };
    buckets.set(key, b);
    const games = sm.score1 + sm.score2;
    b.games += games;
    for (const [p, wins] of [[p1, sm.score1], [p2, sm.score2]]) for (const m of p.roster || []) {
      const pk = (m.id || String(m.name).toLowerCase()) + (m.isShadow ? '|s' : '');
      if (!dict[pk]) dict[pk] = { id: m.id, name: m.name, shadow: !!m.isShadow, dex: m.dexEntry ?? m.dexNumber };
      const c = b.mons[pk] || (b.mons[pk] = [0, 0, 0]);
      c[0] += games; c[1] += wins; c[2] += games - wins;
    }
  }
  return { buckets: [...buckets.values()].sort((a, b) => a.order - b.order), dict };
}

async function openTournament(item) {
  const my = ++tToken;
  $('t-list').classList.add('hidden');
  $('t-view').innerHTML = `${backBtn}<p class="caption">Loading ${escHtml(item.name)}…</p>`;
  window.scrollTo(0, 0);
  const base = item.detailsLink || `/api/v2/${item.tenantType || 'community'}/${item.tenantId}/tournament/${item.id}`;
  for (const u of [base, base + '/brackets']) ZG_CACHE.delete(u.startsWith('http') ? viaRelay(u) : ZG_ORIGIN + u);
  try {
    const [info, data] = await Promise.all([zgJson(base), zgJson(base + '/brackets').catch(e => ({ error: e?.message || 'unknown error' }))]);
    if (my !== tToken) return;
    tView = { info, error: data.error, ...tournamentBuckets(info, data), sel: 0, q: '', sort: 'score', dir: -1, limit: 50 };
    renderTournament();
  } catch (e) {
    if (my !== tToken) return;
    $('t-view').innerHTML = `${backBtn}<div class="msg warn">Couldn’t load this tournament${e?.message ? ' — ' + escHtml(e.message) : ''}.</div>`;
  }
}
const backBtn = '<div class="t-back"><button class="linkbtn" id="t-back">‹ Back to results</button></div>';

function renderTournament() {
  const { info, buckets, dict, sel } = tView;
  const b = buckets[sel];
  const names = buckets.length ? buckets : uniqMetas(info.teamMetas?.length ? info.teamMetas : [info.meta]).map(m => ({ label: cleanMetaName(m.name), abbr: cleanMetaName(m.name) }));
  const picker = names.length ? `<div class="seg scroll">${names.map((m, i) =>
    `<button data-tmeta="${i}" aria-pressed="${i === sel || names.length === 1}"><span class="full">${escHtml(m.label)}</span><span class="abbr">${escHtml(m.abbr)}</span></button>`).join('')}</div>` : '';

  const rows = b ? Object.entries(b.mons).map(([pk, [plays, wins, losses]]) => {
    const wr = wins / plays;
    return { pk, ...dict[pk], plays, wins, losses, usage: plays / (b.games * 2), wr, score: wr * Math.log(plays) };
  }) : [];
  const q = tView.q.trim().toLowerCase();
  const list = sortRows(rows.filter(r => !q || r.name.toLowerCase().includes(q)), tView.sort, tView.dir);
  const shown = list.slice(0, tView.limit);

  $('t-view').innerHTML = `${backBtn}
    <h2 class="t-name">${escHtml(info.name)}</h2>
    <p class="caption">${[statusGroup(info.status), fmtDate(info.startDate), `${(info.participants?.length ?? 0) + (info.removedParticipants?.length ?? 0)} players`, info.round ? 'Round ' + info.round : ''].filter(Boolean).map(escHtml).join(' · ')}</p>
    ${picker}
    ${b ? `<div class="filters"><label>Search<input id="t-q" class="field" type="search" autocomplete="off" placeholder="Pokémon name" value="${escHtml(tView.q)}"></label></div>
      <p class="caption">${b.games.toLocaleString()} games · ${list.length} Pokémon</p>
      ${usageTableHtml(shown, tView.sort, tView.dir)}
      ${list.length > shown.length ? `<div class="actions"><button class="btn" id="t-showmore">Show ${Math.min(50, list.length - shown.length)} more</button></div>` : ''}
      <p class="caption">Score = winrate × ln(games). Click a column to sort.</p>`
    : `<div class="empty">${tView.error ? 'Couldn’t load the brackets for this tournament (' + escHtml(tView.error) + ').' : 'No finished matches to count yet.'}</div>`}`;
}

/* ---------- events ---------- */
$('t-form').addEventListener('submit', e => { e.preventDefault(); tSearch.q = $('t-query').value; $('t-query').blur(); runSearch(false); });
$('t-chips').addEventListener('click', e => {
  const c = e.target.closest('[data-status]'); if (!c) return;
  const s = c.dataset.status;
  tSearch.on.has(s) ? tSearch.on.delete(s) : tSearch.on.add(s);
  c.classList.toggle('on', tSearch.on.has(s)); c.setAttribute('aria-pressed', tSearch.on.has(s));
  if (tSearch.page || tSearch.q) { tSearch.q = $('t-query').value; runSearch(false); }
});
$('t-list').addEventListener('click', e => {
  if (e.target.closest('#t-more')) { runSearch(true); return; }
  const p = e.target.closest('[data-i]'); if (p) openTournament(tSearch.items[+p.dataset.i]);
});
$('t-view').addEventListener('click', e => {
  const t = e.target.closest('button, th'); if (!t) return;
  if (t.id === 't-back') { closeTournament(); return; }
  if (!tView) return;
  const ds = t.dataset;
  if (ds.tmeta) { tView.sel = +ds.tmeta; tView.limit = 50; }
  else if (ds.sort) { tView.dir = tView.sort === ds.sort ? -tView.dir : (ds.sort === 'name' ? 1 : -1); tView.sort = ds.sort; }
  else if (t.id === 't-showmore') tView.limit += 50;
  else return;
  renderTournament();
});
$('t-view').addEventListener('input', e => {
  if (e.target.id !== 't-q') return;
  tView.q = e.target.value; tView.limit = 50;
  const pos = e.target.selectionStart; renderTournament();
  const el = $('t-q'); el.focus(); try { el.setSelectionRange(pos, pos); } catch {}
});

$('t-chips').innerHTML = T_STATUSES.map(([s]) => `<button type="button" class="chip on" data-status="${s}" aria-pressed="true">${s}</button>`).join('');
