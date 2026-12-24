// Lighter copies of the maps for phones and slow lines, made while the site is built and never committed.
// Every .ktx2 already holds its own half-size version (its second mip level), so nothing is encoded again: the largest
// level is cut off the file and the header says so. About a quarter of the bytes are left, and what is left is exactly
// what the full map shows from twice as far away. The maps inside the .glb models are cut the same way.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const WORTH = 100e3; // bytes a copy has to save

// the map without its largest level, or null when it has to stay whole
export function slimKtx(b) {
  const w = b.readUInt32LE(20), h = b.readUInt32LE(24), levels = b.readUInt32LE(40), etc1s = b.readUInt32LE(44) === 1;
  // BC formats only take a first level whose sides are multiples of four
  if (levels < 3 || w < 1024 || (w >> 1) % 4 || (h >> 1) % 4) return null;
  const at = Number(b.readBigUInt64LE(80)), size = Number(b.readBigUInt64LE(88));
  if (at + size !== b.length || size < WORTH) return null; // the largest level is last in the file
  const out = Buffer.from(b.subarray(0, at));
  out.writeUInt32LE(w >> 1, 20);
  out.writeUInt32LE(h >> 1, 24);
  out.writeUInt32LE(levels - 1, 40);
  out.copyWithin(80, 80 + 24, 80 + 24 * levels); // the level index, less its first entry
  if (etc1s) {
    // the shared codebooks start with 20 bytes of sizes and then 20 bytes about each level, largest first
    const sgd = Number(b.readBigUInt64LE(64)), len = Number(b.readBigUInt64LE(72));
    out.copyWithin(sgd + 20, sgd, sgd + 20);
    out.writeBigUInt64LE(BigInt(sgd + 20), 64);
    out.writeBigUInt64LE(BigInt(len - 20), 72);
  }
  return out;
}

export function slimGlb(b) {
  const jsonLength = b.readUInt32LE(12), json = JSON.parse(b.subarray(20, 20 + jsonLength)), bin = 20 + jsonLength + 8;
  const maps = new Set((json.images ?? []).filter((i) => i.mimeType === 'image/ktx2').map((i) => i.bufferView));
  // compressed geometry points into the file from an extension, everything else from the view itself
  const parts = json.bufferViews.map((v, i) => ({ to: v.extensions?.EXT_meshopt_compression ?? v, map: maps.has(i) }))
    .sort((x, y) => (x.to.byteOffset ?? 0) - (y.to.byteOffset ?? 0));
  const out = [];
  let length = 0, saved = 0;
  for (const { to, map } of parts) {
    let data = b.subarray(bin + (to.byteOffset ?? 0), bin + (to.byteOffset ?? 0) + to.byteLength);
    const less = map && slimKtx(data);
    if (less) { saved += data.length - less.length; data = less; }
    to.byteOffset = length;
    to.byteLength = data.length;
    const pad = Buffer.alloc((4 - (data.length % 4)) % 4);
    out.push(data, pad);
    length += data.length + pad.length;
  }
  if (saved < WORTH) return null;
  json.buffers[0].byteLength = length;
  let text = Buffer.from(JSON.stringify(json));
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, ' ')]);
  const chunk = (size, type) => { const h = Buffer.alloc(8); h.writeUInt32LE(size, 0); h.writeUInt32LE(type, 4); return h; };
  const head = Buffer.from(b.subarray(0, 12));
  head.writeUInt32LE(12 + 8 + text.length + 8 + length, 8);
  return Buffer.concat([head, chunk(text.length, 0x4e4f534a), text, chunk(length, 0x004e4942), ...out]);
}

const SLIM = { '.ktx2': slimKtx, '.glb': slimGlb };
const kind = (path) => path.slice(path.lastIndexOf('.'));
export const slimName = (path) => path.replace(/\.(ktx2|glb)$/, '.s.$1');

// the files under assets/ that have a lighter copy; the lightmaps keep theirs, because their charts are packed too
// close together to be read at half the size
export function* slimFiles(assets) {
  for (const entry of readdirSync(assets, { recursive: true })) {
    const path = entry.replaceAll('\\', '/');
    if (!SLIM[kind(path)] || path.startsWith('lm/') || /(^|\/)\._|\.s\.\w+$/.test(path)) continue;
    const data = SLIM[kind(path)](readFileSync(join(assets, path)));
    if (data) yield { path, data };
  }
}

export function slim() {
  let files, dist;
  return {
    name: 'slim',
    config(_, { command }) {
      files = command === 'build' ? [...slimFiles('public/assets')] : [];
      return { define: { __SLIM__: JSON.stringify(files.map((f) => f.path)) } };
    },
    configResolved(c) { dist = c.build.outDir; },
    closeBundle() { for (const f of files) writeFileSync(join(dist, 'assets', slimName(f.path)), f.data); },
  };
}
