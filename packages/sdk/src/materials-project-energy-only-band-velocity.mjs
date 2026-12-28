import { inspectJson } from '../../contracts/src/json.ts';
import { canonical, object, parseJSON } from '../../imports/src/json.ts';
import { sha256Text } from '../../chains/src/sha256.ts';
import { inspectMaterialsProjectBands } from './materials-project-bands.mjs';
import { inspectRefinedBandVelocityEvidence } from './refined-band-velocity.mjs';

const MIN_STEP = 1e-5, MAX_STEP = 0.05, POINT_TOLERANCE = 1e-10;
const DUALITY_TOLERANCE = 1e-8, CROSSING_GAP_TOLERANCE_EV = 1e-6, TWO_PI = 2 * Math.PI;
const exact = (value, fields) => !!value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).sort().join(',') === fields;
const vector = value => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
const label = value => typeof value === 'string' && value.length > 0 && value.length <= 160 &&
  value === value.trim() && !/[\x00-\x1f\x7f]/.test(value);
const fail = code => { throw Object.assign(Error('Energy-only band velocity evidence unavailable.'), { code }); };
const active = signal => { if (signal?.aborted) fail('CANCELLED'); };
const close = (a, b, tolerance) => Math.abs(a - b) <= tolerance;
const dot = (a, b) => a.reduce((sum, value, index) => sum + value * b[index], 0);

function rows3(value) {
  return Array.isArray(value) && value.length === 3 && value.every(vector);
}

function cartesian(fractional, reciprocalRows) {
  return [0, 1, 2].map(axis => fractional.reduce((sum, coefficient, row) =>
    sum + coefficient * reciprocalRows[row][axis], 0));
}

function sameReciprocalOccurrence(left, right, reciprocalRows) {
  const residual = left.map((value, index) => {
    const difference = value - right[index];
    return difference - Math.round(difference);
  });
  return cartesian(residual, reciprocalRows).every(value => Math.abs(value) <= POINT_TOLERANCE);
}

async function validateGeometry(geometry, identity) {
  const baseFields=['directLatticeRowsAngstrom','frameId','reciprocalBasisRowsAngstromInverse','reciprocalConvention'].sort().join(',');
  const geometryFields=Object.keys(geometry ?? {}).sort().join(',');
  if (![baseFields,[...baseFields.split(','),'orderedStructure'].sort().join(',')].includes(geometryFields) ||
    !label(geometry.frameId) || geometry.reciprocalConvention !== 'includes-2pi' ||
    !rows3(geometry.directLatticeRowsAngstrom) || !rows3(geometry.reciprocalBasisRowsAngstromInverse))
    fail('INVALID_GEOMETRY');
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    const expected = i === j ? TWO_PI : 0;
    if (!close(dot(geometry.directLatticeRowsAngstrom[i], geometry.reciprocalBasisRowsAngstromInverse[j]), expected,
      DUALITY_TOLERANCE)) fail('RECIPROCAL_DUALITY_MISMATCH');
  }
  let orderedStructureBinding='lattice-only-no-ordered-structure-authentication';
  if (Object.hasOwn(geometry,'orderedStructure')) {
    const structure=geometry.orderedStructure;
    if (!structure || typeof structure!=='object' || Array.isArray(structure) ||
      !exact(structure,'id,kind,lattice,periodic,phaseId,provenance,sites,symmetry') ||
      !label(structure.id) || structure.kind!=='structure' || !label(structure.phaseId) ||
      !structure.lattice || typeof structure.lattice!=='object' ||
      !exact(structure.lattice,'convention,unit,vectors') || structure.lattice.unit!=='angstrom' ||
      structure.lattice.convention!=='row_vectors' || !Array.isArray(structure.periodic) ||
      structure.periodic.length!==3 || !structure.periodic.every(value=>value===true) ||
      !structure.provenance || typeof structure.provenance!=='object' || Array.isArray(structure.provenance) ||
      !structure.symmetry || typeof structure.symmetry!=='object' || Array.isArray(structure.symmetry) ||
      !rows3(structure.lattice.vectors) || !Array.isArray(structure.sites) || structure.sites.length<1 ||
      structure.sites.some(site=>!site || typeof site!=='object' || Array.isArray(site) ||
        !exact(site,'fractional,id,species') || !label(site.id) || !vector(site.fractional) ||
        !Array.isArray(site.species) || !site.species.length || site.species.some(species=>
          !species || typeof species!=='object' || Array.isArray(species) ||
          !exact(species,'element,occupancy') || !label(species.element) || !Number.isFinite(species.occupancy) ||
          species.occupancy<=0 || species.occupancy>1))) fail('INVALID_ORDERED_STRUCTURE');
    if (canonical(structure.lattice.vectors)!==canonical(geometry.directLatticeRowsAngstrom))
      fail('STRUCTURE_LATTICE_MISMATCH');
    if (await sha256Text(canonical(structure))!==identity.structureSHA256) fail('STRUCTURE_PIN_MISMATCH');
    orderedStructureBinding='caller-ordered-structure-record-hash-and-lattice-matched';
  } else {
    const latticeOnlyCell={id:identity.materialId,lattice:{vectors:geometry.directLatticeRowsAngstrom}};
    if (await sha256Text(canonical(latticeOnlyCell))!==identity.structureSHA256) fail('STRUCTURE_PIN_MISMATCH');
  }
  const maxDualityError=Math.max(...geometry.directLatticeRowsAngstrom.flatMap((row,i)=>
    geometry.reciprocalBasisRowsAngstromInverse.map((reciprocal,j)=>
      Math.abs(dot(row,reciprocal)-(i===j?TWO_PI:0)))));
  return { maxDualityError, orderedStructureBinding,
    structureAuthentication:false };
}

function inspectCrossings(data, spinKey, selection, kIndices, declaredCount) {
  const channel = data.bands[spinKey], bandMap = data.sourceIndices?.bands;
  if (!Array.isArray(channel) || !Array.isArray(bandMap) || bandMap.length !== channel.length ||
    !Number.isSafeInteger(declaredCount) || declaredCount !== channel.length || declaredCount < 2 ||
    bandMap.some((index, position) => !Number.isSafeInteger(index) || index !== position))
    fail('SOURCE_BAND_MAP_REQUIRED');
  const selected = channel[selection.bandIndex];
  if (!Array.isArray(selected)) fail('INVALID_SELECTED_BAND');
  const center = selected[selection.kIndex];
  for (let band = 0; band < channel.length; band++) {
    if (band === selection.bandIndex) continue;
    const centerGap = center - channel[band][selection.kIndex];
    if (Math.abs(centerGap) <= CROSSING_GAP_TOLERANCE_EV) fail('AMBIGUOUS_CROSSING');
    const sign = Math.sign(centerGap);
    for (const kIndex of kIndices) {
      const gap = selected[kIndex] - channel[band][kIndex];
      if (Math.abs(gap) <= CROSSING_GAP_TOLERANCE_EV || Math.sign(gap) !== sign)
        fail('AMBIGUOUS_CROSSING');
    }
  }
  return Object.freeze({ bandRows: channel.length, sourceBandIndices: Object.freeze([...bandMap]), toleranceEV: CROSSING_GAP_TOLERANCE_EV,
    selectedSourceIndex: bandMap[selection.bandIndex], lowerEdge: selection.bandIndex === 0,
    upperEdge: selection.bandIndex === channel.length - 1, status: 'stable-at-19-supplied-positions' });
}

/** Bind an energy-only scalar/collinear band slice to the existing refined stencil reader. */
export async function inspectEnergyOnlyBandVelocityEvidence(input, signal) {
  active(signal);
  inspectJson(input, { maxBytes: 1048576, maxDepth: 18, maxNodes: 50000 });
  if (!exact(input, 'derivative,expected,geometry,pathOnly,reciprocalConvention,schema,selection,sourceBandCount,sourceText,stateDeclaration,stencil,velocity') ||
    input.schema !== 'mp-energy-only-refined-band-velocity@1' || input.pathOnly !== false ||
    input.reciprocalConvention !== 'includes-2pi') fail('INVALID_PACKET');
  const request = JSON.parse(JSON.stringify(input));
  if (!exact(request.stateDeclaration, 'degeneracyState,stateContinuity') ||
    request.stateDeclaration.degeneracyState !== 'nondegenerate' ||
    request.stateDeclaration.stateContinuity !== 'isolated-away-from-crossings') fail('STATE_DECLARATION_REQUIRED');
  const selection = object(request.selection, ['spin', 'bandIndex', 'kIndex', 'siteId', 'orbital']);
  const expected = request.expected;
  if (typeof request.sourceText !== 'string' || !exact(request.stencil, 'levels') ||
    !Array.isArray(request.stencil.levels) || request.stencil.levels.length !== 3) fail('INVALID_PACKET');
  const bands = await inspectMaterialsProjectBands({ expected, sourceText: request.sourceText, selection }, signal);
  active(signal);
  const data = parseJSON(request.sourceText);
  const geometryAudit = await validateGeometry(request.geometry, bands.identity);
  active(signal);
  if (bands.projection !== null || bands.identity.orbitals !== null ||
    !['nonpolarized', 'collinear'].includes(bands.identity.spin)) fail('ENERGY_ONLY_SLICE_REQUIRED');
  if (bands.identity.sampling !== 'uniform') fail('PATH_ONLY_SOURCE');
  if (!bands.matchedSourcePoint || !bands.sourcePosition || !Number.isSafeInteger(bands.sourcePosition.bandIndex) ||
    bands.sourcePosition.bandIndex < 0 || !Number.isSafeInteger(bands.sourcePosition.kIndex) || bands.sourcePosition.kIndex < 0)
    fail('SOURCE_POINT_REQUIRED');
  const pointMap = data.sourceIndices?.kpoints;
  if (!Array.isArray(pointMap) || pointMap.length !== data.kpoints.length ||
    pointMap.some(index => !Number.isSafeInteger(index) || index < 0) || new Set(pointMap).size !== pointMap.length)
    fail('SOURCE_POINT_MAP_REQUIRED');
  const sourceBandOneBased = bands.sourcePosition.bandIndex + 1;
  if (sourceBandOneBased < 1) fail('SOURCE_BAND_MAP_REQUIRED');
  const spinKey = selection.spin === 'down' ? '-1' : '1';
  const sourceKIndices = [bands.selection.kIndex];
  const levels = [];
  const localPositions = new Set(sourceKIndices);
  const fractionalPositions = [data.kpoints[bands.selection.kIndex]];
  const centerCartesian = cartesian(data.kpoints[bands.selection.kIndex], request.geometry.reciprocalBasisRowsAngstromInverse);
  for (let levelIndex = 0; levelIndex < 3; levelIndex++) {
    active(signal);
    const level = request.stencil.levels[levelIndex];
    if (!exact(level, 'samples,step,stepUnit') || !Number.isFinite(level.step) ||
      level.step < MIN_STEP || level.step > MAX_STEP || level.stepUnit !== 'angstrom^-1' ||
      (levelIndex > 0 && level.step !== request.stencil.levels[0].step / 2 ** levelIndex) ||
      !Array.isArray(level.samples) || level.samples.length !== 6) fail('INVALID_STENCIL');
    const pairs = new Set();
    const samples = [];
    for (const sample of level.samples) {
      if (!exact(sample, 'axisId,kIndex,side') || !['x', 'y', 'z'].includes(sample.axisId) ||
        !['plus', 'minus'].includes(sample.side) || !Number.isSafeInteger(sample.kIndex) ||
        sample.kIndex < 0 || sample.kIndex >= data.kpoints.length) fail('INVALID_STENCIL_SAMPLE');
      const key = sample.axisId + ':' + sample.side;
      if (pairs.has(key)) fail('DUPLICATE_STENCIL_SAMPLE');
      pairs.add(key);
      if (localPositions.has(sample.kIndex)) fail('DUPLICATE_POSITION');
      localPositions.add(sample.kIndex);
      const fractional = data.kpoints[sample.kIndex];
      if (fractionalPositions.some(position => sameReciprocalOccurrence(position, fractional,
        request.geometry.reciprocalBasisRowsAngstromInverse))) fail('DUPLICATE_POSITION');
      fractionalPositions.push(fractional);
      sourceKIndices.push(sample.kIndex);
      const kCartesian = cartesian(data.kpoints[sample.kIndex], request.geometry.reciprocalBasisRowsAngstromInverse);
      const axis = 'xyz'.indexOf(sample.axisId), sign = sample.side === 'plus' ? 1 : -1;
      for (let component = 0; component < 3; component++) {
        const target = centerCartesian[component] + (component === axis ? sign * level.step : 0);
        if (!close(kCartesian[component], target, POINT_TOLERANCE)) fail('CARTESIAN_STENCIL_MISMATCH');
      }
      samples.push({ axisId: sample.axisId, side: sample.side, bandIndex: sourceBandOneBased,
        stateId: bands.identity.materialId + ':' + bands.identity.taskId + ':' + selection.spin + ':' + sourceBandOneBased,
        energyEV: data.bands[spinKey][selection.bandIndex][sample.kIndex], kCartesian });
    }
    if (pairs.size !== 6 || ['x', 'y', 'z'].some(axis => !['plus', 'minus'].every(side => pairs.has(axis + ':' + side))))
      fail('INCOMPLETE_STENCIL');
    levels.push({ step: level.step, stepUnit: 'angstrom^-1', samples });
  }
  if (sourceKIndices.length !== 19 || localPositions.size !== 19 || fractionalPositions.length !== 19)
    fail('NINETEEN_DISTINCT_POSITIONS_REQUIRED');
  const centerFractional = data.kpoints[bands.selection.kIndex];
  if (!vector(centerFractional) || sameReciprocalOccurrence(centerFractional, [0, 0, 0],
    request.geometry.reciprocalBasisRowsAngstromInverse)) fail('RECIPROCAL_GAMMA_CENTER_REQUIRED');
  const crossing = inspectCrossings(data, spinKey, selection, sourceKIndices, request.sourceBandCount);
  active(signal);
  const spinConvention = bands.identity.spin === 'nonpolarized' ? 'spinless' : 'collinear';
  const spinState = bands.identity.spin === 'nonpolarized' ? 'spinless' : selection.spin;
  const context = {
    bandIndex: sourceBandOneBased,
    continuityEvidence: 'Selected-channel order is stable at 19 supplied positions; between-position continuity is unverified.',
    crystalId: bands.identity.materialId, crystalSHA256: bands.identity.structureSHA256,
    degeneracyState: 'nondegenerate', energyZero: bands.identity.energyZero, frameKind: 'crystal-cartesian',
    kCartesian: centerCartesian, pathOnly: false, reciprocalConvention: request.reciprocalConvention,
    reciprocalUnit: 'angstrom^-1', referenceFrameId: request.geometry.frameId,
    sourceEvidenceNote: 'Caller-declared nondegenerate isolated state; declaration and provenance remain unverified.',
    sourceId: bands.identity.taskId, sourceSHA256: bands.identity.sourceSHA256, spinConvention, spinState,
    stateContinuity: 'isolated-away-from-crossings',
    stateId: bands.identity.materialId + ':' + bands.identity.taskId + ':' + selection.spin + ':' + sourceBandOneBased
  };
  const evidence = {
    schema: 'refined-band-velocity-evidence@1', context,
    axes: ['x', 'y', 'z'].map((axisId, index) => ({ axisId,
      vector: [0, 1, 2].map(component => Number(component === index)) })),
    levels, derivative: request.derivative, velocity: request.velocity
  };
  const refined = inspectRefinedBandVelocityEvidence(evidence);
  active(signal);
  return Object.freeze({ schema: 'mp-energy-only-band-velocity-review@1', status: refined.status,
    selection: Object.freeze({ spin: selection.spin, bandIndex: selection.bandIndex,
      sourceBandIndex: bands.sourcePosition.bandIndex, bandIndexOneBased: sourceBandOneBased,
      kIndex: selection.kIndex, sourceKIndex: bands.sourcePosition.kIndex, energyEV: bands.energyEV,
      exportSHA256: bands.exportSHA256, inspectionSHA256: bands.inspectionSHA256,
      methodSHA256: bands.identity.methodSHA256, sourceSHA256: bands.identity.sourceSHA256,
      rightsSHA256: bands.identity.rightsSHA256,
      energyZero: bands.identity.energyZero, materialId: bands.identity.materialId, taskId: bands.identity.taskId,
      structureSHA256: bands.identity.structureSHA256 }),
    geometry: Object.freeze({ frameId: request.geometry.frameId, reciprocalConvention: request.reciprocalConvention,
      dualityVerified: true, maxDualityError: geometryAudit.maxDualityError,
      orderedStructureBinding:geometryAudit.orderedStructureBinding,structureAuthentication:geometryAudit.structureAuthentication }),
    stencil: Object.freeze({ distinctPositions: 19, originalKIndices: Object.freeze(sourceKIndices.map(index => pointMap[index])),
      crossing, betweenPositionContinuity: 'unverified' }),
    stateDeclaration: Object.freeze({ degeneracy: 'caller-declared-nondegenerate-unverified',
      continuity: 'caller-declared-and-position-order-checked-between-position-continuity-unverified' }),
    refinedVelocity: refined, trust: 'caller-supplied-unverified', independentProvenanceEstablished: false,
    physicalQualification: false, scientificQualification: false, solverExecuted: false });
}

const method = 'catalogue.materials-project-energy-only-band-velocity';
const agentErrorCodes = new Set(['AMBIGUOUS_CROSSING', 'CANCELLED', 'PATH_ONLY_SOURCE', 'RESOURCE_LIMIT', 'STALE_SELECTION', 'UNSUPPORTED_SPIN']);

/** Bounded JSON adapter for the existing energy-only review. It never imports or executes a solver. */
export async function dispatchEnergyOnlyBandVelocityAgent(text, signal) {
  let requestId = 'invalid-request';
  try {
    active(signal);
    const command = object(parseJSON(text), ['arguments', 'method', 'protocolVersion', 'requestId']);
    inspectJson(command, { maxBytes: 1048576, maxDepth: 20, maxNodes: 50000 });
    requestId = command.requestId;
    if (command.method !== method || command.protocolVersion !== 1 || !label(requestId) ||
      !Array.isArray(command.arguments) || command.arguments.length !== 1) fail('INVALID_AGENT_REQUEST');
    const value = await inspectEnergyOnlyBandVelocityEvidence(command.arguments[0], signal);
    active(signal);
    const reply = { protocolVersion: 1, requestId, method, ok: true, value };
    inspectJson(reply, { maxBytes: 65536, maxDepth: 24, maxNodes: 50000 });
    return JSON.stringify(reply);
  } catch (error) {
    const code = signal?.aborted ? 'CANCELLED' : agentErrorCodes.has(error?.code) ? error.code : 'VALIDATION_FAILED';
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: false,
      error: { code, message: 'Energy-only band velocity evidence unavailable.', diagnostics: [] } });
  }
}
