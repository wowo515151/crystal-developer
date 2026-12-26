import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { retainedElectronicMethod, queryRetainedElectronicCandidates, searchRetainedElectronicRows,
  type RetainedElectronicBrowseRow } from '../../../packages/data/src/retained-electronic-candidates.ts';
import { inspectRetainedStructure, openRetainedCatalogue } from './retained-structure-host.ts';

const fail = (code: string): never => { throw Object.assign(Error('Retained electronic chooser unavailable'), { code }); };
export function validateRetainedElectronicChooserCatalogue(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      !('pack' in value) || !value.pack || typeof value.pack !== 'object' || Array.isArray(value.pack) ||
      !('structures' in value) || !Array.isArray(value.structures)) fail('DATA_CORRUPT');
  return value as { pack: object; structures: readonly { structureId: string; formula: string; sites: number }[] };
}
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

/** Read-only discovery for record-first or method-first callers. It never opens an electronic archive. */
export async function inspectRetainedElectronicChooser(request: unknown, signal?: AbortSignal) {
  if (signal?.aborted) fail('CANCELLED');
  inspectJson(request, { maxBytes: 4096, maxDepth: 6, maxNodes: 80 });
  if (!request || typeof request !== 'object' || Array.isArray(request)) fail('VALIDATION_FAILED');
  const input = JSON.parse(JSON.stringify(request)) as Record<string, unknown>;
  const keys = Object.keys(input).sort().join(',');
  if (keys !== 'mode,output,scope,structureId' || !['record-first', 'method-first'].includes(String(input.mode)) ||
      !outputs.some(item => item.id === input.output) ||
      (input.structureId !== null && typeof input.structureId !== 'string') ||
      !input.scope || typeof input.scope !== 'object' || Array.isArray(input.scope)) fail('VALIDATION_FAILED');
  const scope = input.scope as Record<string, unknown>;
  if (Object.keys(scope).sort().join(',') !== 'availability,formula,text' || typeof scope.availability !== 'string' ||
      !['all', 'listed', 'absent'].includes(scope.availability) || typeof scope.formula !== 'string' || scope.formula.length > 64 ||
      typeof scope.text !== 'string' || scope.text.length > 64) fail('VALIDATION_FAILED');
  if (input.structureId !== null && !/^[A-Za-z0-9][A-Za-z0-9:_.-]{0,159}$/.test(input.structureId)) fail('VALIDATION_FAILED');

  const listing = validateRetainedElectronicChooserCatalogue(await inspectRetainedStructure({ operation: 'list' }, signal));
  if (signal?.aborted) fail('CANCELLED');
  const rows: RetainedElectronicBrowseRow[] = listing.structures.map(item => ({ structureId: item.structureId,
    id: item.structureId.split(':').at(-2)!, formula: item.formula, sites: item.sites }));
  const all = queryRetainedElectronicCandidates(rows, { operation: 'browse' });
  const elementIndex = new Map<string, ReadonlySet<string>>();
  if (scope.text.toUpperCase().startsWith('ELEMENTS:') || scope.text.toUpperCase().startsWith('ONLY:')) {
    const catalogue = await openRetainedCatalogue(signal);
    if (signal?.aborted) fail('CANCELLED');
    for (const row of rows) elementIndex.set(row.structureId, new Set(catalogue.get('structures', row.structureId).sites
      .flatMap(site => site.species.map(atom => atom.element.toUpperCase()))));
  }
  const selectedRows = scope.text || scope.formula || scope.availability !== 'all'
    ? searchRetainedElectronicRows(rows, { operation: 'search', text: scope.text, formula: scope.formula,
      availability: scope.availability as 'all' | 'listed' | 'absent' }, elementIndex)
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
      bytes: row.candidate.bytes, archive: 'unopened', rights: 'unverified; reference-only; no archive use' }) : null,
    selectionStatus: 'available-now'
  }));
  const selectionMatches = chosen !== null && (input.mode !== 'method-first' || !!chosen &&
    retainedElectronicMethod === 'JARVIS-WTB 3D v1' && !!queryRetainedElectronicCandidates([chosen],
      { operation: 'filter', method: retainedElectronicMethod, candidatesOnly: true }).rows.length);
  const identity = chosen ? Object.freeze({ structureId: chosen.structureId, id: chosen.id,
    formula: chosen.formula, sites: chosen.sites }) : null;
  return Object.freeze({ schema: 'retained-electronic-chooser@1', mode: input.mode, output: target,
    method: retainedElectronicMethod, methodIdentity: Object.freeze({ id: retainedElectronicMethod,
      status: 'filename-index-method-only', archiveOpened: false }),
    selection: Object.freeze({ requestedStructureId: input.structureId, status: input.structureId === null ? 'not-selected'
      : chosen ? (selectionMatches ? 'exact-match' : 'method-not-listed-for-exact-record') : 'exact-record-not-in-current-scope', record: identity }),
    choices: Object.freeze(choices),
    controls: Object.freeze({ recordFirst: true, methodFirst: methodOffered, exactStructureLookup: true,
      callerSuppliedInputRequired: target.availability === 'needs-supplied-metadata',
      callerProof: target.availability === 'needs-supplied-metadata' ? 'not-provided-by-discovery; separate source-bound validation required' : 'not-applicable',
      archiveAcquisition: false,
      orbitalEvidenceVerified: false, modelAdmissionCount: 0 }),
    coverage: Object.freeze({ requested: rows.length, scoped: selectedRows.length, methodMatches: choices.filter(row => row.candidate).length,
      retainedMethodMatchesTotal: all.coverage.filenameMatches, archiveOpened: 0, orbitalEvidenceVerified: 0,
      modelAdmissionCount: 0 }),
    scope: 'Read-only retained metadata discovery. Exact structure IDs are required; formula is a display/filter field only. Filename candidates do not verify orbital data, member rights, or model identity. No archive or remote source is opened.' });
}
