'use strict';
/* Rating math only: no page or network code, so it can be tested on its own.
   A "set" is {a, b, s, x, y, sweep, t, tier, region}: player ids, s = 1 if a won the match and 0 if b did, x and y = games
   won by each, sweep = the loser won no games, t = sort time, tier and region = names or null. */

const BASE = 1500;
const NEW_SETS = 10;                       // ratings move faster for a player's first 10 sets...
const NEW_BOOST = 1.5;                     // ...by this much

/* Two ways of scoring a best-of-3 match:
   each game  every game is its own result. A heavy favorite who only wins 2-1 loses a little rating.
   whole match  the winner always gains, and a 3-0 counts for more than a 2-1. */
const K_GAME = 16;                         // how far one game moves a settled rating
const K_MATCH = 32;                        // how far one match moves a settled rating, before the margin weighting
const SWEEP = 1.5, CLOSE = 0.75;           // whole-match weighting for a 3-0 and a 2-1
const EACH_GAME = { perGame: true, k: K_GAME }, WHOLE_MATCH = { perGame: false, k: K_MATCH };

const expected = (ra, rb) => 1 / (1 + Math.pow(10, (rb - ra) / 400));
/* The chance of winning a best-of-3 for someone who wins each game with chance p */
const matchChance = p => p * p * (3 - 2 * p);
/* What a set is worth under a scoring: {won, played, weight} as seen by player a */
const resultOf = (x, scoring) => scoring.perGame
  ? { won: x.x, played: x.x + x.y, weight: 1 }
  : { won: x.s, played: 1, weight: x.sweep ? SWEEP : CLOSE };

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
function fitTierOffsets(sets, tiers, scoring = EACH_GAME, iterations = 600) {
  const home = homeTiers(sets), C = Math.LN10 / 400;
  const SKILL_SD = scoring.perGame ? 80 : 120;            // how far players are expected to differ (single games are
  const GAP_SD = scoring.perGame ? 100 : 150;             // closer to coin flips than whole matches), and tiers
  const present = tiers.filter(t => Object.values(home).includes(t));
  // the same numbers as plain arrays, because this loop runs millions of times
  const players = Object.keys(home), at = new Map(players.map((id, i) => [id, i]));
  const n = sets.length, A = new Int32Array(n), B = new Int32Array(n);
  const won = new Float64Array(n), played = new Float64Array(n), weight = new Float64Array(n);
  sets.forEach((x, i) => {
    const r = resultOf(x, scoring);
    A[i] = at.get(x.a); B[i] = at.get(x.b); won[i] = r.won; played[i] = r.played; weight[i] = r.weight;
  });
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
      const g = weight[i] * C * (won[i] - played[i] * p), h = weight[i] * played[i] * C * C * p * (1 - p);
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

/* Plain Elo, oldest first, one update per match (the order of games inside a match isn't known). start(id) gives a
   player's starting rating. onPredict(chanceAWinsTheMatch, set, setsPlayedByA, setsPlayedByB) sees each set before it
   is applied. */
function runElo(sets, start, onPredict, scoring = EACH_GAME) {
  const P = {};
  const get = id => P[id] || (P[id] = { id, r: start(id), n: 0, w: 0, l: 0, tier: null, region: null });
  for (const x of [...sets].sort((m, n) => m.t - n.t)) {
    const a = get(x.a), b = get(x.b), p = expected(a.r, b.r), res = resultOf(x, scoring);
    onPredict?.(scoring.perGame ? matchChance(p) : p, x, a.n, b.n);
    const d = scoring.k * res.weight * (res.won - res.played * p);
    a.r += (a.n < NEW_SETS ? NEW_BOOST : 1) * d;
    b.r -= (b.n < NEW_SETS ? NEW_BOOST : 1) * d;
    a.n++; b.n++; a.w += x.s; a.l += 1 - x.s; b.w += 1 - x.s; b.l += x.s;
    if (x.tier) a.tier = b.tier = x.tier;
    if (x.region) a.region = b.region = x.region;              // the newest event that names a region wins
  }
  return P;
}

/* How often would the higher-rated player have won the newest quarter of matches? Tier starting points are fitted on
   the older three quarters only, so the test matches are unseen. Each run is {scoring, flat}; flat = everyone starts
   level. Returns {n, acc, loss} for each. */
function backtest(sets, tiers, runs, fixed) {
  const ordered = [...sets].sort((m, n) => m.t - n.t);
  const cut = Math.floor(ordered.length * 0.75), test = new Set(ordered.slice(cut));
  const home = homeTiers(ordered), fitted = new Map();
  const offsetsFor = scoring => {
    if (fixed) return fixed;
    if (!fitted.has(scoring.perGame)) fitted.set(scoring.perGame, fitTierOffsets(ordered.slice(0, cut), tiers, scoring));
    return fitted.get(scoring.perGame);
  };
  return runs.map(({ scoring, flat }) => {
    const offsets = flat ? {} : offsetsFor(scoring);
    let n = 0, hit = 0, loss = 0;
    runElo(ordered, id => BASE + (offsets[home[id]] || 0), (p, x, na, nb) => {
      if (!test.has(x) || na < 3 || nb < 3) return;
      n++;
      hit += Math.abs(p - 0.5) < 1e-9 ? 0.5 : (p > 0.5) === (x.s === 1) ? 1 : 0;
      loss -= Math.log(x.s ? p : 1 - p);
    }, scoring);
    return { n, acc: n ? hit / n : 0, loss: n ? loss / n : 0 };
  });
}

if (typeof module !== 'undefined') {
  module.exports = { BASE, EACH_GAME, WHOLE_MATCH, expected, matchChance, homeTiers, fitTierOffsets, runElo, backtest };
}
