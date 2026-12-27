'use strict';
/* Shared helpers: HTML escaping, Zygarden requests, theme button, tabs. */
const $ = id => document.getElementById(id);
const escHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- Zygarden API (through the relay) ---------- */
const ZG_ORIGIN = (RELAY || API_ORIGIN).trim().replace(/\/$/, '');
const viaRelay = url => url.startsWith(API_ORIGIN) ? ZG_ORIGIN + url.slice(API_ORIGIN.length) : url;
const ZG_CACHE = new Map();
async function zgJson(pathOrUrl) {
  const url = pathOrUrl.startsWith('http') ? viaRelay(pathOrUrl) : ZG_ORIGIN + pathOrUrl;
  if (ZG_CACHE.has(url)) return ZG_CACHE.get(url);
  const p = fetch(url).then(r => { if (!r.ok) throw new Error('Zygarden answered ' + r.status); return r.json(); });
  ZG_CACHE.set(url, p);
  p.catch(() => ZG_CACHE.delete(url));
  return p;
}

/* ---------- local storage that never throws ---------- */
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  raw(k) { try { return localStorage.getItem(k); } catch { return null; } },
  setRaw(k, v) { try { localStorage.setItem(k, v); } catch {} },
};

/* ---------- appearance: auto / light / dark ---------- */
const THEME_KEY = 'zc-theme', THEME_LABEL = { auto: 'Automatic', light: 'Light', dark: 'Dark' };
const themeMode = () => { const t = store.raw(THEME_KEY); return t === 'light' || t === 'dark' ? t : 'auto'; };
function applyTheme() {
  const m = themeMode();
  if (m === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = m;
  const b = $('theme'); if (b) { b.title = b.ariaLabel = 'Appearance: ' + THEME_LABEL[m]; }
}
$('theme').addEventListener('click', () => {
  const next = { auto: 'light', light: 'dark', dark: 'auto' }[themeMode()];
  store.setRaw(THEME_KEY, next); applyTheme();
});
applyTheme();

/* ---------- tabs ---------- */
const TAB_KEY = 'zc-tab';
function showTab(name) {
  for (const t of ['history', 'usage', 'tournament']) {
    $('tab-' + t).classList.toggle('hidden', t !== name);
    $('seg-' + t).setAttribute('aria-pressed', String(t === name));
  }
  store.setRaw(TAB_KEY, name);
  if (name === 'usage' && typeof usageActivate === 'function') usageActivate();
  history.replaceState(null, '', '#' + name);
}
$('seg-history').addEventListener('click', () => showTab('history'));
$('seg-usage').addEventListener('click', () => showTab('usage'));
$('seg-tournament').addEventListener('click', () => showTab('tournament'));
