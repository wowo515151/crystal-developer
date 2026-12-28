import { sha256Text } from '../../chains/src/sha256.ts';

export const PUBCHEM_USABILITY_CATALOGUE_SHA256 = 'cee489cf3b9bfb14a7a424b52b37ae71ee6037f8f445272ba7a9117739f40fa2';
const groups = new Set(['discovery', 'holdout']);
const tags = new Set(['ring', 'candidate-isomer', 'heteroatom', 'heteroatom-ring', 'charged',
  'open-shell-candidate', 'element-coverage-candidate', 'mixture-query']);
const failureCodes = new Set(['QUERY_HELD_OUT', 'NO_CANDIDATE', 'NO_RETAINED_FOLLOWUP',
  'SOURCE_RIGHTS_UNASSESSED', 'REQUIRED_DIMENSION_UNAVAILABLE', 'RETAINED_SDF_BODY_ABSENT',
  'RETAINED_ISOMERIC_SMILES_ABSENT', 'SOURCE_RECORD_UNAVAILABLE']);
const methods = new Set(['pair-distance-histogram@1', 'openchemlib-mmff94']);
const fail = code => { throw Object.assign(new Error(code), { code }); };
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).sort().join(',') === [...keys].sort().join(',');
const ownData = (object, key) => {
  const descriptor = object && Object.getOwnPropertyDescriptor(object, key);
  if (descriptor && !Object.hasOwn(descriptor, 'value')) fail('VALIDATION_FAILED');
  return descriptor?.value;
};

function validateCatalogue(value) {
  if (!exact(value, ['schema', 'sourcePins', 'methods', 'groups', 'accounting', 'controls']) ||
      value.schema !== 'crystaldeveloper.pubchem-usability-catalogue@1' ||
      !exact(value.sourcePins, ['inventorySHA256', 'discoveryReceiptSHA256', 'retainedReceiptSHA256', 'trustRegistrySHA256']) ||
      Object.values(value.sourcePins).some(pin => typeof pin !== 'string' || !/^[a-f0-9]{64}$/.test(pin)) ||
      !Array.isArray(value.methods) || value.methods.length !== 2 || value.methods.some(method => !methods.has(method)) ||
      !Array.isArray(value.groups) || value.groups.length !== 2 ||
      !exact(value.accounting, ['challengeRows', 'searchedRows', 'candidateRows', 'followedUpRows', 'distinctCandidates',
        'distinctFollowups', 'rightsPermittedPairs', 'inspectedRecordMethodPairs', 'holdoutRows', 'holdoutSearchedRows']) ||
      !exact(value.controls, ['scientificAdmission', 'execution', 'providerAction', 'publicIdentifiers']) ||
      value.controls.scientificAdmission !== false || value.controls.execution !== 'not-run' ||
      value.controls.providerAction !== 'none' || value.controls.publicIdentifiers !== false) fail('DATA_CORRUPT');
  for (const [index, group] of value.groups.entries()) {
    if (!exact(group, ['id', 'rows']) || group.id !== (index === 0 ? 'discovery' : 'holdout') ||
        !Array.isArray(group.rows) || group.rows.length !== 16) fail('DATA_CORRUPT');
    for (const [position, row] of group.rows.entries()) {
      if (!exact(row, ['position', 'challengeTag', 'searched', 'candidate', 'followedUp', 'dimension', 'identityMatched',
        'rightsPermitted', 'methodEligible', 'attempted', 'completed', 'firstFailure', 'methodFailures']) ||
          row.position !== position + 1 || !tags.has(row.challengeTag) ||
          ['searched', 'candidate', 'followedUp', 'identityMatched', 'rightsPermitted', 'methodEligible', 'attempted', 'completed']
            .some(key => typeof row[key] !== 'boolean') ||
          !(row.dimension === null || row.dimension === 2 || row.dimension === 3) || !failureCodes.has(row.firstFailure) ||
          !(row.methodFailures === null || Array.isArray(row.methodFailures))) fail('DATA_CORRUPT');
      if (row.methodFailures !== null && (row.methodFailures.length !== value.methods.length || row.methodFailures.some((pair, i) =>
        !exact(pair, ['methodId', 'firstFailure']) || pair.methodId !== value.methods[i] ||
        !(pair.firstFailure === null || failureCodes.has(pair.firstFailure))))) fail('DATA_CORRUPT');
      if (row.rightsPermitted || row.methodEligible || row.attempted || row.completed ||
          (group.id === 'holdout' && (row.searched || row.candidate || row.followedUp || row.firstFailure !== 'QUERY_HELD_OUT')))
        fail('DATA_CORRUPT');
    }
  }
  if (value.accounting.challengeRows !== 16 || value.accounting.holdoutRows !== 16 ||
      value.accounting.holdoutSearchedRows !== 0 || value.accounting.distinctCandidates !== 15 ||
      value.accounting.distinctFollowups !== 8 || value.accounting.rightsPermittedPairs !== 0 ||
      value.accounting.inspectedRecordMethodPairs !== 16) fail('DATA_CORRUPT');
  return value;
}

async function readPinned(text) {
  if (typeof text !== 'string' || new TextEncoder().encode(text).length > 65536) fail('RESOURCE_LIMIT');
  if (await sha256Text(text) !== PUBCHEM_USABILITY_CATALOGUE_SHA256) fail('DATA_DIGEST');
  let value;
  try { value = JSON.parse(text); } catch { fail('DATA_JSON'); }
  return validateCatalogue(value);
}

function snapshotQuery(query) {
  if (query === undefined) return Object.freeze({ direction: 'record-first' });
  if (!query || typeof query !== 'object' || Array.isArray(query)) fail('VALIDATION_FAILED');
  const keys = Object.keys(query).sort();
  if (keys.some(key => !['group', 'challengeTag', 'methodId', 'direction'].includes(key))) fail('VALIDATION_FAILED');
  const value = Object.create(null);
  for (const key of keys) value[key] = ownData(query, key);
  if (value.group !== undefined && !groups.has(value.group) ||
      value.challengeTag !== undefined && !tags.has(value.challengeTag) ||
      value.methodId !== undefined && !methods.has(value.methodId) ||
      value.direction !== undefined && !['record-first', 'method-first'].includes(value.direction)) fail('VALIDATION_FAILED');
  return Object.freeze({ ...value, direction: value.direction ?? 'record-first' });
}

function safeRow(group, row, direction, methodId) {
  const methodChecks = row.methodFailures === null ? [] : row.methodFailures
    .filter(pair => !methodId || pair.methodId === methodId)
    .map(pair => Object.freeze({ methodId: pair.methodId, firstFailure: pair.firstFailure }));
  return Object.freeze({ group, position: row.position, challengeTag: row.challengeTag, searched: row.searched,
    candidate: row.candidate, followedUp: row.followedUp, dimension: row.dimension,
    identityMatched: row.identityMatched, rightsPermitted: row.rightsPermitted, methodEligible: row.methodEligible,
    attempted: row.attempted, completed: row.completed, firstFailure: row.firstFailure,
    methodChecks: Object.freeze(methodChecks), direction });
}

/** Static, digest-pinned choice service. User input can select only closed facets and positions. */
export function createPubChemUsabilityCatalogue({ readCatalogueText }) {
  if (typeof readCatalogueText !== 'function') fail('VALIDATION_FAILED');
  async function list(query, signal) {
    if (signal?.aborted) fail('CANCELLED');
    const filter = snapshotQuery(query);
    const catalogue = await readPinned(await readCatalogueText(signal));
    if (signal?.aborted) fail('CANCELLED');
    const selected = catalogue.groups.filter(group => !filter.group || group.id === filter.group)
      .flatMap(group => group.rows.map(row => ({ group: group.id, row })))
      .filter(({ row }) => !filter.challengeTag || row.challengeTag === filter.challengeTag);
    const rows = selected.map(({ group, row }) => safeRow(group, row, filter.direction, filter.methodId));
    return Object.freeze({ schema: catalogue.schema, sourcePins: catalogue.sourcePins, direction: filter.direction,
      filters: Object.freeze({ group: filter.group ?? null, challengeTag: filter.challengeTag ?? null,
        methodId: filter.methodId ?? null }), rows: Object.freeze(rows),
      accounting: Object.freeze({ requestedRows: rows.length, searchedRows: rows.filter(row => row.searched).length,
        candidateRows: rows.filter(row => row.candidate).length, followedUpRows: rows.filter(row => row.followedUp).length,
        rightsPermittedRows: rows.filter(row => row.rightsPermitted).length,
        methodEligibleRows: rows.filter(row => row.methodEligible).length, attempted: 0, completed: 0 }),
      authority: 'none', execution: 'not-run' });
  }
  async function inspect(query, signal) {
    if (!query || typeof query !== 'object' || Array.isArray(query) ||
        Object.keys(query).sort().join(',') !== 'group,position') fail('VALIDATION_FAILED');
    const group = ownData(query, 'group'), position = ownData(query, 'position');
    if (!groups.has(group) || !Number.isSafeInteger(position) || position < 1 || position > 16) fail('VALIDATION_FAILED');
    const result = await list({ group, direction: 'record-first' }, signal);
    const row = result.rows.find(candidate => candidate.group === group && candidate.position === position);
    if (!row) fail('COVERAGE_UNAVAILABLE');
    return Object.freeze({ schema: result.schema, sourcePins: result.sourcePins, group, row,
      holdDetails: row.followedUp ? Object.freeze({ code: row.firstFailure, explanation:
        row.firstFailure === 'SOURCE_RIGHTS_UNASSESSED' ? 'Item-specific rights evidence is absent; reuse remains withheld.' :
          'A required source or method condition is unavailable.' }) : Object.freeze({ code: row.firstFailure,
        explanation: row.firstFailure === 'QUERY_HELD_OUT' ? 'This challenge row remains unsearched and unscored.' :
          row.firstFailure === 'NO_CANDIDATE' ? 'The retained search returned no candidate for this row.' :
            'A candidate was observed without a retained item followup.' }),
      authority: 'none', execution: 'not-run' });
  }
  return Object.freeze({ list, inspect });
}
