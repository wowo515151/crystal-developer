export const RENDER_IMAGE_BUDGET_NAMES = Object.freeze([
  'camera-reset-before.png',
  'camera-reset-after.png',
  'zno-pubchem-2d-visible.png',
  'zno-mc3d-crystal-3d-visible.png',
  'nomad-disordered-before.png',
  'nomad-disordered-after-masked.png',
  'nomad-disordered-visible.png',
  'nio-camera-reset-before.png',
  'nio-camera-reset-after.png',
  'nio-projector-cloud-field-only.png',
  'mobile-results-375.png',
]);

export function recordRenderImage(images, name, { bytes, sha256 }) {
  if (!Array.isArray(images)) throw new TypeError('render image evidence must be an array');
  if (!RENDER_IMAGE_BUDGET_NAMES.includes(name)) throw new RangeError(`unbudgeted hosted render image: ${name}`);
  if (images.some(image => image.name === name)) throw new RangeError(`duplicate hosted render image: ${name}`);
  if (!Number.isInteger(bytes) || bytes < 1 || bytes > 8 * 1024 * 1024) throw new RangeError('hosted image exceeds the 8 MiB bound');
  if (!/^[a-f0-9]{64}$/iu.test(sha256)) throw new TypeError('hosted render image needs a SHA-256 digest');
  if (images.length >= RENDER_IMAGE_BUDGET_NAMES.length) throw new RangeError('hosted render image budget exceeded');
  const entry = { name, bytes, sha256 };
  images.push(entry);
  return entry;
}
