'use strict';
/* Metas, read from each tournament's own `teamMetas` list (Zygarden's tournament details). Their order is stable:
   1st Great League, 2nd Ultra League, 3rd Master League, 4th and 5th the limited cups. Names are NOT stable (BF sometimes
   renames a cup mid-tournament), but a meta keeps its id, so brackets are matched to `teamMetas` by id. */
const LEAGUE_NAMES = ['Great League', 'Ultra League', 'Master League'];
const LEAGUE_ABBR = ['GL', 'UL', 'ML'];

// teamMetas can list the same meta more than once; keep the first of each id, in order
function uniqMetas(list) {
  const seen = new Set(), out = [];
  for (const m of list || []) { if (!m || seen.has(m.id)) continue; seen.add(m.id); out.push(m); }
  return out;
}
const cleanMetaName = n => String(n || '').replace(/\s*\(Battle Frontier\)\s*/ig, ' ').replace(/\s+/g, ' ').trim();

// Limited cups: LAIC / NAIC / EUIC -> just that; "... Cup" -> without "Cup"; anything else -> the full name
function limitedLabel(name) {
  const ic = String(name || '').match(/\b(LAIC|NAIC|EUIC)\b/i);
  if (ic) return ic[1].toUpperCase();
  const n = cleanMetaName(name);
  if (/\bcup\b/i.test(n)) { const r = n.replace(/\bcup\b/ig, '').replace(/\s+/g, ' ').trim(); if (r) return r; }
  return n;
}
const metaLabel = (slot, name) => slot < 3 ? LEAGUE_NAMES[slot] : limitedLabel(name);

// For one tournament's teamMetas: which slot (0-4) is a meta found in a bracket?
function metaSlotFinder(teamMetas) {
  const metas = uniqMetas(teamMetas), byId = new Map(), byName = new Map();
  metas.forEach((m, i) => { byId.set(m.id, i); if (!byName.has(m.name)) byName.set(m.name, i); });
  const slot = meta => !meta ? -1 : byId.has(meta.id) ? byId.get(meta.id) : byName.has(meta.name) ? byName.get(meta.name) : -1;
  return { metas, slot };
}
