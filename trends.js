'use strict';
/* View Trends: the trainer's teams in the current event, round by round, plus the Pokémon worth noticing.
   Only finished rounds (3 games played) count; a round in progress would look like a 1-0 "win". */

const TREND_MIN_ROUNDS = 2;      // "exclusively winning/losing" and winrate trends need at least this many rounds with the Pokémon
const TREND_BROUGHT = 3;         // "brought X times" starts here
const TREND_WINRATE_GAP = 0.15;  // 15 percentage points above / below the trainer's own game winrate

const currentEventRows = (rows, key) => rows.filter(r => r.cycle.replace(/-\d+$/, '') === key && r.wins + r.losses >= 3)
  .sort((a, b) => a.round - b.round);

function analyzeTrends(cur) {
  const total = { w: 0, l: 0 };
  const mons = new Map();
  for (const r of cur) {
    total.w += r.wins; total.l += r.losses;
    const seen = new Set();
    for (const m of r.team) {
      const k = m.id + (m.shadow ? '|s' : '');
      if (seen.has(k)) continue; seen.add(k);
      const s = mons.get(k) || { m, rounds: 0, rw: 0, rl: 0, w: 0, l: 0 };
      s.rounds++; s.w += r.wins; s.l += r.losses;
      if (r.wins > r.losses) s.rw++; else if (r.wins < r.losses) s.rl++;
      mons.set(k, s);
    }
  }
  const avg = total.w + total.l ? total.w / (total.w + total.l) : 0, n = cur.length;
  const winRounds = cur.filter(r => r.wins > r.losses).length, lossRounds = cur.filter(r => r.wins < r.losses).length;
  const tiles = [];
  for (const s of mons.values()) {
    const wr = s.w + s.l ? s.w / (s.w + s.l) : 0, rec = `${s.w}–${s.l}`;
    const used = s.rounds >= TREND_BROUGHT ? (s.rounds === n ? 'brought every round' : `brought ${s.rounds} times`) : null;
    const pos = [], neg = [];
    // exclusive = on EVERY winning team, on NO losing team, and there is at least one loss it sat out (else it proves nothing); or the reverse
    if (s.rounds >= TREND_MIN_ROUNDS && s.rw === winRounds && s.rl === 0 && lossRounds > 0) pos.push('exclusively winning');
    if (s.rounds >= TREND_MIN_ROUNDS && s.rl === lossRounds && s.rw === 0 && winRounds > 0) neg.push('exclusively losing');
    if (s.rounds >= TREND_MIN_ROUNDS && wr - avg >= TREND_WINRATE_GAP - 1e-9) pos.push(`${(wr * 100).toFixed(1)}% winrate (${rec})`);
    if (s.rounds >= TREND_MIN_ROUNDS && avg - wr >= TREND_WINRATE_GAP - 1e-9) neg.push(`${(wr * 100).toFixed(1)}% winrate (${rec})`);
    // "brought" is neutral: it rides with the green tile, or the red one when that is the only tile
    const good = pos.length || (used && !neg.length);
    if (good) tiles.push({ kind: 'good', m: s.m, rounds: s.rounds, lines: [used, ...pos].filter(Boolean) });
    if (neg.length) tiles.push({ kind: 'bad', m: s.m, rounds: s.rounds, lines: [...(!pos.length && used ? [used] : []), ...neg] });
  }
  tiles.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'good' ? -1 : 1) || b.rounds - a.rounds || a.m.name.localeCompare(b.m.name));
  return { tiles, avg, total };
}

function trendsHtml(cur, key, metaName) {
  const { tiles, avg } = analyzeTrends(cur);
  const multi = new Set(cur.map(r => r.tid)).size > 1;
  const nm = m => escHtml(m.name + (m.shadow ? ' (Shadow)' : ''));
  const cards = cur.map(r => {
    const cls = r.wins > r.losses ? 'win' : r.wins < r.losses ? 'loss' : '';
    return `<div class="tr-card ${cls}"><div class="tr-head">${multi ? escHtml(r.cycle) + ' · ' : ''}Round ${r.round} · ${escHtml(r.score)}</div>
      <div class="tr-grid">${r.team.map(m => `<div class="tr-mon"><div class="mon">${spriteImg(m.id, m.shadow, m.dex, m.name + (m.shadow ? ' (Shadow)' : ''))}</div><span>${nm(m)}</span></div>`).join('')}</div></div>`;
  }).join('');
  const tileHtml = tiles.map(t => `<div class="tr-tile ${t.kind}"><div class="mon">${spriteImg(t.m.id, t.m.shadow, t.m.dex, t.m.name)}</div><b>${nm(t.m)}</b>${t.lines.map(l => `<small>${escHtml(l)}</small>`).join('')}</div>`).join('');
  return `<div class="step-label">Team history · ${escHtml(key)}${metaName ? ' · ' + escHtml(metaName) : ''}</div>${cards}
    <div class="step-label">Trends <span class="tr-avg">· ${(avg * 100).toFixed(1)}% winrate${metaName ? ' in ' + escHtml(metaName) : ''} this cycle</span></div>
    ${tiles.length ? `<div class="tr-tiles">${tileHtml}</div>` : '<p class="caption">No notable trends found.</p>'}`;
}
