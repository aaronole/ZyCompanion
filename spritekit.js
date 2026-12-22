'use strict';
/* Pokémon icons, picked the same way StreamAssist does it (sprites.js holds the species -> icon table):
   Scarlet/Violet icons first, then Champions, then Brilliant Diamond/Shining Pearl, and only as a last resort the
   Pokémon HOME render, which gets a drawn dark border so it matches the others. Shadow Pokémon get the purple haze. */
const SPRITE_BASE = 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/';
const SPRITE_FILL = 0.88;    // how much of the square a backup icon (border included) should fill
const SPRITE_OUTLINE = 2.1;  // thickness of its dark border, in pixels of a 128px image
const SHADOW_STYLE = 'c';    // 'a' tight glow, 'b' soft haze, 'c' purple line + haze, 'd' deep aura
const SPRITE_DIRS = {
  s: 'versions/generation-ix/scarlet-violet/icons/', c: 'versions/generation-ix/champions/icons/',
  b: 'versions/generation-viii/brilliant-diamond-shining-pearl/icons/', h: 'other/home/', d: '',
};
const SPRITE_ORDER = 'scbh';

function spriteUrls(id, dex) {
  const code = (typeof SPRITE_MAP !== 'undefined' && SPRITE_MAP[id]) || (dex ? 's' + dex : '');
  if (!code) return [];
  const file = code.slice(1), from = SPRITE_ORDER.indexOf(code[0]);
  const urls = from < 0 ? [] : [...SPRITE_ORDER.slice(from)].map(k => SPRITE_BASE + SPRITE_DIRS[k] + file + '.png');
  urls.push(SPRITE_BASE + file + '.png');
  return urls;
}

const SPRITE_BAKED = new Map(); // original url -> processed image
function bakeSprite(img) {
  const src = img.src;
  if (src.startsWith('data:') || /\/(scarlet-violet|champions|brilliant-diamond-shining-pearl)\//.test(src) || !img.naturalWidth) return;
  if (!SPRITE_BAKED.has(src)) {
    let out = '';
    try {
      const N = 128, edge = SPRITE_OUTLINE;
      const sc = Math.min(1, 256 / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.round(img.naturalWidth * sc), h = Math.round(img.naturalHeight * sc);
      const work = document.createElement('canvas'); work.width = w; work.height = h;
      const wg = work.getContext('2d'); wg.drawImage(img, 0, 0, w, h);
      const px = wg.getImageData(0, 0, w, h).data;
      let x0 = w, y0 = h, x1 = -1, y1 = -1;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (px[(y * w + x) * 4 + 3] > 24) {
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
      if (x1 >= 0) {
        const bw = x1 - x0 + 1, bh = y1 - y0 + 1, k = Math.min(4, (N * SPRITE_FILL - 2 * edge) / Math.max(bw, bh));
        const dw = bw * k, dh = bh * k, dx = (N - dw) / 2, dy = (N - dh) / 2;
        const body = document.createElement('canvas'); body.width = N; body.height = N;
        const bg = body.getContext('2d'); bg.imageSmoothingQuality = 'high'; bg.drawImage(work, x0, y0, bw, bh, dx, dy, dw, dh);
        const ink = document.createElement('canvas'); ink.width = N; ink.height = N; // the same shape in solid dark
        const ig = ink.getContext('2d'); ig.drawImage(body, 0, 0); ig.globalCompositeOperation = 'source-in'; ig.fillStyle = '#0a141b'; ig.fillRect(0, 0, N, N);
        const res = document.createElement('canvas'); res.width = N; res.height = N;
        const rg = res.getContext('2d');
        for (let a = 0; a < 24; a++) rg.drawImage(ink, Math.cos(a * Math.PI / 12) * edge, Math.sin(a * Math.PI / 12) * edge);
        rg.drawImage(body, 0, 0);
        out = res.toDataURL('image/png');
      }
    } catch {}
    SPRITE_BAKED.set(src, out);
  }
  const done = SPRITE_BAKED.get(src);
  if (done) img.src = done;
}

/* <img> markup for one Pokémon. `id` is Zygarden's species id (e.g. "ninetales_alolan"), `dex` its dex number if known. */
function spriteImg(id, shadow, dex, name) {
  const [first, ...rest] = spriteUrls(id, dex), baked = first && SPRITE_BAKED.get(first);
  const cls = 'spr' + (shadow ? ` shd shd-${SHADOW_STYLE}` : '');
  const alt = escHtml(name || id);
  if (!first) return `<span class="spr-missing" title="${alt}">${alt}</span>`;
  return `<img class="${cls}" src="${baked || first}" crossorigin="anonymous" data-alt="${rest.join('|')}" alt="${alt}" title="${alt}" draggable="false" loading="lazy" decoding="async">`;
}

document.addEventListener('load', e => {
  if (e.target instanceof HTMLImageElement && e.target.classList.contains('spr')) bakeSprite(e.target);
}, true);

/* Step down the sprite list when an image is missing */
document.addEventListener('error', e => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !img.classList.contains('spr')) return;
  const next = (img.dataset.alt || '').split('|').filter(Boolean);
  if (next.length) { img.src = next.shift(); img.dataset.alt = next.join('|'); } else img.classList.add('gone');
}, true);
