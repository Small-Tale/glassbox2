// GB2-HFAR1V GB2-PZWSBY: Chromium's compositor occasionally anti-aliases a few rounded edges one step differently
// between otherwise identical captures. PNG repeats tolerate that drift; SVG repeats stay byte-exact.
import { inflateSync } from 'node:zlib';

/** At most this share of an image's pixels may differ. */
export const MAX_DRIFT_PIXEL_SHARE = 0.0005;
/** No channel of a differing pixel may move by more than this. */
export const MAX_DRIFT_CHANNEL_DELTA = 2;

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CHANNELS = new Map([
  [0, 1],
  [2, 3],
  [4, 2],
  [6, 4],
]);

function paeth(left, up, upLeft) {
  const estimate = left + up - upLeft;
  const toLeft = Math.abs(estimate - left);
  const toUp = Math.abs(estimate - up);
  const toUpLeft = Math.abs(estimate - upLeft);
  if (toLeft <= toUp && toLeft <= toUpLeft) return left;
  return toUp <= toUpLeft ? up : upLeft;
}

/**
 * Decodes an 8-bit, non-interlaced grayscale or truecolor PNG (with or without alpha), the forms Chromium screenshots
 * use. Returns undefined for anything else, which then compares byte for byte.
 */
export function decodePng(bytes) {
  if (bytes.length < SIGNATURE.length || !bytes.subarray(0, SIGNATURE.length).equals(SIGNATURE)) return undefined;
  let offset = SIGNATURE.length;
  let header;
  const compressed = [];
  while (offset + 8 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString('latin1', offset + 4, offset + 8);
    const body = bytes.subarray(offset + 8, offset + 8 + length);
    if (body.length !== length) return undefined;
    if (type === 'IHDR') {
      header = {
        width: body.readUInt32BE(0),
        height: body.readUInt32BE(4),
        depth: body[8],
        color: body[9],
        interlace: body[12],
      };
    } else if (type === 'IDAT') {
      compressed.push(body);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }
  const channels = header === undefined ? undefined : CHANNELS.get(header.color);
  if (header === undefined || channels === undefined || header.depth !== 8 || header.interlace !== 0) return undefined;
  let raw;
  try {
    raw = inflateSync(Buffer.concat(compressed));
  } catch {
    return undefined;
  }
  const { width, height } = header;
  const stride = width * channels;
  if (raw.length !== height * (stride + 1)) return undefined;
  const data = Buffer.alloc(height * stride);
  for (let row = 0; row < height; row += 1) {
    const filter = raw[row * (stride + 1)];
    const source = row * (stride + 1) + 1;
    const target = row * stride;
    for (let index = 0; index < stride; index += 1) {
      const value = raw[source + index];
      const left = index >= channels ? data[target + index - channels] : 0;
      const up = row > 0 ? data[target - stride + index] : 0;
      const upLeft = row > 0 && index >= channels ? data[target - stride + index - channels] : 0;
      let predicted;
      if (filter === 0) predicted = 0;
      else if (filter === 1) predicted = left;
      else if (filter === 2) predicted = up;
      else if (filter === 3) predicted = (left + up) >> 1;
      else if (filter === 4) predicted = paeth(left, up, upLeft);
      else return undefined;
      data[target + index] = (value + predicted) & 0xff;
    }
  }
  return { width, height, channels, data };
}

/**
 * Whether two PNGs show the same image up to anti-aliasing drift: the same size and form, at most
 * MAX_DRIFT_PIXEL_SHARE of pixels differing, and no channel moving by more than MAX_DRIFT_CHANNEL_DELTA.
 */
export function withinPngDrift(first, second) {
  if (first.equals(second)) return true;
  const a = decodePng(first);
  const b = decodePng(second);
  if (a === undefined || b === undefined) return false;
  if (a.width !== b.width || a.height !== b.height || a.channels !== b.channels) return false;
  const allowed = Math.floor(a.width * a.height * MAX_DRIFT_PIXEL_SHARE);
  let differing = 0;
  for (let pixel = 0; pixel < a.data.length; pixel += a.channels) {
    let changed = false;
    for (let channel = 0; channel < a.channels; channel += 1) {
      const delta = Math.abs(a.data[pixel + channel] - b.data[pixel + channel]);
      if (delta > MAX_DRIFT_CHANNEL_DELTA) return false;
      if (delta > 0) changed = true;
    }
    if (changed) {
      differing += 1;
      if (differing > allowed) return false;
    }
  }
  return true;
}
