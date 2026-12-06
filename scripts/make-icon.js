'use strict';
// Draws media/icon.png (256×256): three stacked columns in the dashboard's series colors.
// No dependencies: shapes are rasterized with 4×4 supersampling and written as a PNG with zlib.
// Run: npm run icon
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const SIZE = 256;
const SS = 4; // samples per axis per pixel

const BG = [27, 31, 42]; // #1b1f2a, also the Marketplace banner color
const MANUAL = [51, 140, 237]; // #338ced
const AI = [231, 102, 36]; // #e76624
const AGENT = [0, 168, 136]; // #00a888
const BASE = [74, 82, 99];

/** Inside a rectangle whose corners are rounded by r (top and/or bottom). */
function rrect(x, y, w, h, r, top = true, bottom = true) {
  return (px, py) => {
    if (px < x || px > x + w || py < y || py > y + h) return false;
    const cx = px < x + r ? x + r : px > x + w - r ? x + w - r : px;
    let cy = null;
    if (top && py < y + r) cy = y + r;
    else if (bottom && py > y + h - r) cy = y + h - r;
    if (cy === null || cx === px) return true;
    return (px - cx) ** 2 + (py - cy) ** 2 <= r * r;
  };
}

// Columns: bottom to top segments, 6px surface gap between segments (as in the dashboard).
const shapes = [[rrect(0, 0, SIZE, SIZE, 56), BG], [rrect(40, 202, 176, 5, 2.5), BASE]];
const GAP = 6;
const columns = [
  { x: 52, segs: [[MANUAL, 66], [AI, 26]] },
  { x: 108, segs: [[MANUAL, 46], [AI, 74]] },
  { x: 164, segs: [[MANUAL, 34], [AI, 28], [AGENT, 64]] },
];
for (const col of columns) {
  let y = 196;
  col.segs.forEach(([color, h], i) => {
    const last = i === col.segs.length - 1;
    shapes.push([rrect(col.x, y - h, 40, h, last ? 9 : 0, last, false), color]);
    y -= h + GAP;
  });
}

const px = Buffer.alloc(SIZE * SIZE * 4);
for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < SS; sy++) {
      for (let sx = 0; sx < SS; sx++) {
        const fx = x + (sx + 0.5) / SS;
        const fy = y + (sy + 0.5) / SS;
        let c = null;
        for (const [inside, color] of shapes) if (inside(fx, fy)) c = color; // last shape wins
        if (c) {
          r += c[0];
          g += c[1];
          b += c[2];
          a++;
        }
      }
    }
    const i = (y * SIZE + x) * 4;
    if (a) {
      px[i] = Math.round(r / a);
      px[i + 1] = Math.round(g / a);
      px[i + 2] = Math.round(b / a);
    }
    px[i + 3] = Math.round((a / (SS * SS)) * 255);
  }
}

// PNG encoding
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
const rows = Buffer.alloc(SIZE * (SIZE * 4 + 1));
for (let y = 0; y < SIZE; y++) px.copy(rows, y * (SIZE * 4 + 1) + 1, y * SIZE * 4, (y + 1) * SIZE * 4);
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(rows, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);
const out = path.join(__dirname, '..', 'media', 'icon.png');
fs.writeFileSync(out, png);
console.log(`Wrote ${out} (${png.length} bytes)`);
