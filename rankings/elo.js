'use strict';
/* Rating math only: no page or network code, so it can be tested on its own.
   A "set" is {a, b, s, sweep, t, tier, region}: player ids, s = 1 if a won the match and 0 if b did, sweep = the loser won no games, t = sort time, tier and region = names or null. */

const BASE = 1500;
const K_NEW = 48, K_SETTLED = 32, NEW_SETS = 10;   // ratings move faster for a player's first 10 sets
/* How much a set counts by its margin. The winner always gains; a 3-0 moves ratings twice as far as a 2-1. */
const SWEEP = 1.5, CLOSE = 0.75;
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
function fitTierOffsets(sets, tiers, weightFor = weightOf, iterations = 600) {
  const home = homeTiers(sets), C = Math.LN10 / 400;
  const SKILL_SD = 120, GAP_SD = 150;                     // how far players and neighbouring tiers are expected to differ
  const present = tiers.filter(t => Object.values(home).includes(t));
  // the same numbers as plain arrays, because this loop runs millions of times
  const players = Object.keys(home), at = new Map(players.map((id, i) => [id, i]));
  const n = sets.length, A = new Int32Array(n), B = new Int32Array(n);
  const won = new Float64Array(n), weight = new Float64Array(n);
  sets.forEach((x, i) => { A[i] = at.get(x.a); B[i] = at.get(x.b); won[i] = x.s; weight[i] = weightFor(x); });
  const tierOfPlayer = Int32Array.from(players, id => present.indexOf(home[id]));   // -1 = untiered
  const u = new Float64Array(players.length), gu = new Float64Array(players.length), hu = new Float64Array(players.length);
  const T = present.length, bt = new Float64Array(T), gb = new Float64Array(T), hb = new Float64Array(T);
  const uPrior = 1 / SKILL_SD ** 2, gapPrior = 1 / GAP_SD ** 2;
  for (let it = 0; it < iterations; it++) {
    for (let i = 0; i < u.length; i++) { gu[i] = -u[i] * uPrior; hu[i] = uPrior; }
    for (let t = 0; t < T; t++) {
      gb[t] = 0; hb[t] = 1e-7;
      if (t > 0) { gb[t] -= (bt[t] - bt[t - 1]) * gapPrior; hb[t] += 2 * gapPrior; }
      if (t < T - 1) { gb[t] -= (bt[t] - bt[t + 1]) * gapPrior; hb[t] += 2 * gapPrior; }
    }
    for (let i = 0; i < n; i++) {
      const a = A[i], c = B[i], ta = tierOfPlayer[a], tb = tierOfPlayer[c];
      const diff = (ta < 0 ? 0 : bt[ta]) + u[a] - (tb < 0 ? 0 : bt[tb]) - u[c];
      const p = 1 / (1 + Math.exp(-C * diff));
      const g = weight[i] * C * (won[i] - p), h = weight[i] * C * C * p * (1 - p);
      gu[a] += g; gu[c] -= g; hu[a] += h; hu[c] += h;
      if (ta !== tb) {                                    // only cross-tier sets say anything about the tiers
        if (ta >= 0) { gb[ta] += g; hb[ta] += h; }
        if (tb >= 0) { gb[tb] -= g; hb[tb] += h; }
      }
    }
    for (let i = 0; i < u.length; i++) u[i] += 0.4 * gu[i] / hu[i];
    for (let t = 0; t < T; t++) bt[t] += 0.4 * gb[t] / hb[t];
  }
  const b = Object.fromEntries(present.map((t, i) => [t, bt[i]]));
  // centre so the average player starts at BASE
  const ids = Object.keys(home);
  const mean = ids.reduce((s, id) => s + (b[home[id]] || 0), 0) / (ids.length || 1);
  return Object.fromEntries(present.map(t => [t, Math.round(b[t] - mean)]));
}

/* Plain Elo, one update per set, oldest first. start(id) gives a player's starting rating.
   onPredict(chanceAWins, set, setsPlayedByA, setsPlayedByB) sees each set before it is applied. */
function runElo(sets, start, onPredict, weightFor = weightOf) {
  const P = {};
  const get = id => P[id] || (P[id] = { id, r: start(id), n: 0, w: 0, l: 0, tier: null, region: null });
  for (const x of [...sets].sort((m, n) => m.t - n.t)) {
    const a = get(x.a), b = get(x.b), p = expected(a.r, b.r);
    onPredict?.(p, x, a.n, b.n);
    const d = weightFor(x) * (x.s - p);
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
  const score = (start, weightFor) => {
    let n = 0, hit = 0, loss = 0;
    runElo(ordered, start, (p, x, na, nb) => {
      if (!test.has(x) || na < 3 || nb < 3) return;
      n++;
      hit += Math.abs(p - 0.5) < 1e-9 ? 0.5 : (p > 0.5) === (x.s === 1) ? 1 : 0;
      loss -= Math.log(x.s ? p : 1 - p);
    }, weightFor);
    return { n, acc: n ? hit / n : 0, loss: n ? loss / n : 0 };
  };
  return { flat: score(() => BASE), tiered: score(tieredStart(offsets)), noMargin: score(tieredStart(plain), even) };
}

if (typeof module !== 'undefined') module.exports = { BASE, expected, homeTiers, fitTierOffsets, runElo, backtest };
