import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import path from 'node:path';

const CRC = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
function crc32(buf) { let c = -1; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(w, h, rgba) {
  const stride = w * 4 + 1;
  const raw = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) { raw[y * stride] = 0; rgba.copy(raw, y * stride + 1, y * w * 4, (y + 1) * w * 4); }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
function blend(dst, i, r, g, b, a) {
  if (a <= 0) return;
  const da = dst[i + 3] / 255, sa = Math.min(1, a);
  const oa = sa + da * (1 - sa);
  dst[i] = clamp((r * sa + dst[i] * da * (1 - sa)) / (oa || 1));
  dst[i + 1] = clamp((g * sa + dst[i + 1] * da * (1 - sa)) / (oa || 1));
  dst[i + 2] = clamp((b * sa + dst[i + 2] * da * (1 - sa)) / (oa || 1));
  dst[i + 3] = clamp(oa * 255);
}
function sdRoundRect(x, y, cx, cy, hw, hh, r) {
  const qx = Math.abs(x - cx) - hw + r, qy = Math.abs(y - cy) - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}
function draw(size, withBg) {
  const scale = 4, S = size * scale;
  const buf = Buffer.alloc(S * S * 4);
  const cx = S / 2, cy = S / 2;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4;
      const nx = x / S, ny = y / S;
      if (withBg) {
        const d = sdRoundRect(x, y, cx, cy, S * 0.5 - 1, S * 0.5 - 1, S * 0.22);
        const a = Math.max(0, Math.min(1, 0.5 - d));
        if (a > 0) {
          const glow = Math.max(0, 1 - Math.hypot(nx - 0.25, ny - 0.15) * 1.6);
          blend(buf, i, 8 + glow * 16, 14 + glow * 26, 24 + glow * 40, a);
          const rim = Math.max(0, Math.min(1, 0.5 - Math.abs(d + 2)));
          blend(buf, i, 210, 235, 255, rim * 0.35);
        }
      }
      const R = S * 0.30, lw = S * 0.055;
      const dx = x - cx, dy = y - (cy + S * 0.01);
      const dist = Math.hypot(dx, dy);
      let ang = Math.atan2(dy, dx);
      if (ang < -Math.PI * 0.25) ang += Math.PI * 2;
      if (ang >= -Math.PI * 0.25 && ang <= Math.PI * 1.25) {
        const ring = Math.max(0, Math.min(1, lw / 2 + 0.8 - Math.abs(dist - R)));
        if (ring > 0) {
          const t = (ang + Math.PI * 0.25) / (Math.PI * 1.5);
          blend(buf, i, 94 + (111 - 94) * t, 234 + (168 - 234) * t, 212 + (255 - 212) * t, ring);
        }
      }
      const na = -Math.PI * 0.25;
      const vx = Math.cos(na) * R * 0.78, vy = Math.sin(na) * R * 0.78;
      const tproj = Math.max(0, Math.min(1, (dx * vx + dy * vy) / (vx * vx + vy * vy)));
      const px = dx - vx * tproj, py = dy - vy * tproj;
      const needle = Math.max(0, Math.min(1, S * 0.017 + 0.8 - Math.hypot(px, py)));
      if (needle > 0) blend(buf, i, 235, 250, 255, needle);
      const hub = Math.max(0, Math.min(1, S * 0.032 + 0.8 - dist));
      if (hub > 0) blend(buf, i, 240, 252, 255, hub);
    }
  }
  const out = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < scale; sy++) for (let sx = 0; sx < scale; sx++) {
      const i = (((y * scale + sy) * S) + (x * scale + sx)) * 4;
      const al = buf[i + 3] / 255;
      r += buf[i] * al; g += buf[i + 1] * al; b += buf[i + 2] * al; a += al;
    }
    const n = scale * scale, o = (y * size + x) * 4;
    out[o] = clamp(r / n); out[o + 1] = clamp(g / n); out[o + 2] = clamp(b / n); out[o + 3] = clamp(a / n * 255);
  }
  return out;
}
function ico(pngBuf, size) {
  const h = Buffer.alloc(6); h.writeUInt16LE(1, 2); h.writeUInt16LE(1, 4);
  const e = Buffer.alloc(16);
  e[0] = size >= 256 ? 0 : size; e[1] = size >= 256 ? 0 : size;
  e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6); e.writeUInt32LE(pngBuf.length, 8); e.writeUInt32LE(22, 12);
  return Buffer.concat([h, e, pngBuf]);
}
const outDir = path.resolve('build');
mkdirSync(outDir, { recursive: true });
const icon256 = png(256, 256, draw(256, true));
writeFileSync(path.join(outDir, 'icon.png'), icon256);
writeFileSync(path.join(outDir, 'icon.ico'), ico(icon256, 256));
writeFileSync(path.join(outDir, 'tray.png'), png(32, 32, draw(32, false)));
console.log('icons written', icon256.length);
