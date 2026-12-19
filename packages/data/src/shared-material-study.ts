import type { JsonRecord, JsonValue } from '../../contracts/generated/dtos.js';
import type { Structure } from '../../contracts/generated/dtos.js';
import type { CatalogueSnapshot } from './catalogue.ts';
import { canonicalPackJson } from './pack.ts';
import { validatePropertyConditions, type PropertyConditions, type Quantity } from '../../core/src/properties.ts';

export type SharedMaterialStudySelection = {
  readonly phaseId: string;
  readonly structureId: string;
  readonly specimenId?: never;
  readonly requestedConditions?: PropertyConditions | Readonly<Record<string, string | number | boolean | Quantity>>;
} | {
  readonly phaseId: string;
  readonly specimenId: string;
  readonly structureId?: never;
  readonly requestedConditions?: PropertyConditions | Readonly<Record<string, string | number | boolean | Quantity>>;
};

const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
function fail(message: string): never { throw Object.assign(new Error(message), { code: 'VALIDATION_FAILED' }); }
function exactKeys(value: Record<string, unknown>, keys: readonly string[]): void {
  if (Object.keys(value).sort().join(',') !== [...keys].sort().join(',')) fail('Shared material record has unknown or missing fields.');
}
function sourceRows(value: unknown): readonly Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(record) : [];
}
/** Copy a validated catalogue DTO into the mutable JSON wire shape used by authored records. */
function mutableJsonValue(value: unknown): JsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (Array.isArray(value)) return value.map(mutableJsonValue);
  if (record(value)) {
    const copy: JsonRecord = {};
    for (const [key, entry] of Object.entries(value)) {
      if (entry === undefined) fail('Validated source record contains an undefined JSON value.');
      copy[key] = mutableJsonValue(entry);
    }
    return copy;
  }
  fail('Validated source record contains a non-JSON value.');
}

/** Bind a reported specimen to its own reported phase without inventing atomic coordinates. */
function bindReportedSpecimen(snapshot: CatalogueSnapshot, phaseId: string, specimenId: string,
  requestedConditions: unknown): JsonRecord {
  const phase = snapshot.tables.phases.get(phaseId), specimen = snapshot.tables.specimens.get(specimenId);
  const composition = phase && snapshot.tables.compositions.get(phase.compositionId);
  if (!phase || !specimen || !composition || specimen.phaseId !== phase.id || phase.structureIds.length !== 0
    || composition.formulaLabel !== phase.formulaLabel || phase.provenance.origin !== 'experimental'
    || specimen.provenance.origin !== 'experimental' || phase.provenance.review !== 'reviewed_source'
    || specimen.provenance.review !== 'reviewed_source' || phase.provenance.phaseMatch !== 'exact'
    || specimen.provenance.phaseMatch !== 'exact') fail('A source-reported specimen and its exact structure-free phase are required.');
  const boundSources = (value: unknown) => {
    const sources = record(value) ? sourceRows(value.sources) : [];
    if (!sources.length || sources.some(source => !snapshot.manifest.sources.some(pin => pin.id === source.id
      && pin.sha256 === source.snapshotHash && pin.version === source.snapshotVersion && pin.license === source.license))) {
      fail('Reported specimen source or rights identity is not pinned by the catalogue.');
    }
    return sources;
  };
  const compositionSources = boundSources(composition.provenance), phaseSources = boundSources(phase.provenance);
  const specimenSources = boundSources(specimen.provenance);
  if (!phaseSources.some(a => specimenSources.some(b => a.id === b.id && a.snapshotHash === b.snapshotHash))
    || !phaseSources.some(a => compositionSources.some(b => a.id === b.id && a.snapshotHash === b.snapshotHash))) {
    fail('Reported phase, composition and specimen do not share the same pinned source.');
  }
  const requested = requestedConditions as Record<string, unknown>;
  const properties = [...snapshot.tables.properties.values()].filter(property => property.subject.kind === 'specimen'
    && property.subject.id === specimen.id).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0).map(property => {
    const sources = boundSources(property.provenance), recorded = property.conditions as unknown as Record<string, unknown>;
    if (!sources.some(a => specimenSources.some(b => a.id === b.id && a.snapshotHash === b.snapshotHash))) {
      fail('Reported specimen property does not share the pinned specimen source.');
    }
    const matches = Object.entries(requested).every(([key, value]) => record(value)
      ? record(recorded[key]) && canonicalPackJson(recorded[key]) === canonicalPackJson(value) : recorded[key] === value);
    return mutableJsonValue({ sourceRecordId: property.id, subject: property.subject, propertyId: property.propertyId,
      method: property.method, basis: property.basis ?? null, unit: property.unit, recordedConditions: property.conditions,
      contextComparison: matches ? Object.keys(requested).length ? 'requested_fields_match_only' : 'source_context_only'
        : 'unknown_requested_context_mismatch_or_unreported', value: property.value, uncertainty: property.uncertainty,
      provenance: property.provenance, sources, eligibility: { status: 'unknown', reason: 'Source identity does not establish scientific applicability.' } });
  });
  const originals = (sources: readonly Record<string, unknown>[]) => sources.map(source => source.originalRecord);
  return mutableJsonValue({ kind: 'shared-material-study', version: 2,
    pack: { id: snapshot.manifest.id, version: snapshot.manifest.version, manifestSHA256: snapshot.coverage.manifestSHA256, catalogueHash: snapshot.hash },
    material: { compositionId: composition.id, phaseId: phase.id, specimenId: specimen.id, structureId: null, structureSHA256: null,
      formulaLabel: phase.formulaLabel, phaseLabel: phase.label,
      sourceRecordIds: { composition: originals(compositionSources), phase: originals(phaseSources), specimen: originals(specimenSources) },
      provenance: { composition: composition.provenance, phase: phase.provenance, specimen: specimen.provenance },
      atomicStructure: { status: 'unknown', reason: 'No atomic structure is supplied for this reported phase.' },
      measuredSpecimen: { status: 'source_reported', id: specimen.id, conditions: specimen.conditions },
      physicalProductForm: { status: 'source_reported', value: specimen.form } },
    requestedConditions, properties, result: { state: 'identity_bound_only', note: 'Source-reported identity only; no model was run.' },
    associations: Object.fromEntries(['electronic', 'process', 'cost', 'device'].map(key => [key, { status: 'unknown', reason: 'No qualified association is bound.' }]))
  }) as JsonRecord;
}

/** Pure source-binding function. Its caller must supply a snapshot obtained from the branded native CatalogueRegistry. */
export function bindSharedMaterialStudy(snapshot: CatalogueSnapshot, selection: SharedMaterialStudySelection): JsonRecord {
  if (!snapshot || snapshot.manifest.content !== 'real' || snapshot.coverage.content !== 'real'
    || snapshot.manifest.id !== snapshot.coverage.packId || snapshot.manifest.version !== snapshot.coverage.version
    || !/^[a-f0-9]{64}$/.test(snapshot.coverage.manifestSHA256)) {
    fail('A verified real catalogue snapshot is required.');
  }
  const selectedId = selection && (selection.specimenId ?? selection.structureId);
  if (!selection || Object.keys(selection).some(key => !['phaseId', 'structureId', 'specimenId', 'requestedConditions'].includes(key))
    || selection.specimenId !== undefined && selection.structureId !== undefined
    || typeof selection.phaseId !== 'string' || typeof selectedId !== 'string'
    || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(selection.phaseId)
    || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(selectedId)) fail('A registered phase and structure or specimen identity are required.');
  const requestedConditions = selection.requestedConditions ?? {};
  if (!record(requestedConditions) || Object.keys(requestedConditions).length > 16
    || Object.entries(requestedConditions).some(([key, value]) => !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key)
      || !(record(value) || ['string', 'number', 'boolean'].includes(typeof value)) || typeof value === 'number' && !Number.isFinite(value))) {
    fail('Requested conditions must be a small finite JSON record.');
  }
  // Legacy v1 scalar declarations remain unchanged. A quantity requires the
  // complete typed condition contract, including its unit and dimension.
  if (Object.values(requestedConditions).some(record)) validatePropertyConditions(requestedConditions);
  if (selection.specimenId !== undefined) return bindReportedSpecimen(snapshot, selection.phaseId, selection.specimenId, requestedConditions);
  const phase = snapshot.tables.phases.get(selection.phaseId);
  const structure = snapshot.tables.structures.get(selection.structureId);
  if (!phase || !structure) fail('The selected phase or structure is absent from this registered catalogue.');
  const composition = snapshot.tables.compositions.get(phase.compositionId);
  if (!composition || phase.kind !== 'phase' || structure.kind !== 'structure' || structure.phaseId !== phase.id
    || !phase.structureIds.includes(structure.id) || composition.id !== phase.compositionId
    || composition.formulaLabel !== phase.formulaLabel) fail('The selected composition, phase, and structure do not form one exact source-linked identity.');

  const sourceIds = new Set(snapshot.manifest.sources.map(source => source.id));
  const boundSources = (value: unknown, recordId: string): readonly Record<string, unknown>[] => {
    const provenance = record(value) ? value : {};
    const sources = sourceRows(provenance.sources);
    if (!sources.length || sources.some(source => typeof source.id !== 'string' || !sourceIds.has(source.id))) {
      fail(`Record ${recordId} has unresolved source/rights provenance.`);
    }
    return sources;
  };
  const compositionSources = boundSources(composition.provenance, composition.id);
  const phaseSources = boundSources(phase.provenance, phase.id);
  const structureSources = boundSources(structure.provenance, structure.id);
  if (composition.provenance.phaseMatch !== phase.provenance.phaseMatch || phase.provenance.phaseMatch === undefined
    || structure.provenance.phaseMatch !== phase.provenance.phaseMatch) fail('Phase-mapping state differs across the selected source records.');

  const sourceProperties = [...snapshot.tables.properties.values()]
    .filter(property => property.subject.kind === 'structure' && property.subject.id === structure.id)
    .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const propertyBindings: JsonValue[] = sourceProperties.map(property => {
    const sources = boundSources(property.provenance, property.id);
    const recordedConditions = property.conditions as unknown as Record<string, unknown>;
    const contextCompatible = Object.entries(requestedConditions).every(([key, value]) => {
      const source = recordedConditions?.[key];
      return record(value) ? record(source) && canonicalPackJson(source) === canonicalPackJson(value) : source === value;
    });
    return mutableJsonValue({
      sourceRecordId: property.id,
      subject: property.subject,
      propertyId: property.propertyId,
      method: property.method,
      basis: property.basis ?? null,
      unit: property.unit,
      recordedConditions: property.conditions ?? {},
      contextComparison: contextCompatible ? Object.keys(requestedConditions).length ? 'requested_fields_match_only' : 'source_context_only'
        : 'unknown_requested_context_mismatch_or_unreported',
      value: property.value,
      eligibility: { status: 'unknown', reason: 'Exact source data are retained without property-applicability or physical-phase transfer.' },
      uncertainty: property.uncertainty,
      provenance: property.provenance,
      sources,
    });
  });
  const recordCore: JsonRecord = {
    kind: 'shared-material-study', version: 1,
    pack: { id: snapshot.manifest.id, version: snapshot.manifest.version, manifestSHA256: snapshot.coverage.manifestSHA256, catalogueHash: snapshot.hash },
    material: {
      compositionId: composition.id, phaseId: phase.id, structureId: structure.id, formulaLabel: phase.formulaLabel,
      phaseLabel: phase.label, siteCount: structure.sites.length, periodic: structure.periodic, lattice: structure.lattice,
      structureSHA256: 'pending-host-hash',
      sourceRecordIds: {
        composition: compositionSources.flatMap(source => typeof source.originalRecord === 'string' ? [source.originalRecord] : []),
        phase: phaseSources.flatMap(source => typeof source.originalRecord === 'string' ? [source.originalRecord] : []),
        structure: structureSources.flatMap(source => typeof source.originalRecord === 'string' ? [source.originalRecord] : []),
      },
      provenance: { composition: composition.provenance, phase: phase.provenance, structure: structure.provenance },
      externalPhaseMapping: structure.symmetry?.externalPhaseMapping ?? 'unknown',
      measuredSpecimen: { status: 'unknown', reason: 'A computed structure record is not a measured specimen.' },
      physicalProductForm: { status: 'unknown', reason: 'No source-backed physical product-form binding is present.' },
    },
    requestedConditions: mutableJsonValue(requestedConditions),
    properties: propertyBindings,
    result: { state: 'identity_bound_only', note: 'No transport, process, cost, or device model was run.' },
    associations: {
      electronic: { status: 'unknown', reason: 'No admitted periodic carrier-transport observable/reference is bound.' },
      process: { status: 'unknown', reason: 'No compatible source-backed executable process route is bound.' },
      cost: { status: 'unknown', reason: 'No compatible dated cost scenario and accepted-output basis is bound.' },
      device: { status: 'unknown', reason: 'No validated PV-cell/module or thermoelectric-device model is bound.' },
    },
  };
  return recordCore;
}

export async function sealSharedMaterialStudy(recordCore: JsonRecord, structureSHA256: string | null,
  hashText: (text: string) => Promise<string>): Promise<JsonRecord> {
  if (recordCore.version === 2 ? structureSHA256 !== null : typeof structureSHA256 !== 'string' || !/^[a-f0-9]{64}$/.test(structureSHA256)) fail('Native structure hash required for a structure-bound study.');
  const copy = JSON.parse(JSON.stringify(recordCore)) as JsonRecord;
  const material = copy.material as Record<string, unknown>;
  material.structureSHA256 = structureSHA256;
  const bindingSHA256 = await hashText(canonicalPackJson(copy));
  if (!/^[a-f0-9]{64}$/.test(bindingSHA256)) fail('Native study binding hash failed.');
  return { ...copy, bindingSHA256 };
}

export async function verifySharedMaterialStudyRecord(value: unknown, hashText: (text: string) => Promise<string>): Promise<boolean> {
  if (!record(value)) return false;
  try {
    exactKeys(value, ['kind', 'version', 'pack', 'material', 'requestedConditions', 'properties', 'result', 'associations', 'bindingSHA256']);
    if (value.kind !== 'shared-material-study' || value.version !== 1 && value.version !== 2 || typeof value.bindingSHA256 !== 'string'
      || !/^[a-f0-9]{64}$/.test(value.bindingSHA256) || !record(value.material) || !Array.isArray(value.properties)) return false;
    const { bindingSHA256, ...body } = value;
    return await hashText(canonicalPackJson(body)) === bindingSHA256;
  } catch { return false; }
}

/**
 * Resolve a saved study to only the exact structure row it already binds.
 * Callers must obtain the snapshot from the active branded native catalogue;
 * this helper does not admit a physical specimen, product form, or property join.
 */
export async function resolveSharedMaterialStudyStructure(snapshot: CatalogueSnapshot, value: unknown,
  hashText: (text: string) => Promise<string>): Promise<Structure> {
  if (record(value) && value.version === 2) {
    await revalidateSharedMaterialStudy(snapshot, value, hashText);
    throw Object.assign(new Error('Atomic structure is unavailable for this source-reported specimen study.'), { code: 'UNAVAILABLE' });
  }
  if (!snapshot || snapshot.manifest.content !== 'real' || snapshot.coverage.content !== 'real'
    || snapshot.manifest.id !== snapshot.coverage.packId || snapshot.manifest.version !== snapshot.coverage.version
    || !/^[a-f0-9]{64}$/.test(snapshot.coverage.manifestSHA256)) fail('A verified real catalogue snapshot is required.');
  if (!await verifySharedMaterialStudyRecord(value, hashText) || !record(value) || !record(value.pack) || !record(value.material)
    || typeof value.material.phaseId !== 'string' || typeof value.material.structureId !== 'string'
    || value.pack.id !== snapshot.manifest.id || value.pack.version !== snapshot.manifest.version
    || value.pack.manifestSHA256 !== snapshot.coverage.manifestSHA256 || value.pack.catalogueHash !== snapshot.hash) {
    fail('Saved study binding does not match the current registered catalogue.');
  }
  const structure = snapshot.tables.structures.get(value.material.structureId);
  if (!structure || structure.kind !== 'structure' || structure.phaseId !== value.material.phaseId) {
    fail('The saved phase/structure relation is absent from the current registered catalogue.');
  }
  const core = bindSharedMaterialStudy(snapshot, {
    phaseId: value.material.phaseId,
    structureId: value.material.structureId,
    requestedConditions: value.requestedConditions as SharedMaterialStudySelection['requestedConditions'],
  });
  const structureSHA256 = await hashText(canonicalPackJson(structure));
  const expected = await sealSharedMaterialStudy(core, structureSHA256, hashText);
  if (canonicalPackJson(expected) !== canonicalPackJson(value)) fail('Saved study differs from its exact current source structure and provenance rows.');
  return JSON.parse(canonicalPackJson(structure)) as Structure;
}

/** Revalidate either supported saved identity against the pinned source without writing. */
export async function revalidateSharedMaterialStudy(snapshot: CatalogueSnapshot, value: unknown,
  hashText: (text: string) => Promise<string>): Promise<void> {
  if (!record(value) || value.version !== 2) { await resolveSharedMaterialStudyStructure(snapshot, value, hashText); return; }
  if (!snapshot?.manifest || !snapshot.coverage || !snapshot.tables || !Array.isArray(snapshot.manifest.sources)
    || typeof snapshot.tables.phases?.get !== 'function' || typeof snapshot.tables.specimens?.get !== 'function'
    || typeof snapshot.tables.compositions?.get !== 'function' || typeof snapshot.tables.properties?.values !== 'function'
    || !await verifySharedMaterialStudyRecord(value, hashText) || !record(value.material) || !record(value.pack)
    || typeof value.material.phaseId !== 'string' || typeof value.material.specimenId !== 'string'
    || snapshot.manifest.content !== 'real' || snapshot.coverage.content !== 'real'
    || snapshot.manifest.id !== snapshot.coverage.packId || snapshot.manifest.version !== snapshot.coverage.version) {
    fail('Saved reported specimen binding does not match the current catalogue.');
  }
  const core = bindSharedMaterialStudy(snapshot, { phaseId: value.material.phaseId, specimenId: value.material.specimenId,
    requestedConditions: value.requestedConditions as SharedMaterialStudySelection['requestedConditions'] });
  const expected = await sealSharedMaterialStudy(core, null, hashText);
  if (canonicalPackJson(expected) !== canonicalPackJson(value)) fail('Saved reported specimen differs from its exact current source rows.');
}

export async function findReusableSharedMaterialStudy(existing: readonly JsonRecord[], candidate: JsonRecord,
  hashText: (text: string) => Promise<string>): Promise<JsonRecord | undefined> {
  const byHash = new Map<string, JsonRecord>();
  for (const value of existing.filter(item => item.kind === 'shared-material-study')) {
    if (!await verifySharedMaterialStudyRecord(value, hashText)) throw Object.assign(new Error('An existing shared-material study failed integrity validation.'), { code: 'DATA_CORRUPT' });
    const key = String(value.bindingSHA256), prior = byHash.get(key);
    if (prior) throw Object.assign(new Error('Duplicate saved study binding hashes were found.'), { code: 'DATA_CORRUPT' });
    byHash.set(key, value);
  }
  const same = byHash.get(String(candidate.bindingSHA256));
  if (same && canonicalPackJson(same) !== canonicalPackJson(candidate)) throw Object.assign(new Error('A study binding hash collision was detected.'), { code: 'DATA_CORRUPT' });
  return same;
}
