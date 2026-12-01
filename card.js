const path = require('path');
const fs = require('fs');
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');

// Bundled font (put your own .ttf files in ./fonts to change it)
for (const f of ['Card-Regular.ttf', 'Card-Bold.ttf']) {
  const p = path.join(__dirname, 'fonts', f);
  if (fs.existsSync(p)) {
    try { GlobalFonts.registerFromPath(p, 'CardFont'); } catch {}
  }
}
const FF = 'CardFont, sans-serif';

const SEP_EMOJI_URL = 'https://cdn.discordapp.com/emojis/1577259121223401555.png?size=64';
let sepPromise = null;
async function getSepImage() {
  if (!sepPromise) sepPromise = loadArt(SEP_EMOJI_URL);
  const img = await sepPromise;
  if (!img) sepPromise = null; // retry next time
  return img;
}

function rowWidth(ctx, parts, sepW) {
  let w = 0;
  for (const p of parts) w += p === null ? sepW : ctx.measureText(p[0]).width;
  return w;
}
// parts: [text, color] or null (separator). Shrinks the font if the row is too wide.
function drawRow(ctx, parts, x, y, sepImg, baseSize, maxW) {
  let size = baseSize;
  for (;;) {
    ctx.font = `${size}px ${FF}`;
    if (rowWidth(ctx, parts, size + 18) <= maxW || size <= 15) break;
    size -= 1;
  }
  for (const p of parts) {
    if (p === null) {
      if (sepImg) {
        ctx.drawImage(sepImg, x + 9, y - size / 2, size, size);
        x += size + 18;
      } else {
        const t = '  •  ';
        ctx.fillStyle = '#8a8a94';
        ctx.fillText(t, x, y);
        x += ctx.measureText(t).width;
      }
    } else {
      ctx.fillStyle = p[1];
      ctx.fillText(p[0], x, y);
      x += ctx.measureText(p[0]).width;
    }
  }
}

const W = 1000;
const H = 400;

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fit(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + '...').width > maxW) t = t.slice(0, -1);
  return t.trimEnd() + '...';
}

function cover(ctx, img, x, y, w, h) {
  const scale = Math.max(w / img.width, h / img.height);
  const sw = w / scale;
  const sh = h / scale;
  ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, x, y, w, h);
}

async function loadArt(url) {
  if (!url) return null;
  try {
    return await Promise.race([
      loadImage(url),
      new Promise((_, rej) => setTimeout(() => rej(new Error('art timeout')), 6000)),
    ]);
  } catch {
    return null;
  }
}

function duration(ms, isStream) {
  if (isStream) return 'LIVE';
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h ? `${h}h ${m}m ${sec}s` : `${m}m ${sec}s`;
}

const SOURCES = { youtube: 'YouTube', youtubemusic: 'YouTube Music', spotify: 'Spotify', soundcloud: 'SoundCloud', applemusic: 'Apple Music', deezer: 'Deezer', http: 'Web' };
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : 'Unknown');

async function drawCard(d) {
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const art = d.art;
  const sepImg = await getSepImage();

  // rounded outer panel
  ctx.save();
  rr(ctx, 0, 0, W, H, 44);
  ctx.clip();

  ctx.fillStyle = '#14141b';
  ctx.fillRect(0, 0, W, H);

  // blurred artwork background (tiny canvas scaled up = cheap blur)
  if (art) {
    const small = createCanvas(32, 13);
    const sctx = small.getContext('2d');
    sctx.imageSmoothingEnabled = true;
    cover(sctx, art, 0, 0, 32, 13);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(small, 0, 0, W, H);
  }
  ctx.fillStyle = 'rgba(8, 8, 12, 0.66)';
  ctx.fillRect(0, 0, W, H);

  // soft teal glow bottom-right
  const g = ctx.createRadialGradient(W - 80, H, 0, W - 80, H, 420);
  g.addColorStop(0, 'rgba(0, 210, 170, 0.28)');
  g.addColorStop(1, 'rgba(0, 210, 170, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();

  // outer + inner borders
  rr(ctx, 0.5, 0.5, W - 1, H - 1, 44);
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 1;
  ctx.stroke();
  rr(ctx, 14, 14, W - 28, H - 28, 32);
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 3;
  ctx.stroke();

  // thumbnail frame
  rr(ctx, 40, 80, 240, 240, 30);
  ctx.fillStyle = 'rgba(0,0,0,0.38)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // thumbnail
  ctx.save();
  rr(ctx, 48, 88, 224, 224, 24);
  ctx.clip();
  if (art) {
    cover(ctx, art, 48, 88, 224, 224);
  } else {
    const pg = ctx.createLinearGradient(48, 88, 272, 312);
    pg.addColorStop(0, '#3a3f6b');
    pg.addColorStop(1, '#1b1d33');
    ctx.fillStyle = pg;
    ctx.fillRect(48, 88, 224, 224);
  }
  ctx.restore();

  // text
  const X = 310;
  const MAXW = 640;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  ctx.font = `bold 36px ${FF}`;
  ctx.fillStyle = '#ffffff';
  ctx.fillText(fit(ctx, d.title, MAXW), X, 70);

  ctx.font = `28px ${FF}`;
  ctx.fillStyle = '#b5b5bf';
  ctx.fillText(fit(ctx, d.author || 'Unknown', MAXW), X, 117);

  ctx.beginPath();
  ctx.moveTo(X, 148);
  ctx.lineTo(X + MAXW, 148);
  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const loopLabel = { off: 'Off', track: 'Track', queue: 'Queue' }[d.loop] || 'Off';
  const source = SOURCES[d.source] || cap(d.source);
  const L = '#d8d8de';
  drawRow(ctx, [
    [duration(d.length, d.isStream), L], null,
    [`Volume: ${d.volume}%`, L], null,
    [`Queue: ${d.queue}`, L], null,
    [`Loop: ${loopLabel}`, L], null,
    [source, L],
  ], X, 190, sepImg, 22, 650);

  let name = d.requester || 'Unknown';
  if (name.length > 12) name = name.slice(0, 12) + '...';
  const G = '#c9c9d1';
  drawRow(ctx, [
    [`Requested by: ${name}`, G], null,
    [`Status: ${d.paused ? 'PAUSED' : 'PLAYING'}`, d.paused ? '#f1c40f' : '#2ecc71'], null,
    [`Autoplay: ${d.autoplay ? 'On' : 'Off'}`, G],
  ], X, 238, sepImg, 20, 650);

  // status dot
  ctx.beginPath();
  ctx.arc(W - 50, 300, 6, 0, Math.PI * 2);
  ctx.fillStyle = d.paused ? '#f1c40f' : '#2ecc71';
  ctx.shadowColor = ctx.fillStyle;
  ctx.shadowBlur = 10;
  ctx.fill();
  ctx.shadowBlur = 0;

  return canvas.encode('png');
}

module.exports = { drawCard, loadArt };
