export const OPENMM_FORCE_UNITS = 'kJ/(mol nm)';

export function hasOpenMMForceVectors(result) {
  return result?.provenance?.engine === 'OpenMM' && result.forceVectors?.units === OPENMM_FORCE_UNITS
    && Array.isArray(result.forceVectors.sites) && result.forceVectors.sites.length >= 2
    && result.forceVectors.sites.length <= 3;
}

export function openMMForceArrowSpecs(network, forceVectors) {
  if (!network || !Array.isArray(network.nodeCoordinatesAngstrom)
    || !forceVectors || forceVectors.units !== OPENMM_FORCE_UNITS
    || !Array.isArray(forceVectors.sites) || forceVectors.sites.length !== network.nodeCoordinatesAngstrom.length
    || forceVectors.sites.length < 2 || forceVectors.sites.length > 3) return [];
  const magnitudes = forceVectors.sites.map(site => Math.hypot(...site.vector));
  const largest = Math.max(...magnitudes);
  if (!Number.isFinite(largest) || largest === 0) return [];
  return forceVectors.sites.flatMap((site, index) => {
    const magnitude = magnitudes[index];
    if (magnitude === 0) return [];
    const start = network.nodeCoordinatesAngstrom[index];
    const ratio = magnitude / largest;
    const length = 0.55 + 0.65 * ratio;
    const end = start.map((coordinate, axis) => coordinate + (site.vector[axis] / magnitude) * length);
    if (!end.every(Number.isFinite)) return [];
    return [{ start: { x: start[0], y: start[1], z: start[2] },
      end: { x: end[0], y: end[1], z: end[2] }, radius: 0.055, color: '#ff9f43' }];
  });
}

export function drawOpenMMForceArrows(viewer, network, forceVectors) {
  if (!viewer || typeof viewer.addArrow !== 'function') return 0;
  const specs = openMMForceArrowSpecs(network, forceVectors);
  specs.forEach(spec => viewer.addArrow(spec));
  return specs.length;
}

export function cloneForceBearingResult(result) {
  return hasOpenMMForceVectors(result) ? JSON.parse(JSON.stringify(result)) : result;
}

export function createOpenMMForceOverlayState() {
  let result = null;
  let enabled = false;
  return Object.freeze({
    setResult(next) {
      if (result !== next) enabled = false;
      result = hasOpenMMForceVectors(next) ? next : null;
      return this.getState();
    },
    clear() { result = null; enabled = false; return this.getState(); },
    setEnabled(value) {
      if (typeof value !== 'boolean') throw new TypeError('Force overlay preference must be boolean.');
      if (value && !hasOpenMMForceVectors(result)) throw new RangeError('Computed OpenMM force vectors are not available for this result.');
      enabled = value;
      return this.getState();
    },
    getState() { return Object.freeze({ eligible: Boolean(result), enabled }); },
  });
}
