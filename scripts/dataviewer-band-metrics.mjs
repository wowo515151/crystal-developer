import { inflateSync } from 'node:zlib';

export function decodePngRgb(buffer) {
  if (buffer.toString('ascii', 1, 4) !== 'PNG') throw new TypeError('Expected a PNG image');
  let offset = 8, width = 0, height = 0, depth = 0, colorType = 0;
  const chunks = [];
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset), type = buffer.toString('ascii', offset + 4, offset + 8);
    const chunk = buffer.subarray(offset + 8, offset + 8 + length); offset += length + 12;
    if (type === 'IHDR') { width = chunk.readUInt32BE(0); height = chunk.readUInt32BE(4); depth = chunk[8]; colorType = chunk[9]; }
    if (type === 'IDAT') chunks.push(chunk);
    if (type === 'IEND') break;
  }
  if (depth !== 8 || (colorType !== 2 && colorType !== 6) || width < 1 || height < 1 || width * height > 8_000_000) {
    throw new RangeError('Expected a bounded 8-bit RGB/RGBA PNG');
  }
  const channels = colorType === 6 ? 4 : 3, stride = width * channels, raw = inflateSync(Buffer.concat(chunks));
  const pixels = Buffer.alloc(height * stride); let cursor = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[cursor++], row = pixels.subarray(y * stride, (y + 1) * stride);
    const previous = y ? pixels.subarray((y - 1) * stride, y * stride) : null;
    for (let x = 0; x < stride; x++) {
      const value = raw[cursor++], left = x >= channels ? row[x - channels] : 0, above = previous ? previous[x] : 0;
      const upperLeft = previous && x >= channels ? previous[x - channels] : 0;
      let predictor = 0;
      if (filter === 1) predictor = left;
      else if (filter === 2) predictor = above;
      else if (filter === 3) predictor = Math.floor((left + above) / 2);
      else if (filter === 4) {
        const p = left + above - upperLeft, pa = Math.abs(p - left), pb = Math.abs(p - above), pc = Math.abs(p - upperLeft);
        predictor = pa <= pb && pa <= pc ? left : pb <= pc ? above : upperLeft;
      } else if (filter !== 0) throw new RangeError('Unsupported PNG filter');
      row[x] = (value + predictor) & 255;
    }
  }
  return { width, height, channels, pixels };
}

// Measure the actual cyan/teal series pixels. Callers should pass the canvas
// drawing buffer, not a screen crop that can include DOM badges or footers.
export function bandInkMetrics(buffer, region = {}) {
  const { width, height, channels, pixels } = decodePngRgb(buffer);
  const left = Math.max(0, Math.min(width - 1, region.left ?? 0));
  const top = Math.max(0, Math.min(height - 1, region.top ?? 0));
  const right = Math.max(left + 1, Math.min(width, region.right ?? width));
  const bottom = Math.max(top + 1, Math.min(height, region.bottom ?? height));
  let minX = width, minY = height, maxX = -1, maxY = -1, inkPixels = 0;
  for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
    const offset = (y * width + x) * channels, red = pixels[offset], green = pixels[offset + 1], blue = pixels[offset + 2];
    if (green - red < 35 || blue - red < 25) continue;
    inkPixels++; minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
  }
  const regionWidth = right - left, regionHeight = bottom - top;
  return { width: regionWidth, height: regionHeight, inkPixels,
    bounds: inkPixels ? { minX, minY, maxX, maxY } : null,
    coverageX: inkPixels ? (maxX - minX + 1) / regionWidth : 0,
    coverageY: inkPixels ? (maxY - minY + 1) / regionHeight : 0,
    measuredRegion: { left, top, right, bottom } };
}

export function sceneInkMetrics(buffer, { tolerance = 8, region = { left: 0.25, right: 0.75, top: 0.2, bottom: 0.8 } } = {}) {
  const image = decodePngRgb(buffer), histogram = new Map();
  for (let index = 0; index < image.pixels.length; index += image.channels) {
    const color = `${image.pixels[index]},${image.pixels[index + 1]},${image.pixels[index + 2]}`;
    histogram.set(color, (histogram.get(color) || 0) + 1);
  }
  const backgroundEntry = [...histogram].sort((left, right) => right[1] - left[1])[0];
  const backgroundRgb = backgroundEntry[0].split(',').map(Number);
  const left = Math.floor(image.width * region.left), right = Math.ceil(image.width * region.right);
  const top = Math.floor(image.height * region.top), bottom = Math.ceil(image.height * region.bottom);
  if (!(left >= 0 && right <= image.width && right > left && top >= 0 && bottom <= image.height && bottom > top)) {
    throw new RangeError('Scene-ink region must be a nonempty normalized rectangle within the image');
  }
  let sceneInkPixels = 0;
  for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
    const index = (y * image.width + x) * image.channels;
    if (Math.max(Math.abs(image.pixels[index] - backgroundRgb[0]), Math.abs(image.pixels[index + 1] - backgroundRgb[1]),
      Math.abs(image.pixels[index + 2] - backgroundRgb[2])) > tolerance) sceneInkPixels++;
  }
  return { width: image.width, height: image.height, backgroundRgb, dominantBackgroundPixels: backgroundEntry[1],
    sceneRegion: { left, right, top, bottom }, sceneInkPixels };
}
