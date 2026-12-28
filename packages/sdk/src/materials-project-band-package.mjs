import { inspectJson } from '../../contracts/src/json.ts';
import { canonical, parseJSON } from '../../imports/src/json.ts';
import { sha256Text } from '../../chains/src/sha256.ts';
import { compareInspectedBandPoints } from './materials-project-band-pair.mjs';
import { inspectMaterialsProjectBands } from './materials-project-bands.mjs';
import { compareMappedProjections, reviewProjectionOrder } from './materials-project-projection-order.mjs';
import { validateStructure } from '../../core/src/structures.ts';
import { validateOwnedStructure } from '../../projects/src/owned-project-contracts.ts';

const limit = 1048576;
const structureLimit = 1048576;
const packageLimit = 65536;
const structureContracts = Object.freeze({ validatePhase: () => false, validateSpecimen: () => false,
  validateStructure: validateOwnedStructure });
const fail = code => { throw Object.assign(new Error('Band selection package unavailable.'), { code }); };
const exact = (value, required, optional = []) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).every(key => required.includes(key) || optional.includes(key)) &&
  required.every(key => Object.hasOwn(value, key));

function snapshotRequest(value) {
  inspectJson(value, { maxBytes: limit, maxDepth: 14, maxNodes: 50000, maxArrayLength: 1024, maxProperties: 64 });
  if (!exact(value, ['expected', 'selection', 'sourceText']) || typeof value.sourceText !== 'string' ||
      new TextEncoder().encode(value.sourceText).byteLength > limit) fail('RESOURCE_LIMIT');
  return JSON.parse(JSON.stringify(value));
}

function snapshotPair(values) {
  if (!Array.isArray(values) || values.length !== 2) fail('VALIDATION_FAILED');
  const result = [];
  for (let index = 0; index < 2; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(values, String(index));
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) fail('VALIDATION_FAILED');
    result.push(descriptor.value);
  }
  return result;
}

function bodyFor(slots) {
  return { schema: 'mp-band-pair-selection-package@1', sourceInputsIncluded: false, slots };
}

function checkPackage(value) {
  if (!exact(value, ['schema', 'sourceInputsIncluded', 'slots', 'integrity']) ||
      value.schema !== 'mp-band-pair-selection-package@1' || value.sourceInputsIncluded !== false ||
      !Array.isArray(value.slots) || value.slots.length !== 2 ||
      !exact(value.integrity, ['algorithm', 'sha256']) || value.integrity.algorithm !== 'SHA-256' ||
      typeof value.integrity.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.integrity.sha256)) fail('PACKAGE_SHAPE');
  const [first, second] = value.slots;
  for (const [index, slot] of value.slots.entries()) {
    if (!exact(slot, ['slot', 'receipt']) || slot.slot !== (index === 0 ? 'first' : 'second') ||
        !exact(slot.receipt, ['expected', 'selection']) ||
        !exact(slot.receipt.expected, ['materialId', 'taskId', 'structureSHA256', 'exportSHA256'],
          ['sourceSHA256', 'methodSHA256', 'rightsSHA256', 'sourcePoint', 'sourceChecks', 'sourceGroup',
            'projectorDefinition', 'inspectionSHA256']) ||
        !exact(slot.receipt.selection, ['spin', 'bandIndex', 'kIndex', 'siteId', 'orbital'])) fail('PACKAGE_SHAPE');
  }
  if (first.slot === second.slot) fail('PACKAGE_ORDER');
  return value;
}

async function parsePackage(text) {
  if (typeof text !== 'string' || new TextEncoder().encode(text).byteLength > packageLimit) fail('RESOURCE_LIMIT');
  let value;
  try { value = parseJSON(text); } catch { fail('PACKAGE_JSON'); }
  inspectJson(value, { maxBytes: packageLimit, maxDepth: 18, maxNodes: 16000, maxArrayLength: 1024, maxProperties: 64 });
  checkPackage(value);
  if (await sha256Text(canonical(bodyFor(value.slots))) !== value.integrity.sha256) fail('PACKAGE_DIGEST');
  return value;
}

async function copyReceipt(request, expected, reading, signal) {
  const identity = reading.identity;
  const sourcePoint = reading.sourcePosition ? { spin: reading.sourcePosition.spin,
    bandIndex: reading.sourcePosition.bandIndex, kIndex: reading.sourcePosition.kIndex,
    sampling: identity.sampling, kFractional: [...reading.kFractional], energyEV: reading.energyEV,
    energyZero: identity.energyZero } : undefined;
  const pinned = { ...expected,
    ...(identity.sourceSHA256 ? { sourceSHA256: identity.sourceSHA256 } : {}),
    ...(identity.methodSHA256 ? { methodSHA256: identity.methodSHA256 } : {}),
    ...(identity.rightsSHA256 ? { rightsSHA256: identity.rightsSHA256 } : {}),
    ...(sourcePoint && !expected.sourcePoint ? { sourcePoint } : {}) };
  delete pinned.inspectionSHA256;
  const rebound = await inspectMaterialsProjectBands({ ...request, expected: pinned }, signal);
  return { expected: { ...pinned, inspectionSHA256: rebound.inspectionSHA256 }, selection: { ...rebound.selection } };
}

/** Export two exact receipt selections. Full source slices are deliberately excluded. */
export async function createMaterialsProjectBandPairSelectionPackage(requests, signal) {
  const snapshot = snapshotPair(requests).map(snapshotRequest);
  const slots = [];
  for (const [index, request] of snapshot.entries()) {
    if (signal?.aborted) fail('CANCELLED');
    const inspected = await inspectMaterialsProjectBands(request, signal);
    slots.push({ slot: index === 0 ? 'first' : 'second', receipt: await copyReceipt(request, request.expected, inspected, signal) });
  }
  const body = bodyFor(slots);
  const text = canonical({ ...body, integrity: { algorithm: 'SHA-256', sha256: await sha256Text(canonical(body)) } });
  if (new TextEncoder().encode(text).byteLength > packageLimit) fail('RESOURCE_LIMIT');
  return Object.freeze({ schema: body.schema, text, bytes: new TextEncoder().encode(text).byteLength,
    sourceInputsIncluded: false, slotCount: 2, authority: 'none' });
}

function snapshotSourceTexts(sourceTexts) {
  if (!Array.isArray(sourceTexts) || sourceTexts.length !== 2) fail('VALIDATION_FAILED');
  return [0, 1].map(index => {
    const descriptor = Object.getOwnPropertyDescriptor(sourceTexts, String(index));
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) fail('VALIDATION_FAILED');
    const value = descriptor.value;
    if (value === null) return null;
    if (typeof value !== 'string' || new TextEncoder().encode(value).byteLength > limit) fail('RESOURCE_LIMIT');
    return value;
  });
}

function snapshotStructureEvidence(evidence) {
  if (evidence === undefined) return [null, null];
  if (!Array.isArray(evidence) || evidence.length !== 2) fail('VALIDATION_FAILED');
  return [0, 1].map(index => {
    const descriptor = Object.getOwnPropertyDescriptor(evidence, String(index));
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) fail('VALIDATION_FAILED');
    const value = descriptor.value;
    if (value === null) return null;
    inspectJson(value, { maxBytes: structureLimit + 8192, maxDepth: 12, maxNodes: 50000,
      maxArrayLength: 10000, maxProperties: 64 });
    if (!exact(value, ['structureText', 'siteMappings']) || typeof value.structureText !== 'string' ||
        new TextEncoder().encode(value.structureText).byteLength > structureLimit ||
        !Array.isArray(value.siteMappings) || value.siteMappings.length > 1) fail('RESOURCE_LIMIT');
    const siteMappings = value.siteMappings.map(mapping => {
      if (!exact(mapping, ['sourceSiteIndex', 'structureSiteIndex', 'structureSiteId']) ||
          !Number.isSafeInteger(mapping.sourceSiteIndex) || mapping.sourceSiteIndex < 0 ||
          !Number.isSafeInteger(mapping.structureSiteIndex) || mapping.structureSiteIndex < 0 ||
          typeof mapping.structureSiteId !== 'string' || !mapping.structureSiteId) fail('VALIDATION_FAILED');
      return { sourceSiteIndex: mapping.sourceSiteIndex, structureSiteIndex: mapping.structureSiteIndex,
        structureSiteId: mapping.structureSiteId };
    });
    return { structureText: value.structureText, siteMappings };
  });
}

async function inspectLocalStructure(evidence, expectedDigest, sourcePosition, signal) {
  if (!evidence) return Object.freeze({ status: 'not-supplied', reason: 'LOCAL_STRUCTURE_NOT_REBOUND' });
  let structure;
  try {
    if (signal?.aborted) fail('CANCELLED');
    structure = parseJSON(evidence.structureText);
    inspectJson(structure, { maxBytes: structureLimit, maxDepth: 64, maxNodes: 200000,
      maxArrayLength: 10000, maxProperties: 1024 });
    const checked = validateStructure(structure, structureContracts);
    structure = checked.structure;
    if (await sha256Text(canonical(structure)) !== expectedDigest)
      return Object.freeze({ status: 'withheld', reason: 'ORDERED_STRUCTURE_DIGEST_MISMATCH' });
    if (signal?.aborted) fail('CANCELLED');
    const mapping = evidence.siteMappings[0] ?? null;
    let siteAttribution = Object.freeze({ status: 'withheld', reason: sourcePosition?.siteIndex == null
      ? 'SOURCE_ION_INDEX_UNAVAILABLE' : 'EXPLICIT_ION_SITE_MAPPING_NOT_SUPPLIED' });
    if (mapping && sourcePosition?.siteIndex === mapping.sourceSiteIndex) {
      const site = structure.sites[mapping.structureSiteIndex];
      if (!site || site.id !== mapping.structureSiteId) {
        siteAttribution = Object.freeze({ status: 'withheld', reason: 'MAPPED_SITE_INDEX_ID_DISAGREEMENT' });
      } else {
        siteAttribution = Object.freeze({ status: 'caller-mapping-matched', sourceSiteIndex: mapping.sourceSiteIndex,
          structureSiteIndex: mapping.structureSiteIndex, siteId: site.id,
          mappingAuthority: 'caller-declared-only' });
      }
    } else if (mapping) {
      siteAttribution = Object.freeze({ status: 'withheld', reason: 'SOURCE_ION_INDEX_MAPPING_DISAGREEMENT' });
    }
    return Object.freeze({ status: 'verified-local-structure-digest', structureSHA256: expectedDigest,
      ordered: checked.ordered, volumeAngstrom3: checked.volumeAngstrom3,
      cell: Object.freeze({ unit: structure.lattice.unit, convention: structure.lattice.convention,
        vectors: structure.lattice.vectors }), periodic: structure.periodic,
      sites: Object.freeze(structure.sites.map((site, index) => Object.freeze({ index, id: site.id,
        fractional: site.fractional, species: Object.freeze(site.species.map(item => Object.freeze({
          element: item.element, occupancy: item.occupancy }))) }))), siteAttribution,
      sourceBytesIncluded: false });
  } catch (error) {
    if (error?.code === 'CANCELLED') throw error;
    return Object.freeze({ status: 'withheld', reason: 'LOCAL_STRUCTURE_INVALID_OR_UNSUPPORTED' });
  }
}

function safePhase(slot, phase, sourceText, structure) {
  if (phase.status !== 'inspected') return Object.freeze({ slot: slot.slot, status: 'held', code: phase.code,
    sourceBound: false, rights: 'unverified', authority: 'none' });
  const value = phase.value;
  const order = sourceText ? reviewProjectionOrder(value, sourceText) : 'unavailable';
  const sourceGroup = value.sourceGroup ? Object.freeze({ status: value.sourceGroup.status,
    reason: value.sourceGroup.reason ?? null, matched: value.sourceGroup.matched, declared: value.sourceGroup.declared }) : null;
  const sourcePosition = value.sourcePosition ? Object.freeze({ spin: value.sourcePosition.spin,
    bandIndex: value.sourcePosition.bandIndex, kIndex: value.sourcePosition.kIndex,
    siteIndex: value.sourcePosition.siteIndex, orbitalIndex: value.sourcePosition.orbitalIndex }) : null;
  const mappedSite = structure.status === 'verified-local-structure-digest' &&
    structure.siteAttribution.status === 'caller-mapping-matched'
    ? structure.sites[structure.siteAttribution.structureSiteIndex] : null;
  return Object.freeze({ slot: slot.slot, status: 'reopened', sourceBound: true,
    identity: Object.freeze({ materialId: value.identity.materialId, taskId: value.identity.taskId,
      structureSHA256: value.identity.structureSHA256, methodSHA256: value.identity.methodSHA256,
      sourceSHA256: value.identity.sourceSHA256, rightsSHA256: value.identity.rightsSHA256 }),
    selection: Object.freeze({ ...value.selection }), sourcePosition, energyEV: value.energyEV,
    siteBinding: Object.freeze({ siteId: value.selection.siteId, originalSiteIndex: sourcePosition?.siteIndex ?? null,
      ...(mappedSite ? { structureSiteId: mappedSite.id } : {}),
      species: mappedSite?.species ?? 'not-supplied-by-band-slice' }),
    energyZero: value.identity.energyZero,
    geometry: structure.status === 'not-supplied'
      ? Object.freeze({ status: 'structure-reference-only', structureSHA256: value.identity.structureSHA256,
        coordinatesIncluded: false }) : structure,
    projection: Object.freeze({ status: value.projection ? 'supplied-raw-value-present' : 'unavailable-not-supplied',
      axisOrder: order, normalized: false }),
    group: sourceGroup,
    occupancy: structure.status === 'verified-local-structure-digest'
      ? Object.freeze({ status: 'caller-mapped-local-structure', siteAttribution: structure.siteAttribution,
        values: structure.siteAttribution.status === 'caller-mapping-matched'
          ? structure.sites[structure.siteAttribution.structureSiteIndex].species : null })
      : Object.freeze({ status: 'unavailable-not-supplied', reason: 'NO_OCCUPANCY_AXIS_IN_SLICE' }),
    rights: Object.freeze({ status: 'unverified', rightsSHA256: value.identity.rightsSHA256 }),
    motion: Object.freeze({ velocity: Object.freeze({ status: 'withheld', reason:
      order === 'ambiguous-square' ? 'AMBIGUOUS_PROJECTION_ORDER_AND_NO_INDEPENDENT_DERIVATIVE' : 'NO_INDEPENDENT_DERIVATIVE_OR_CONTINUITY_EVIDENCE' }),
      transport: Object.freeze({ status: 'withheld', reason: 'NO_TRANSPORT_MESH_OR_TRANSPORT_METHOD_EVIDENCE' }) }),
    modelAdmissionCount: 0 });
}

/** Cold reopen requires both exact local slice texts; absent inputs remain explicit held slots. */
export async function reopenMaterialsProjectBandPairSelectionPackage(packageText, sourceTexts, signal, structureEvidence) {
  const sources = snapshotSourceTexts(sourceTexts);
  const structures = snapshotStructureEvidence(structureEvidence);
  const value = await parsePackage(packageText);
  const phases = [];
  const readings = [];
  for (const [index, slot] of value.slots.entries()) {
    if (signal?.aborted) fail('CANCELLED');
    if (sources[index] === null) {
      phases.push({ status: 'held', code: 'SOURCE_NOT_REBOUND' });
      readings.push(null);
      continue;
    }
    try {
      const reading = await inspectMaterialsProjectBands({ ...slot.receipt, sourceText: sources[index] }, signal);
      phases.push({ status: 'inspected', value: reading });
      readings.push(reading);
    } catch (error) {
      phases.push({ status: 'held', code: ['RESOURCE_LIMIT', 'STALE_SELECTION', 'CANCELLED', 'UNSUPPORTED_SPIN']
        .includes(error?.code) ? error.code : 'VALIDATION_FAILED' });
      readings.push(null);
    }
  }
  const reopened = await Promise.all(value.slots.map(async (slot, index) => {
    const sourcePosition = phases[index].status === 'inspected' ? phases[index].value.sourcePosition : null;
    const geometry = await inspectLocalStructure(structures[index], slot.receipt.expected.structureSHA256,
      sourcePosition, signal);
    const phase = safePhase(slot, phases[index], sources[index], geometry);
    if (phase.status !== 'reopened') return geometry.status === 'not-supplied' ? phase
      : Object.freeze({ ...phase, geometry });
    return phase;
  }));
  let comparison = Object.freeze({ energy: Object.freeze({ reason: 'MISSING_BRANCH', energyAgreement: null }),
    projection: null, physicalAgreement: 'not-performed' });
  if (readings.every(Boolean)) {
    const energy = compareInspectedBandPoints(readings[0], readings[1]);
    const left = { ...readings[0], sourceText: sources[0] }, right = { ...readings[1], sourceText: sources[1] };
    const ordered = reopened.every(phase => phase.projection.axisOrder === 'transpose-distinguished');
    const sameProjector = readings[0].identity.projectorDefinition &&
      readings[0].identity.projectorDefinition === readings[1].identity.projectorDefinition;
    const projection = energy.reason !== 'SAME_SUPPLIED_POINT' ? null : !readings[0].projection || !readings[1].projection
      ? Object.freeze({ status: 'unavailable-projection', compared: 0, conflicts: 0 })
      : !sameProjector ? Object.freeze({ status: 'withheld-projector-mismatch', compared: 0, conflicts: 0 })
        : !ordered ? Object.freeze({ status: 'withheld-axis-order', reason: reopened[0].projection.axisOrder,
          compared: 0, conflicts: 0 })
          : Object.freeze(compareMappedProjections(left, right));
    comparison = Object.freeze({ energy: Object.freeze(energy), projection, physicalAgreement: 'not-performed' });
  }
  return Object.freeze({ schema: 'mp-band-pair-cold-reopen@1', packageSchema: value.schema,
    packageIntegrity: Object.freeze({ status: 'digest-matched', algorithm: value.integrity.algorithm,
      sha256: value.integrity.sha256 }), phases: Object.freeze(reopened), comparison,
    scope: 'Exact local receipt and source-byte consistency only. No source authenticity, rights, phase identity, physical agreement, solver or model qualification.',
    authority: 'none', execution: 'not-run' });
}

/** Bounded serialized SDK interface for pair export and cold reopen. */
export async function dispatchMaterialsProjectBandPackageAgent(text, signal) {
  let requestId = 'invalid-request';
  const responseLimit = packageLimit + 2 * structureLimit + 8192;
  const requestLimit = packageLimit + 2 * limit + 2 * structureLimit + 16384;
  try {
    if (signal?.aborted) fail('CANCELLED');
    if (typeof text !== 'string' || new TextEncoder().encode(text).byteLength > requestLimit) fail('RESOURCE_LIMIT');
    const command = parseJSON(text);
    inspectJson(command, { maxBytes: requestLimit, maxDepth: 18, maxNodes: 100000,
      maxArrayLength: 1024, maxProperties: 64 });
    if (!exact(command, ['protocolVersion', 'requestId', 'method', 'arguments']) || command.protocolVersion !== 1 ||
        typeof command.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,95}$/.test(command.requestId) ||
        command.method !== 'catalogue.materials-project-band-package' || !Array.isArray(command.arguments) ||
        command.arguments.length !== 1) fail('VALIDATION_FAILED');
    requestId = command.requestId;
    const argument = command.arguments[0];
    if (!argument || typeof argument !== 'object' || Array.isArray(argument)) fail('VALIDATION_FAILED');
    let value;
    if (argument.operation === 'export' && exact(argument, ['operation', 'requests']))
      value = await createMaterialsProjectBandPairSelectionPackage(argument.requests, signal);
    else if (argument.operation === 'reopen' && exact(argument, ['operation', 'packageText', 'sourceTexts'], ['structureEvidence']))
      value = await reopenMaterialsProjectBandPairSelectionPackage(argument.packageText, argument.sourceTexts, signal,
        argument.structureEvidence);
    else fail('VALIDATION_FAILED');
    if (signal?.aborted) fail('CANCELLED');
    const reply = { protocolVersion: 1, requestId, method: command.method, ok: true, value };
    inspectJson(reply, { maxBytes: responseLimit, maxDepth: 64, maxNodes: 200000,
      maxArrayLength: 10000, maxProperties: 1024 });
    return JSON.stringify(reply);
  } catch (error) {
    const code = ['CANCELLED', 'RESOURCE_LIMIT', 'STALE_SELECTION', 'UNSUPPORTED_SPIN', 'PACKAGE_SHAPE',
      'PACKAGE_ORDER', 'PACKAGE_JSON', 'PACKAGE_DIGEST', 'SOURCE_NOT_REBOUND'].includes(error?.code)
      ? error.code : 'VALIDATION_FAILED';
    return JSON.stringify({ protocolVersion: 1, requestId, method: 'catalogue.materials-project-band-package', ok: false,
      error: { code, message: 'Band pair custody unavailable.', diagnostics: [] } });
  }
}
