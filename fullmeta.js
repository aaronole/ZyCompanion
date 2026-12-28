'use strict';
/* Full Meta: usage and winrate across every solo tournament played in one meta.
   1. Search Zygarden for all solo tournaments that are ongoing or completed (no pending ones).
   2. Read each tournament's page once to learn its meta, and remember that in this browser.
   3. Only after a meta is picked, load the brackets of its tournaments and add them up. */

const FM_KEY = 'zc-tmeta-v1';            // tournament id -> its meta and match rules, saved for later visits
const FM_PAGE = 50;
const FM_FILTER = '(' + ['inProgress', 'readyToProgress', 'awaitMatchupReveal', 'teamUpdating', 'battlePartyUpdating', 'readyToFinish', 'complete']
  .map(s => 'status=' + s).join('|') + '),(formatType=solo)';
let fm = null, fmLoading = false, fmToken = 0;

// fetch without keeping the (large) response in memory, with one retry
async function fmGet(pathOrUrl) {
  const key = pathOrUrl.startsWith('http') ? viaRelay(pathOrUrl) : ZG_ORIGIN + pathOrUrl;
  ZG_CACHE.delete(key);
  try { return await zgJson(pathOrUrl); }
  catch (e) { await new Promise(r => setTimeout(r, 1200)); return await zgJson(pathOrUrl); }
  finally { ZG_CACHE.delete(key); }
}
const fmUrl = it => it.detailsLink || `/api/v2/${it.tenantType || 'community'}/${it.tenantId}/tournament/${it.id}`;

async function fmPool(list, fn) {
  const queue = list.slice();
  await Promise.all(Array.from({ length: 5 }, async () => { while (queue.length) await fn(queue.shift()); }));
}
function fmProgress(done, total, text) {
  const bar = $('f-bar'); if (!bar) return;
  bar.style.width = (total ? Math.max(3, done / total * 100) : 3) + '%'; $('f-progress').textContent = text;
}
const fmLoadingHtml = '<div class="progress"><div id="f-bar" style="width:3%"></div></div><p class="progress-label" id="f-progress">Searching tournaments…</p>';

/* ---------- step 1 and 2: find the tournaments and their metas ---------- */
async function loadFullMeta() {
  if (fm || fmLoading) return;
  fmLoading = true;
  const root = $('o-full');
  root.innerHTML = fmLoadingHtml;
  try {
    const items = new Map();
    for (let page = 1, pages = 1; page <= pages; page++) {
      const data = await fmGet(`/api/v2/tournaments?filter=${encodeURIComponent(FM_FILTER)}&page=${page}&count=${FM_PAGE}`);
      pages = data.totalPages || 1;
      for (const it of data.items || []) items.set(it.id, it);
      fmProgress(page, pages, `Searching tournaments… page ${page} of ${pages}`);
    }
    const saved = store.get(FM_KEY) || {};
    const todo = [...items.values()].filter(it => !saved[it.id]);
    let done = 0, failed = 0;
    await fmPool(todo, async it => {
      try {
        const info = await fmGet(fmUrl(it));
        const meta = info.meta;
        if (meta?.name) saved[it.id] = { n: cleanMetaName(meta.name), cp: meta.cpLimit || 0, best: info.bestOfX || 3, all: !!info.playAllBattles };
      } catch (e) { failed++; }
      done++; fmProgress(done, todo.length, `Reading each tournament’s meta… ${done} of ${todo.length}`);
      if (done % 25 === 0) store.set(FM_KEY, saved);                       // keep progress if the page is closed
    });
    store.set(FM_KEY, saved);

    const metas = new Map();
    for (const it of items.values()) {
      const s = saved[it.id]; if (!s) continue;
      const key = s.n.toLowerCase() + '|' + s.cp;
      const m = metas.get(key) || { key, name: s.n, cp: s.cp, list: [] };
      m.list.push({ ...it, rules: s }); metas.set(key, m);
    }
    const list = [...metas.values()].sort((a, b) => b.list.length - a.list.length || a.name.localeCompare(b.name));
    // two metas can share a name with different CP limits
    for (const m of list) m.label = list.some(o => o !== m && o.name === m.name) ? `${m.name} (${m.cp})` : m.name;
    fm = { metas: list, total: items.size, failed, sel: null, data: new Map(), q: '', find: '', sort: 'score', dir: -1, limit: 50 };
    renderFullMeta();
  } catch (e) {
    root.innerHTML = `<div class="msg warn">Couldn’t load tournaments from Zygarden${e?.message ? ' — ' + escHtml(e.message) : ''}. <button class="linkbtn" id="f-refresh">Try again</button></div>`;
  }
  fmLoading = false;
}

/* ---------- step 3: brackets for the picked meta ---------- */
async function pickMeta(key) {
  const meta = fm.metas.find(m => m.key === key); if (!meta) return;
  const my = ++fmToken, view = fm;
  view.sel = key; view.q = ''; view.limit = 50;
  renderFullMeta();
  if (view.data.has(key)) return;
  const total = { games: 0, mons: {}, dict: {}, used: 0, failed: 0 };
  let done = 0;
  await fmPool(meta.list, async it => {
    if (my !== fmToken) return;                                             // another meta was picked
    try {
      const data = await fmGet(fmUrl(it) + '/brackets');
      const { buckets, dict } = tournamentBuckets({ bestOfX: it.rules.best, playAllBattles: it.rules.all, meta: { name: meta.name }, teamMetas: [] }, data);
      const b = buckets[0];
      if (b) {
        total.used++; total.games += b.games; Object.assign(total.dict, dict);
        for (const [pk, c] of Object.entries(b.mons)) { const a = total.mons[pk] || (total.mons[pk] = [0, 0, 0]); a[0] += c[0]; a[1] += c[1]; a[2] += c[2]; }
      }
    } catch (e) { total.failed++; }
    done++; if (my === fmToken) fmProgress(done, meta.list.length, `Loading brackets… ${done} of ${meta.list.length}`);
  });
  if (my !== fmToken || fm !== view) return;
  view.data.set(key, total);
  renderFullMeta();
}

function renderFullMeta() {
  const { metas, sel, data, total, failed } = fm;
  const find = fm.find.trim().toLowerCase();
  const chips = metas.filter(m => !find || m.label.toLowerCase().includes(find) || m.key === sel)
    .map(m => `<button class="chip ${m.key === sel ? 'on' : ''}" data-fmeta="${escHtml(m.key)}">${escHtml(m.label)} <span class="n">${m.list.length}</span></button>`).join('');
  const b = sel && data.get(sel);
  let body = sel ? fmLoadingHtml : '<p class="caption">Pick a meta to build its report.</p>';
  if (b) {
    const rows = Object.entries(b.mons).map(([pk, [plays, wins, losses]]) => {
      const wr = wins / plays;
      return { pk, ...b.dict[pk], plays, wins, losses, usage: plays / (b.games * 2), wr, score: wr * Math.log(plays) };
    });
    const q = fm.q.trim().toLowerCase();
    const list = sortRows(rows.filter(r => !q || r.name.toLowerCase().includes(q)), fm.sort, fm.dir);
    const shown = list.slice(0, fm.limit);
    body = (b.games ? `<div class="filters"><label>Search<input id="f-q" class="field" type="search" autocomplete="off" placeholder="Pokémon name" value="${escHtml(fm.q)}"></label></div>
      <p class="caption">${b.games.toLocaleString()} games across ${b.used} tournament${b.used === 1 ? '' : 's'} · ${list.length} Pokémon</p>
      ${usageTableHtml(shown, fm.sort, fm.dir)}
      ${list.length > shown.length ? `<div class="actions"><button class="btn" id="f-more">Show ${Math.min(50, list.length - shown.length)} more</button></div>` : ''}
      <p class="caption">Score = winrate × ln(games). Click a column to sort.</p>` : '<div class="empty">No finished matches to count in this meta yet.</div>')
      + (b.failed ? `<div class="msg warn">Couldn’t load the brackets of ${b.failed} tournament${b.failed === 1 ? '' : 's'}; they’re missing from these numbers.</div>` : '');
  }
  $('o-full').innerHTML = `
    <div class="step-label">Meta · ${total} solo tournaments</div>
    ${metas.length > 12 ? `<input id="f-find" class="field fm-find" type="search" autocomplete="off" placeholder="Filter metas" aria-label="Filter metas" value="${escHtml(fm.find)}">` : ''}
    <div class="chips fm-chips">${chips}</div>
    ${failed ? `<p class="caption">${failed} tournament${failed === 1 ? '' : 's'} couldn’t be read and will be tried again next time.</p>` : ''}
    ${body}
    <div class="actions"><button class="linkbtn" id="f-refresh">Refresh data</button></div>`;
}

$('o-full').addEventListener('click', e => {
  const t = e.target.closest('button, th'); if (!t) return;
  if (t.id === 'f-refresh') { fm = null; fmToken++; loadFullMeta(); return; }
  if (!fm) return;
  const ds = t.dataset;
  if (ds.fmeta) { pickMeta(ds.fmeta); return; }
  if (ds.sort) { fm.dir = fm.sort === ds.sort ? -fm.dir : (ds.sort === 'name' ? 1 : -1); fm.sort = ds.sort; }
  else if (t.id === 'f-more') fm.limit += 50;
  else return;
  renderFullMeta();
});
$('o-full').addEventListener('input', e => {
  const id = e.target.id; if (!fm || (id !== 'f-q' && id !== 'f-find')) return;
  if (id === 'f-q') { fm.q = e.target.value; fm.limit = 50; } else fm.find = e.target.value;
  const pos = e.target.selectionStart; renderFullMeta();
  const el = $(id); el.focus(); try { el.setSelectionRange(pos, pos); } catch {}
});
