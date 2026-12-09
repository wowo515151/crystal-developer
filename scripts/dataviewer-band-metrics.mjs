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

// Failure-only diagnostic for the two expected sphere palette colors. This is
// deliberately descriptive rather than an acceptance test: lighting,
// transparency, antialiasing, labels, and browser color management can all
// change the observed pixels. Callers must not use these metrics to qualify a
// rendered scene without calibration against real frames.
export function spherePaletteFootprintMetrics(buffer) {
  const image = decodePngRgb(buffer), histogram = new Map();
  for (let index = 0; index < image.pixels.length; index += image.channels) {
    const key = `${image.pixels[index]},${image.pixels[index + 1]},${image.pixels[index + 2]}`;
    histogram.set(key, (histogram.get(key) || 0) + 1);
  }
  const backgroundEntry = [...histogram].sort((left, right) => right[1] - left[1])[0];
  const backgroundRgb = backgroundEntry[0].split(',').map(Number);
  const palette = [
    { name: 'blue', rgb: [86, 169, 232] },
    { name: 'red', rgb: [224, 122, 105] },
  ];
  const sharedCandidateMask = new Uint8Array(image.width * image.height);
  let ambiguousPalettePixels = 0;
  const groups = palette.map(({ name, rgb }) => {
    const target = rgb.map((value, index) => value - backgroundRgb[index]);
    const targetLengthSquared = target.reduce((sum, value) => sum + value * value, 0);
    if (targetLengthSquared === 0) {
      return { name, targetRgb: rgb, candidatePixels: 0, bounds: null, componentCount: 0, largestComponents: [], degenerateColorRay: true };
    }
    const mask = new Uint8Array(image.width * image.height);
    let candidatePixels = 0, minX = image.width, minY = image.height, maxX = -1, maxY = -1;
    for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
      const pixelIndex = y * image.width + x, offset = pixelIndex * image.channels;
      const delta = [image.pixels[offset] - backgroundRgb[0], image.pixels[offset + 1] - backgroundRgb[1], image.pixels[offset + 2] - backgroundRgb[2]];
      const projection = delta.reduce((sum, value, index) => sum + value * target[index], 0) / targetLengthSquared;
      if (!Number.isFinite(projection) || projection < 0.06 || projection > 1.6) continue;
      const residualSquared = delta.reduce((sum, value, index) => sum + (value - projection * target[index]) ** 2, 0);
      if (!Number.isFinite(residualSquared) || Math.sqrt(residualSquared) > 13) continue;
      mask[pixelIndex] = 1; candidatePixels++;
      if (sharedCandidateMask[pixelIndex]) ambiguousPalettePixels++;
      else sharedCandidateMask[pixelIndex] = 1;
      minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
    }
    const visited = new Uint8Array(mask.length), queue = new Int32Array(mask.length), largestComponents = [];
    let componentCount = 0;
    for (let start = 0; start < mask.length; start++) {
      if (!mask[start] || visited[start]) continue;
      let head = 0, tail = 0, area = 0, componentMinX = image.width, componentMinY = image.height, componentMaxX = -1, componentMaxY = -1;
      queue[tail++] = start; visited[start] = 1;
      while (head < tail) {
        const current = queue[head++], x = current % image.width, y = Math.floor(current / image.width);
        area++; componentMinX = Math.min(componentMinX, x); componentMinY = Math.min(componentMinY, y);
        componentMaxX = Math.max(componentMaxX, x); componentMaxY = Math.max(componentMaxY, y);
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if ((dx === 0 && dy === 0) || nx < 0 || ny < 0 || nx >= image.width || ny >= image.height) continue;
          const neighbor = ny * image.width + nx;
          if (mask[neighbor] && !visited[neighbor]) { visited[neighbor] = 1; queue[tail++] = neighbor; }
        }
      }
      const width = componentMaxX - componentMinX + 1, height = componentMaxY - componentMinY + 1;
      const interiorMarginPx = Math.min(componentMinX, componentMinY, image.width - 1 - componentMaxX, image.height - 1 - componentMaxY);
      const component = { area, bounds: { minX: componentMinX, minY: componentMinY, maxX: componentMaxX, maxY: componentMaxY },
        width, height, occupancy: area / (width * height), aspectRatio: Math.max(width, height) / Math.min(width, height),
        interiorMarginPx, touchesEdge: interiorMarginPx === 0 };
      componentCount++;
      if (largestComponents.length < 8 || area > largestComponents[largestComponents.length - 1].area) {
        largestComponents.push(component); largestComponents.sort((left, right) => right.area - left.area);
        if (largestComponents.length > 8) largestComponents.pop();
      }
    }
    const bounds = candidatePixels ? { minX, minY, maxX, maxY } : null;
    return { name, targetRgb: rgb, candidatePixels, bounds, componentCount, largestComponents, degenerateColorRay: false };
  });
  return { width: image.width, height: image.height, backgroundRgb, dominantBackgroundPixels: backgroundEntry[1],
    method: 'RGB projection onto the background-to-palette color ray; 8-connected components',
    heuristicThresholds: { projectionMin: 0.06, projectionMax: 1.6, residualMaxRgb: 13 },
    ambiguousPalettePixels, confidence: 'heuristic-unvalidated',
    limitations: ['transparency', 'lighting', 'antialiasing', 'labels', 'browser color management', 'overlapping groups are ambiguous pixels, not separate objects'], groups };
}
