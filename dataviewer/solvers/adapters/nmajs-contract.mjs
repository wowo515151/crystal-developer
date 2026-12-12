import './nmajs-mode-view-core.js';

const MAX_INPUT_BYTES = 16_000;
const modeViewCore = globalThis.CrystalDeveloperNmaJsModeViewCore;
if (!modeViewCore) throw new Error('GNM mode-view helpers did not initialize.');

export function validateNmaInput(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('GNM input must be a JSON object.');
  const allowed = new Set(['coordinatesAngstrom', 'cutoffAngstrom', 'modeCount', 'name', 'selectedPositiveModeIndex']);
  if (Object.keys(value).some(key => !allowed.has(key)) || !['coordinatesAngstrom', 'cutoffAngstrom', 'modeCount'].every(key => Object.hasOwn(value, key))) {
    throw new TypeError('GNM input must contain coordinatesAngstrom, cutoffAngstrom, and modeCount, with optional name.');
  }
  if (JSON.stringify(value).length > MAX_INPUT_BYTES) throw new RangeError(`GNM input must be at most ${MAX_INPUT_BYTES} characters.`);
  const points = value.coordinatesAngstrom;
  if (!Array.isArray(points) || points.length < 2 || points.length > 64) throw new RangeError('Provide between 2 and 64 coordinate triples.');
  if (!points.every(point => Array.isArray(point) && point.length === 3
    && point.every(number => typeof number === 'number' && Number.isFinite(number) && Math.abs(number) <= 1000))) {
    throw new TypeError('Every coordinate must be a finite x, y, z triple within ±1000 angstrom.');
  }
  if (typeof value.cutoffAngstrom !== 'number' || !Number.isFinite(value.cutoffAngstrom) || value.cutoffAngstrom <= 0 || value.cutoffAngstrom > 100) {
    throw new RangeError('Cutoff must be finite and between 0 and 100 angstrom.');
  }
  if (!Number.isSafeInteger(value.modeCount) || value.modeCount < 1 || value.modeCount >= points.length) {
    throw new RangeError('Mode count must be an integer from 1 to node count minus one.');
  }
  if (value.name != null && (typeof value.name !== 'string' || !/^[A-Za-z0-9-]{1,48}$/u.test(value.name))) {
    throw new TypeError('Optional name must contain 1–48 letters, digits, or hyphens.');
  }
  const selectedPositiveModeIndex = modeViewCore.validateSelectedPositiveModeIndex(value.selectedPositiveModeIndex, value.modeCount);
  return { name: value.name ?? 'input-network', coordinatesAngstrom: points.map(point => [...point]), cutoffAngstrom: value.cutoffAngstrom, modeCount: value.modeCount, ...(selectedPositiveModeIndex === undefined ? {} : { selectedPositiveModeIndex }) };
}
