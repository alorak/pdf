import { zlibSync } from "fflate";

/** A small PNG encoder, so page pictures come out the same everywhere. */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/**
 * `channels` 1 is grey, 3 is RGB; `bitDepth` 1 packs black and white.
 * `pixels` holds one byte per channel, row after row.
 */
export function encodePng(width, height, channels, pixels, { bitDepth = 8 } = {}) {
  const rowBytes = bitDepth === 1 ? Math.ceil(width / 8) : width * channels;
  const raw = new Uint8Array((rowBytes + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (rowBytes + 1);
    if (bitDepth === 1) {
      for (let x = 0; x < width; x++) {
        if (pixels[y * width + x] >= 128) raw[rowStart + 1 + (x >> 3)] |= 0x80 >> (x & 7);
      }
    } else {
      raw.set(pixels.subarray(y * rowBytes, (y + 1) * rowBytes), rowStart + 1);
    }
  }
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = bitDepth;
  header[9] = channels === 3 ? 2 : 0;
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", zlibSync(raw, { level: 6 })),
    chunk("IEND", new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
}

/** RGBA to grey or RGB, and whether the page holds only black and white. */
export function splitRgba(rgba, width, height) {
  let grey = true;
  let bilevel = true;
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
    if (r !== g || g !== b) { grey = false; bilevel = false; break; }
    if (r !== 0 && r !== 255) bilevel = false;
  }
  const channels = grey ? 1 : 3;
  const out = new Uint8Array(width * height * channels);
  for (let p = 0, i = 0; p < width * height; p++, i += 4) {
    if (grey) out[p] = rgba[i];
    else { out[p * 3] = rgba[i]; out[p * 3 + 1] = rgba[i + 1]; out[p * 3 + 2] = rgba[i + 2]; }
  }
  return { channels, pixels: out, bilevel };
}
