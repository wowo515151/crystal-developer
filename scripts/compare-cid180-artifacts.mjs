import { canonical } from '../packages/imports/src/json.ts';

// Host-only diagnostic on already validated artifacts. Never changes either artifact.
export function compareCID180Artifacts(browser, native) {
  const tolerance = 1e-8;
  const equal = (a, b) => canonical(a) === canonical(b);
  const identity = v => ({ captureSHA256:v.captureSHA256, molBlockSHA256:v.molBlockSHA256,
    graphSHA256:v.graphSHA256, method:v.method, frame:v.frame, engine:v.engine,
    parameters:v.parameters, coordinateFrame:v.coordinateFrame, energyUnits:v.energyUnits,
    coordinateUnits:v.coordinateUnits, unitBasis:v.unitBasis, scope:v.scope,
    freshFieldEnergyTolerance:v.freshFieldEnergyTolerance, outcome:v.outcome, selectedSeed:v.selectedSeed });
  const groups = { identity:equal(identity(browser), identity(native)), attempts:true, mapping:true,
    preparation:true, coordinates:true, energies:true };
  let maxCoordinate = 0, maxEnergy = 0, valid = true;
  const difference = (a, b, kind) => {
    if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(a-b)) { valid = false; return; }
    const d = Math.abs(a-b);
    if (d !== 0) groups[kind] = false;
    if (kind === 'coordinates') maxCoordinate = Math.max(maxCoordinate, d);
    else maxEnergy = Math.max(maxEnergy, d);
  };
  const coordinates = (a, b) => {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || a.length > 32) { valid = false; return; }
    for (let i = 0; i < a.length; i++) {
      if (!Array.isArray(a[i]) || !Array.isArray(b[i]) || a[i].length !== 3 || b[i].length !== 3) { valid = false; return; }
      for (let j = 0; j < 3; j++) difference(a[i][j], b[i][j], 'coordinates');
    }
  };
  if (!Array.isArray(browser.attempts) || !Array.isArray(native.attempts) ||
      browser.attempts.length !== 2 || native.attempts.length !== 2) valid = false;
  else for (let i = 0; i < 2; i++) {
    const a = browser.attempts[i], b = native.attempts[i];
    const status = x => ({ seed:x.seed, status:x.status, statusCode:x.statusCode,
      minimizerReturnCode:x.minimizerReturnCode, mappingRejection:x.mappingRejection ?? null });
    groups.attempts &&= equal(status(a), status(b));
    groups.mapping &&= equal(a.sourceToNative ?? null, b.sourceToNative ?? null) &&
      equal(a.generated?.initialSourceToNative ?? null, b.generated?.initialSourceToNative ?? null);
    groups.preparation &&= equal(a.generated?.preparation ?? null, b.generated?.preparation ?? null);
    if (!!a.generated !== !!b.generated) { valid = false; continue; }
    if (a.generated) {
      coordinates(a.generated.initialCoordinates, b.generated.initialCoordinates);
      if ('energyRecheck' in a.generated || 'energyRecheck' in b.generated) {
        difference(a.generated.energyRecheck, b.generated.energyRecheck, 'energies');
        difference(a.generated.energyDifference, b.generated.energyDifference, 'energies');
      }
    }
    if (a.status === 'success' && b.status === 'success') {
      coordinates(a.coordinatesAngstrom, b.coordinatesAngstrom);
      for (const key of ['initialEnergy','minimizedEnergy','energyChange']) difference(a[key], b[key], 'energies');
    } else if (a.status !== b.status) valid = false;
  }
  const structural = groups.identity && groups.attempts && groups.mapping && groups.preparation;
  const exact = valid && structural && groups.coordinates && groups.energies;
  const outcome = !valid || !structural ? 'STRUCTURAL_DIFFERENCE' : exact ? 'EXACT' :
    maxCoordinate <= tolerance && maxEnergy <= tolerance ? 'NUMERIC_WITHIN_DIAGNOSTIC_TOLERANCE' : 'NUMERIC_BEYOND_DIAGNOSTIC_TOLERANCE';
  return { outcome, groups, valid, maxCoordinate, maxEnergy, tolerance };
}
