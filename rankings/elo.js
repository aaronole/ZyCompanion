'use strict';
/* Rating math only: no page or network code, so it can be tested on its own.
   A "set" is {a, b, s, sweep, t, tier, region}: player ids, s = 1 if a won and 0 if b won, sweep = the loser won no
   games, t = sort time, tier and region = names or null. */

const BASE = 1500;
const K_NEW = 48, K_SETTLED = 32, NEW_SETS = 10;   // ratings move faster for a player's first 10 sets
/* How much a set counts by its margin. The winner always gains; a 3-0 moves ratings about 1.5x as far as a 2-1. */
const SWEEP = 1.25, CLOSE = 0.85;
const weightOf = x => (x.sweep ? SWEEP : CLOSE);
const expected = (ra, rb) => 1 / (1 + Math.pow(10, (rb - ra) / 400));

/* A player's home tier is the first tier they were seen in. null = only ever played untiered events. */
function homeTiers(sets) {
  const home = {};
  for (const x of [...sets].sort((m, n) => m.t - n.t)) {
    for (const id of [x.a, x.b]) {
      if (!(id in home)) home[id] = null;
      if (!home[id] && x.tier) home[id] = x.tier;
    }
  }
  return home;
}

/* How far apart are the tiers?
   Every player is modelled as (starting point of their home tier) + (their own skill), and both are fitted to all
   results at once. Tiers can only be compared through sets where players from different home tiers meet: players who
   promoted or dropped, Battle Towers and Worlds. With no such link, two tiers are left level. */
function fitTierOffsets(sets, tiers, weight = weightOf, iterations = 600) {
  const home = homeTiers(sets), C = Math.LN10 / 400;
  const SKILL_SD = 120, GAP_SD = 150;                     // how far players and neighbouring tiers are expected to differ
  const present = tiers.filter(t => Object.values(home).includes(t));
  const b = Object.fromEntries(present.map(t => [t, 0]));
  const u = Object.fromEntries(Object.keys(home).map(id => [id, 0]));
  const rating = id => (b[home[id]] || 0) + u[id];
  for (let it = 0; it < iterations; it++) {
    const gu = {}, hu = {}, gb = {}, hb = {};
    for (const id in u) { gu[id] = -u[id] / SKILL_SD ** 2; hu[id] = 1 / SKILL_SD ** 2; }
    present.forEach((t, i) => {
      gb[t] = 0; hb[t] = 1e-7;
      for (const n of [present[i - 1], present[i + 1]]) if (n) { gb[t] -= (b[t] - b[n]) / GAP_SD ** 2; hb[t] += 2 / GAP_SD ** 2; }
    });
    for (const x of sets) {
      const p = expected(rating(x.a), rating(x.b)), w = weight(x), g = w * C * (x.s - p), h = w * C * C * p * (1 - p);
      gu[x.a] += g; gu[x.b] -= g; hu[x.a] += h; hu[x.b] += h;
      const ta = home[x.a], tb = home[x.b];
      if (ta !== tb) {                                    // only cross-tier sets say anything about the tiers
        if (ta) { gb[ta] += g; hb[ta] += h; }
        if (tb) { gb[tb] -= g; hb[tb] += h; }
      }
    }
    for (const id in u) u[id] += 0.4 * gu[id] / hu[id];
    for (const t of present) b[t] += 0.4 * gb[t] / hb[t];
  }
  // centre so the average player starts at BASE
  const ids = Object.keys(home);
  const mean = ids.reduce((s, id) => s + (b[home[id]] || 0), 0) / (ids.length || 1);
  return Object.fromEntries(present.map(t => [t, Math.round(b[t] - mean)]));
}

/* Plain Elo, one update per set, oldest first. start(id) gives a player's starting rating.
   onPredict(chanceAWins, set, setsPlayedByA, setsPlayedByB) sees each set before it is applied. */
function runElo(sets, start, onPredict, weight = weightOf) {
  const P = {};
  const get = id => P[id] || (P[id] = { id, r: start(id), n: 0, w: 0, l: 0, tier: null, region: null });
  for (const x of [...sets].sort((m, n) => m.t - n.t)) {
    const a = get(x.a), b = get(x.b), p = expected(a.r, b.r);
    onPredict?.(p, x, a.n, b.n);
    const d = weight(x) * (x.s - p);
    a.r += (a.n < NEW_SETS ? K_NEW : K_SETTLED) * d;
    b.r -= (b.n < NEW_SETS ? K_NEW : K_SETTLED) * d;
    a.n++; b.n++; a.w += x.s; a.l += 1 - x.s; b.w += 1 - x.s; b.l += x.s;
    if (x.tier) a.tier = b.tier = x.tier;
    if (x.region) a.region = b.region = x.region;              // the newest event that names a region wins
  }
  return P;
}

/* How often would the higher-rated player have won the newest quarter of sets? Tier starting points are fitted on the
   older three quarters only, so the test sets are unseen. */
function backtest(sets, tiers, fixed) {
  const ordered = [...sets].sort((m, n) => m.t - n.t);
  const cut = Math.floor(ordered.length * 0.75), test = new Set(ordered.slice(cut));
  const home = homeTiers(ordered);
  const offsets = fixed || fitTierOffsets(ordered.slice(0, cut), tiers);
  const even = () => 1;                                       // every set counts the same, whatever the score
  const plain = fixed || fitTierOffsets(ordered.slice(0, cut), tiers, even);
  const tieredStart = o => id => BASE + (o[home[id]] || 0);
  const score = (start, weight) => {
    let n = 0, hit = 0, loss = 0;
    runElo(ordered, start, (p, x, na, nb) => {
      if (!test.has(x) || na < 3 || nb < 3) return;
      n++;
      hit += Math.abs(p - 0.5) < 1e-9 ? 0.5 : (p > 0.5) === (x.s === 1) ? 1 : 0;
      loss -= Math.log(x.s ? p : 1 - p);
    }, weight);
    return { n, acc: n ? hit / n : 0, loss: n ? loss / n : 0 };
  };
  return { flat: score(() => BASE), tiered: score(tieredStart(offsets)), noMargin: score(tieredStart(plain), even) };
}

if (typeof module !== 'undefined') module.exports = { BASE, expected, homeTiers, fitTierOffsets, runElo, backtest };
