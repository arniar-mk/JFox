// Covers and stills are drawn here as plain colour-bar PNGs, so no image file has to
// be stored and nothing has to be fetched. Standard library only (zlib).
import zlib from 'node:zlib';

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
  return Buffer.concat([head, data, crc]);
}

/** Encodes an RGB image. `pixel(x, y)` returns [r, g, b]. */
export function encodePng(width, height, pixel) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  let at = 0;
  for (let y = 0; y < height; y++) {
    raw[at++] = 0; // filter: none
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixel(x, y);
      raw[at++] = r;
      raw[at++] = g;
      raw[at++] = b;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // colour type: RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const BARS = [
  [192, 192, 192], [192, 192, 0], [0, 192, 192], [0, 192, 0], [192, 0, 192], [192, 0, 0], [0, 0, 192],
];

function hue(seed) {
  // A stable accent colour per image, taken from a small integer seed.
  const h = (seed * 47) % 360;
  const f = (n) => {
    const k = (n + h / 60) % 6;
    return Math.round(255 * (1 - 0.65 * Math.max(0, Math.min(k, 4 - k, 1))));
  };
  return [f(5), f(3), f(1)];
}

const cache = new Map();

/**
 * Colour bars with an accent band whose colour depends on `seed` and with `marks`
 * small squares in the band, so that every cover and still is a different image.
 */
export function barsPng(seed, marks = 0, width = 320, height = 180) {
  const key = `${seed}:${marks}:${width}x${height}`;
  let png = cache.get(key);
  if (!png) {
    const accent = hue(seed);
    const bandTop = Math.floor(height * 0.68);
    png = encodePng(width, height, (x, y) => {
      if (y < bandTop) return BARS[Math.min(BARS.length - 1, Math.floor((x * BARS.length) / width))];
      const cell = Math.floor(height * 0.16);
      const slot = Math.floor((x - cell / 2) / (cell * 1.5));
      const inMark = slot >= 0 && slot < marks && (x - cell / 2) % (cell * 1.5) < cell && y > bandTop + cell / 2 && y < bandTop + cell * 1.5;
      return inMark ? [255, 255, 255] : accent;
    });
    cache.set(key, png);
  }
  return png;
}
