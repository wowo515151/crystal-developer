import { inspectJson } from '../../contracts/src/json.ts';
import { retainedElectronicMethod, queryRetainedElectronicCandidates, searchRetainedElectronicRows,
  type RetainedElectronicBrowseRow } from './retained-electronic-candidates.ts';

const fail = (code: string): never => { throw Object.assign(Error('Retained electronic chooser unavailable'), { code }); };
const outputs = Object.freeze([
  Object.freeze({ id: 'catalogue', label: 'Retained crystal records', routeId: 'retained-electronic.catalogue', unit: 'structure rows', availability: 'available-now', target: 'structure' }),
  Object.freeze({ id: 'orbital', label: 'Band and orbital projection', routeId: 'retained-electronic.orbital-input', unit: 'eV; declared projection weight (dimensionless)', availability: 'needs-supplied-metadata', target: 'projection-input' }),
  Object.freeze({ id: 'orbital-coverage', label: 'Periodic orbital coverage report', routeId: 'catalogue.periodic-orbital-coverage', unit: 'eV; projection weight (dimensionless); normalized reciprocal weight', availability: 'needs-supplied-metadata', target: 'periodic-coverage-input' }),
  Object.freeze({ id: 'transport-review', label: 'Successive bulk transport declarations', routeId: 'catalogue.periodic-transport-review', unit: 'caller-declared tensor units; temperature (K)', availability: 'needs-supplied-metadata', target: 'periodic-coverage-input' }),
  Object.freeze({ id: 'subspace-review', label: 'Complete degenerate-subspace comparison', routeId: 'catalogue.periodic-subspace-review', unit: 'eV; projected fraction (dimensionless)', availability: 'needs-supplied-metadata', target: 'periodic-coverage-input' }),
  Object.freeze({ id: 'density', label: 'Single-state density', routeId: 'retained-electronic.density-input', unit: 'Å⁻³', availability: 'needs-supplied-metadata', target: 'density-input' }),
  Object.freeze({ id: 'spectrum', label: 'Site and orbital spectral interval', routeId: 'retained-electronic.spectral-interval', unit: 'eV interval; state counts', availability: 'needs-supplied-metadata', target: 'spectral-product' }),
  Object.freeze({ id: 'motion', label: 'Supplied electron-motion arithmetic', routeId: 'retained-electronic.motion-input', unit: 'caller-declared energy and velocity units', availability: 'needs-supplied-metadata', target: 'motion-input' }),
  Object.freeze({ id: 'transport', label: 'Bulk transport', routeId: 'retained-electronic.transport', unit: 'tensor quantities; no unit established', availability: 'scoped-unsupported', target: 'spectral-product' }),
  Object.freeze({ id: 'dynamics', label: 'Electron dynamics', routeId: 'retained-electronic.dynamics', unit: 'not established', availability: 'scoped-unsupported', target: 'motion-input' })
]);

const firstInputs: Readonly<Record<string, string>> = Object.freeze({
  orbital: 'calculation-bound band energies and per-state orbital projections mapped to this exact structure',
  'orbital-coverage': 'a complete weighted reciprocal mesh with calculation-bound bands and orbital projections',
  'transport-review': 'successive compatible bulk transport declarations with caller-declared tensor units and temperature',
  'subspace-review': 'the complete degenerate-subspace projection set bound to this exact structure and calculation',
  density: 'a state-bound spatial grid or density values for the exact selected state',
  spectrum: 'site- and orbital-resolved energies and state counts for the requested interval',
  motion: 'caller-supplied energy and velocity values with declared units for the selected state'
});

function explainFirstMissing(output: typeof outputs[number], selectionStatus: string, hasCandidate: boolean,
  mode: 'record-first' | 'method-first') {
  if (selectionStatus === 'not-selected')
    return 'Select an exact retained structure ID first. Formula is only a filter; it never substitutes for record identity.';
  if (selectionStatus === 'exact-record-not-in-current-scope')
    return 'Bring the requested exact structure ID into the current filter scope before using this output.';
  if (selectionStatus === 'method-not-listed-for-exact-record') {
    if (output.availability === 'needs-supplied-metadata') {
      const supplied = firstInputs[output.id] ?? 'the output-specific caller-supplied metadata';
      return `This exact structure has no JARVIS-WTB 3D v1 filename match. The record-first supplied-input route still accepts this exact record; its first missing input is ${supplied}. No same-formula substitution is used.`;
    }
    return 'This exact structure has no JARVIS-WTB 3D v1 filename match. Choose an exact listed record or use record-first selection; same-formula substitution is disabled.';
  }
  if (output.id === 'catalogue')
    return 'The retained catalogue route provides verified structure geometry for the exact record. This chooser response itself lists metadata only and establishes no electronic calculation route.';
  if (output.availability === 'scoped-unsupported')
    return 'No supported input route is defined for this output in the current chooser; no transport or dynamics result can be produced here.';
  const supplied = firstInputs[output.id] ?? 'the output-specific caller-supplied metadata';
  if (!hasCandidate && mode === 'record-first')
    return `This exact record has no indexed JARVIS-WTB 3D v1 candidate. The record-first supplied-input route still accepts it; the first missing input is ${supplied}. Source identity and any reuse rights remain separate evidence.`;
  return `${supplied} is the first missing input; no output data was supplied or checked by discovery. The indexed byte count is metadata only; no archive bytes have been verified. Member rights and reuse terms are independently unverified; a filename candidate does not authorize archive access.`;
}

/** Read-only discovery for record-first or method-first callers. It never opens an electronic archive. */
export async function chooseRetainedElectronicOutput(
  request: unknown,
  load: (includeElements: boolean) => Promise<{
    rows: readonly RetainedElectronicBrowseRow[];
    elements: ReadonlyMap<string, ReadonlySet<string>>;
  }>,
  signal?: AbortSignal
) {
  if (signal?.aborted) fail('CANCELLED');
  inspectJson(request, { maxBytes: 4096, maxDepth: 6, maxNodes: 80 });
  if (!request || typeof request !== 'object' || Array.isArray(request)) fail('VALIDATION_FAILED');
  const input = JSON.parse(JSON.stringify(request)) as Record<string, unknown>;
  const keys = Object.keys(input).sort().join(',');
  if (keys !== 'mode,output,scope,structureId' || (input.mode !== 'record-first' && input.mode !== 'method-first') ||
      !outputs.some(item => item.id === input.output) ||
      (input.structureId !== null && typeof input.structureId !== 'string') ||
      !input.scope || typeof input.scope !== 'object' || Array.isArray(input.scope)) fail('VALIDATION_FAILED');
  const scope = input.scope as Record<string, unknown>;
  if (Object.keys(scope).sort().join(',') !== 'availability,formula,text' || typeof scope.availability !== 'string' ||
      !['all', 'listed', 'absent'].includes(scope.availability) || typeof scope.formula !== 'string' || scope.formula.length > 64 ||
      typeof scope.text !== 'string' || scope.text.length > 64) fail('VALIDATION_FAILED');
  if (input.structureId !== null && !/^[A-Za-z0-9][A-Za-z0-9:_.-]{0,159}$/.test(input.structureId)) fail('VALIDATION_FAILED');

  const searchText = scope.text.trim().toUpperCase();
  const { rows, elements } = await load(searchText.startsWith('ELEMENTS:') || searchText.startsWith('ONLY:'));
  if (signal?.aborted) fail('CANCELLED');
  const all = queryRetainedElectronicCandidates(rows, { operation: 'browse' });
  const selectedRows = scope.text || scope.formula || scope.availability !== 'all'
    ? searchRetainedElectronicRows(rows, { operation: 'search', text: scope.text, formula: scope.formula,
      availability: scope.availability as 'all' | 'listed' | 'absent' }, elements)
    : rows;
  const scoped = queryRetainedElectronicCandidates(selectedRows, { operation: 'browse' });
  const exact = input.structureId === null ? null : rows.find(row => row.structureId === input.structureId) ?? null;
  const chosen = exact && selectedRows.some(row => row.structureId === exact.structureId) ? exact : null;
  const target = outputs.find(item => item.id === input.output)!;
  const methodOffered = input.mode !== 'method-first' || retainedElectronicMethod === 'JARVIS-WTB 3D v1';
  const structures = (input.mode === 'method-first'
    ? queryRetainedElectronicCandidates(selectedRows, { operation: 'filter', method: retainedElectronicMethod, candidatesOnly: true }).rows
    : scoped.rows);
  const choices = structures.map(row => Object.freeze({
    structureId: row.structureId, id: row.id, formula: row.formula, sites: row.sites,
    candidate: row.candidate ? Object.freeze({ method: row.candidate.method, fileId: row.candidate.fileId,
      bytes: row.candidate.bytes, archive: 'unopened', rights: 'unverified; reference-only; no archive use',
      article: row.candidate.rights,
      evidence: Object.freeze({
        directory: row.candidate.fileId === 23102750 ? 'redirect-withheld' : 'uninspected',
        calculationId: null, siteMapping: null, orbitalBasis: null, spinConvention: null,
        eligibility: 'reference-only'
      }) }) : null,
    selectionStatus: 'available-now'
  }));
  const selectionMatches = chosen !== null && (input.mode !== 'method-first' || !!chosen &&
    retainedElectronicMethod === 'JARVIS-WTB 3D v1' && !!queryRetainedElectronicCandidates([chosen],
      { operation: 'filter', method: retainedElectronicMethod, candidatesOnly: true }).rows.length);
  const selectionStatus = input.structureId === null ? 'not-selected'
    : chosen ? (selectionMatches ? 'exact-match' : 'method-not-listed-for-exact-record') : 'exact-record-not-in-current-scope';
  const selectedHasCandidate = chosen !== null && !!queryRetainedElectronicCandidates([chosen], { operation: 'browse' }).rows[0]?.candidate;
  const firstMissing = explainFirstMissing(target, selectionStatus, selectedHasCandidate, input.mode);
  const identity = chosen ? Object.freeze({ structureId: chosen.structureId, id: chosen.id,
    formula: chosen.formula, sites: chosen.sites }) : null;
  return Object.freeze({ schema: 'retained-electronic-chooser@1', mode: input.mode, output: target,
    method: retainedElectronicMethod, methodIdentity: Object.freeze({ id: retainedElectronicMethod,
      status: 'filename-index-method-only', archiveOpened: false }),
    selection: Object.freeze({ requestedStructureId: input.structureId, status: selectionStatus, record: identity,
      firstMissing }),
    choices: Object.freeze(choices),
    controls: Object.freeze({ recordFirst: true, methodFirst: methodOffered, exactStructureLookup: true,
      callerSuppliedInputRequired: target.availability === 'needs-supplied-metadata',
      callerProof: target.availability === 'needs-supplied-metadata' ? 'not-provided-by-discovery; separate source-bound validation required' : 'not-applicable',
      archiveAcquisition: false,
      orbitalEvidenceVerified: false, modelAdmissionCount: 0 }),
    coverage: Object.freeze({ requested: rows.length, scoped: selectedRows.length, methodMatches: choices.filter(row => row.candidate).length,
      retainedMethodMatchesTotal: all.coverage.filenameMatches, archiveOpened: 0, orbitalEvidenceVerified: 0,
      modelAdmissionCount: 0 }),
    scope: `Read-only retained metadata discovery. Exact structure IDs are required; formula is a display/filter field only. Filename candidates do not verify orbital data, member rights, or model identity. No archive or remote source is opened. First missing prerequisite: ${firstMissing}` });
}
