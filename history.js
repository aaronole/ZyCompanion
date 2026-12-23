'use strict';
/* Battle Frontier history: search a trainer, list every BF cycle / Battle Tower / Worlds round they played. */

/* "Battle Frontier: NA Mythical S3C1" -> S3C1, "...S2 Worlds: Pool 10" -> S2WC, "...S2 Battle Tower..." -> S2BT.
   Anything else (practice events, Little Cup Bonanza, ...) returns null and is left out. */
function standardizeName(name) {
  let m = name.match(/\bS(\d+)\s*C(\d+)\b/i) || name.match(/Season\s*(\d+)\W+Cycle\s*(\d+)/i);
  if (m) return `S${m[1]}C${m[2]}`;
  const sm = name.match(/\bS(\d+)\b|Season\s*(\d+)/i);
  if (!sm) return null;
  const s = sm[1] || sm[2];
  if (/\bWorlds\b|\bWC\b|World Championship/i.test(name)) return `S${s}WC`;
  if (/Battle Tower|\bBT\b/i.test(name)) {
    const n = name.match(/(?:Battle Tower|\bBT)\s*[-#]?\s*(\d+)/i);
    return `S${s}BT` + (n ? `-${n[1]}` : '');
  }
  return null;
}

const fmtScore = sc => (sc ? `${sc.wins ?? 0}-${sc.losses ?? 0}` : '');

function buildRows(tournaments) {
  const rows = [], excluded = new Set();
  for (const t of tournaments) {
    const raw = t.tournamentName || '';
    if (!raw.toLowerCase().includes('battle frontier')) continue;   // strictly Battle Frontier
    const cycle = standardizeName(raw);
    if (!cycle) { excluded.add(raw); continue; }                    // ...and only cycles, Battle Towers, Worlds
    // Only real rounds count: placeholder entries ([{}]) and rounds with no team are skipped
    const played = (t.battleParties || []).filter(p => 'round' in p && (p.battleParty || []).length);
    played.sort((a, b) => b.round - a.round);                       // last round on top; tournaments keep API order
    for (const p of played) {
      const score = fmtScore(p.score);
      if (score === '' || score === '0-0') continue;                // rounds that never happened
      rows.push({
        tid: t.id, tenant: t.tenantId, cycle, round: p.round, score, wins: p.score.wins ?? 0, losses: p.score.losses ?? 0,
        team: p.battleParty.map(m => ({ id: m.id, name: m.name, shadow: !!m.isShadow, dex: m.dexNumber })),
      });
    }
  }
  return { rows, excluded: [...excluded].sort() };
}

async function loadTournaments(id) {
  const profile = await zgJson(`/api/v2/trainer/${id}`);
  const out = [...(profile.tournaments?.items || [])];
  let next = profile.tournaments?.nextPage;
  while (next) {
    const page = await zgJson(next);
    out.push(...(page.items || []));
    next = page.nextPage;
  }
  return out;
}

const winrateText = rows => {
  const w = rows.reduce((a, r) => a + r.wins, 0), l = rows.reduce((a, r) => a + r.losses, 0);
  return w + l ? `Overall BF Winrate: ${(w / (w + l) * 100).toFixed(1)}%` : '';
};

function tableHtml(rows) {
  const body = rows.map(r => {
    const mons = [];
    for (let i = 0; i < 6; i++) {
      const m = r.team[i];
      mons.push(`<td class="sprite">${m ? `<div class="mon">${spriteImg(m.id, m.shadow, m.dex, m.name + (m.shadow ? ' (Shadow)' : ''))}</div>` : ''}</td>`);
    }
    return `<tr><td>${escHtml(r.cycle)}</td><td>${r.round}</td><td>${escHtml(r.score)}</td><td class="metacol" data-tid="${escHtml(r.tid || '')}" data-r="${r.round}"></td>${mons.join('')}</tr>`;
  }).join('');
  return `<table class="bf-table"><colgroup><col style="width:16%"><col style="width:11%"><col style="width:11%"><col class="metacol" style="width:14%"></colgroup>
    <thead><tr><th>Cycle</th><th>Round</th><th>Score</th><th class="metacol">Meta</th><th colspan="6"></th></tr></thead><tbody>${body}</tbody></table>`;
}

function csvFor(name, rows) {
  const q = v => `"${String(v).replace(/"/g, '""')}"`;
  const withMeta = rows.some(r => r.meta);
  const lines = [['Trainer', 'Cycle', 'Round', 'Score', ...(withMeta ? ['Meta'] : []), 'P1', 'P2', 'P3', 'P4', 'P5', 'P6'].join(',')];
  for (const r of rows) {
    const mons = Array.from({ length: 6 }, (_, i) => r.team[i] ? r.team[i].id + (r.team[i].shadow ? ' (S)' : '') : '');
    lines.push([name, r.cycle, r.round, r.score, ...(withMeta ? [r.meta || ''] : []), ...mons].map(q).join(','));
  }
  return lines.join('\n');
}

/* ---------- meta column (desktop only) ----------
   A trainer's profile doesn't say which meta each round was played in, but the tournament's bracket does: find the trainer's
   sets in that round and read the meta off them, then name it from the tournament's own meta list. Brackets are big, so this
   runs after the table is shown, a few at a time, and fills the column in as each tournament arrives. */
async function metasForTournament(tid, tenant, trainerId) {
  const base = `/api/v2/community/${tenant || BF_COMMUNITY}/tournament/${tid}`;
  const [info, br] = await Promise.all([zgJson(base), zgJson(base + '/brackets')]);
  const finder = metaSlotFinder(info.teamMetas), out = {};
  for (const rd of br.rounds || []) for (const mu of rd.matchups || []) for (const sm of mu.subMatchups || [])
    for (const p of [sm.participant1, sm.participant2]) {
      if (!p || p.id !== trainerId || out[rd.round] !== undefined) continue;
      const slot = finder.slot(p.meta);
      if (slot >= 0) out[rd.round] = { label: metaLabel(slot, finder.metas[slot].name), slot };
    }
  return out;
}
async function fillMetas(trainer, rows, my) {
  if (!matchMedia('(min-width: 601px)').matches) return;          // mobile hides the column, so skip the downloads
  const tids = [...new Set(rows.map(r => r.tid).filter(Boolean))];
  const queue = tids.slice();
  const worker = async () => {
    while (queue.length) {
      const tid = queue.shift();
      try {
        const sample = rows.find(r => r.tid === tid);
        const byRound = await metasForTournament(tid, sample.tenant, trainer.id);
        if (my !== hToken) return;
        for (const r of rows) if (r.tid === tid && byRound[r.round]) {
          r.meta = byRound[r.round].label; r.metaSlot = byRound[r.round].slot;
          const cell = hout.querySelector(`td.metacol[data-tid="${tid}"][data-r="${r.round}"]`);
          if (cell) cell.textContent = r.meta;
        }
      } catch (e) { /* leave this tournament's cells empty */ }
    }
  };
  await Promise.all(Array.from({ length: 3 }, worker));
}

/* ---------- page ---------- */
const hq = $('h-query'), hout = $('h-out'), hstatus = $('h-status'), hpick = $('h-pick');
let hToken = 0;

function hMsg(html, kind = 'info') { hstatus.innerHTML = html ? `<div class="msg ${kind}">${html}</div>` : ''; }

async function searchTrainer(query) {
  const my = ++hToken;
  hout.innerHTML = ''; hpick.innerHTML = ''; hMsg('');
  query = query.trim();
  if (!query) return;
  hMsg('Searching…');
  let matches;
  try {
    const data = await zgJson(`/api/v2/trainers?filter=name=*${encodeURIComponent(query)}&page=1&count=20`);
    matches = data.items || [];
  } catch (e) { if (my === hToken) hMsg(`Couldn’t reach Zygarden (${escHtml(e.message)}). Please try again in a moment.`, 'warn'); return; }
  if (my !== hToken) return;
  if (!matches.length) { hMsg('Trainer not found.', 'warn'); return; }
  const exact = matches.filter(t => t.name.toLowerCase() === query.toLowerCase());
  const candidates = exact.length ? exact : matches;
  if (candidates.length === 1) return showTrainer(candidates[0]);
  hMsg('');
  hpick.innerHTML = `<div class="step-label">Multiple trainers found. Pick one:</div><div class="picker">${
    candidates.map((t, i) => `<button class="pick" data-i="${i}">${escHtml(t.name)}</button>`).join('')}</div>`;
  hpick.onclick = e => {
    const b = e.target.closest('.pick'); if (!b) return;
    hpick.innerHTML = ''; showTrainer(candidates[+b.dataset.i]);
  };
}

async function showTrainer(trainer) {
  const my = ++hToken;
  hMsg(`Loading ${escHtml(trainer.name)}’s history…`);
  let tournaments;
  try { tournaments = await loadTournaments(trainer.id); }
  catch (e) { if (my === hToken) hMsg(`Couldn’t load that trainer’s history (${escHtml(e.message)}). Please try again.`, 'warn'); return; }
  if (my !== hToken) return;
  const { rows, excluded } = buildRows(tournaments);
  hMsg('');
  if (!rows.length) { hMsg(`No Battle Frontier history found for ${escHtml(trainer.name)}.`); return; }
  hout.innerHTML = `
    <div class="result-line"><h2>${escHtml(trainer.name)}</h2><h2 class="wr">${escHtml(winrateText(rows))}</h2></div>
    <div id="h-hist"><div class="tablewrap">${tableHtml(rows)}</div>
    <div class="actions"><button class="btn" id="h-csv">Download as CSV</button></div></div>
    <div id="h-trends" class="hidden"></div>
    ${excluded.length ? `<details class="poke"><summary>Excluded events</summary><div class="inner"><p class="caption">These have “Battle Frontier” in the name but aren’t a cycle, Battle Tower, or Worlds:</p><ul class="plain">${excluded.map(n => `<li>${escHtml(n)}</li>`).join('')}</ul></div></details>` : ''}`;
  $('h-csv').onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csvFor(trainer.name, rows)], { type: 'text/csv' }));
    a.download = `${trainer.name}_history.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  history.replaceState(null, '', '#history/' + encodeURIComponent(trainer.name));
  fillMetas(trainer, rows, my);
  setupTrends(trainer, rows, my);
}

/* View Trends button: for any trainer with a finished round in the current event.
   A meta picker at the top chooses which meta's rounds and trends to show (a single option if they only played one). */
async function ensureMetas(trainer, cur) {
  const need = [...new Set(cur.filter(r => !r.meta).map(r => r.tid))].filter(Boolean);
  await Promise.all(need.map(async tid => {
    try {
      const byRound = await metasForTournament(tid, cur.find(r => r.tid === tid).tenant, trainer.id);
      for (const r of cur) if (r.tid === tid && byRound[r.round]) { r.meta = byRound[r.round].label; r.metaSlot = byRound[r.round].slot; }
    } catch (e) { /* no meta info: the trainer's rounds are shown together */ }
  }));
}
async function setupTrends(trainer, rows, my) {
  let key;
  try { key = (await discoverEvent()).key; } catch (e) { return; }
  if (my !== hToken) return;
  const cur = currentEventRows(rows, key);
  if (!cur.length) return;   // nothing finished in the current event yet
  const line = hout.querySelector('.result-line'); if (!line) return;
  const btn = document.createElement('button');
  btn.className = 'btn sm trends-btn'; btn.textContent = 'View Trends'; btn.setAttribute('aria-pressed', 'false');
  line.insertBefore(btn, line.querySelector('.wr'));
  const tr = $('h-trends');
  let sel = null, ready = false;
  const render = () => {
    const metas = [...new Map(cur.filter(r => r.meta).map(r => [r.meta, r.metaSlot])).entries()].sort((a, b) => a[1] - b[1]);
    const multi = metas.length > 1, hasMeta = metas.length > 0;
    if (hasMeta && !metas.some(m => m[0] === sel)) sel = [...cur].reverse().find(r => r.meta)?.meta;   // start on the latest round's meta
    const shown = hasMeta ? cur.filter(r => r.meta === sel) : cur;
    const picker = hasMeta ? `<div class="seg scroll tr-picker">${metas.map(([name, slot]) =>
      `<button data-trmeta="${escHtml(name)}" aria-pressed="${name === sel}"><span class="full">${escHtml(name)}</span><span class="abbr">${escHtml(slot < 3 ? LEAGUE_ABBR[slot] : name)}</span></button>`).join('')}</div>` : '';
    tr.innerHTML = picker + trendsHtml(shown, key, hasMeta ? sel : '');
  };
  tr.onclick = e => { const b = e.target.closest('[data-trmeta]'); if (b) { sel = b.dataset.trmeta; render(); } };
  btn.onclick = async () => {
    const on = btn.getAttribute('aria-pressed') !== 'true';
    btn.setAttribute('aria-pressed', on);
    btn.textContent = on ? 'Hide Trends' : 'View Trends';
    $('h-hist').classList.toggle('hidden', on); tr.classList.toggle('hidden', !on);
    if (on && !ready) {
      tr.innerHTML = '<p class="caption">Loading…</p>';
      await ensureMetas(trainer, cur);
      if (my !== hToken) return;
      ready = true;
    }
    if (on) render();
  };
}

$('h-form').addEventListener('submit', e => { e.preventDefault(); searchTrainer(hq.value); hq.blur(); });
