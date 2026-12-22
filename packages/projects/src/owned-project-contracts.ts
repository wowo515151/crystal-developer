import type { Element, Provenance } from '../../contracts/generated/dtos.js';
import type { ReactionContracts } from '../../core/src/reaction.ts';
import { inspectJson } from '../../contracts/src/json.ts';
import { ProjectStore, type ProjectBackend, type ProjectContracts, type ProjectServices } from './store.ts';

/** Reviewed v1 schema text, UTF-8 with LF line endings. This profile covers only these contracts and their references. */
export const ownedProjectSchemaPins = Object.freeze({
  Phase: 'a498f23fc4215802d770e3c93b00ac64397103964d64954202e6b111d8577d0f',
  Structure: '5a0ca5b56cffc25561823ecd08c3e04d98a5f6174459bc44c7da67b4f4e036a6',
  Specimen: '7926d5d01e40a48249b64cdd57b19f56fd88ebad0a903362e2966562f2a16e8b',
  Site: '334ab917248f8d23d091594547bc0542457bc9a14436b4de3aac8767214b5e6e',
  Lattice: '5ebfe51370763d8e87d8461c56639a8a20afd95b833a7463521e2810b177c1ce',
  Vec3: 'f5acac91fd841be1e2dd42f2ed70671932435faf7f6f4761526cabb0877767d1',
  Composition: '885af085678fe2cf325679ccb4ed7dc5a36ff61db7791ee4857fed5389f5f83f',
  Element: 'e005776a04c5ff2114dc27bff74d624102b0243e1e2f24031a0fec1a46f0366a',
  PositiveRational: 'a19943846b4e961b349a82459f82f213f5490c21c0e4b748436951664fe2fbaf',
  SourceSnapshot: 'e054a2791c954b59836cd99a616f8e1976e7b33c32e6bb73b7d030d3b46920a2',
  InputSnapshot: '7e2090c296fca941e99a3fb8a250bb76c25f0fa89a5aa005bb394ef8a380de88',
  RunBudget: 'cd4ebe377da32386bd949b2334cce3d7647f0808b1a9629eac5f1574900bc90e',
  Identifier: '51842406719e78fa2ed563d8553f209aa89373ceb273c7cd35d2984cbd98b81d',
  Hash: '0b70fb377a1f50eac919bef682a0f6f362d0c16ef739d93a8eb2e53b12f003ba',
  JsonRecord: '0d1c3834de7cc28f2c762708d629a98478088a9636e3b26d7f30d972ae7b102c',
  JsonValue: '8ab0525e71d1b40605e1210e7e41c04ddbc439360f5828b52b1978fb02240549',
  Diagnostic: 'f688e233bda2203bd49e78ede2a7b5232d52aaf91528bf2a356049b5bf21bc5d',
  ArtifactSummary: 'c22cc26213e26b1258b6ff826b4703bb0b338ed9184c2843713ba01a7863c71b',
  Provenance: 'bec6bf80d8ebad410fe8431d11808d4e472243aa45c26b0b47bad3744f6a0c2c',
  SourceRef: 'e33c987c11902441e9fc29e87b299694e6aee46517abc8237318245e6735ec03'
});
const identifier = /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/;
const hash = /^[0-9a-f]{64}$/;
const forbidden = new Set(['__proto__', 'prototype', 'constructor']);
const budget = Object.freeze({
  sourceBytes: [1, 262144], inputBytes: [1, 2097152], rpcBytes: [1, 1048576],
  guestHeapBytes: [1048576, 268435456], guestStackBytes: [65536, 4194304],
  pendingCalls: [1, 128], logEvents: [1, 10000], logBytes: [1, 4194304],
  wallTimeMs: [1, 300000], compileTimeMs: [1, 60000], artifactBytes: [1, 268435456], nativeWorkers: [1, 4]
});
const integer = (v: unknown, min: number, max: number): boolean =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;
const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const fields = (v: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(v).length === keys.length && keys.every(key => Object.hasOwn(v, key));
/** JSON Schema string lengths count Unicode code points, including astral characters once. */
function lengthAtMost(value: string, max: number): boolean {
  if (value.length <= max) return true;
  if (value.length > max * 2) return false;
  let count = 0;
  for (const _ of value) if (++count > max) return false;
  return true;
}
const string = (v: unknown, max: number, min = 0): v is string =>
  typeof v === 'string' && v.length >= min && lengthAtMost(v, max);
const id = (v: unknown): boolean => typeof v === 'string' && identifier.test(v);
const digest = (v: unknown): boolean => typeof v === 'string' && hash.test(v);

// Match the existing ProjectStore wire budget. This is independent of schema
// character limits and of the controller's UTF-8 source quota.
function wire(value: unknown): boolean {
  try {
    inspectJson(value, { maxBytes: 8 * 1024 * 1024, maxDepth: 64, maxNodes: 200000, maxArrayLength: 10000, maxProperties: 1024 });
    return true;
  } catch { return false; }
}
function jsonRecord(value: unknown): boolean {
  if (!record(value)) return false;
  // inspectJson has already checked finite plain JSON, forbidden keys, cycles,
  // array and property counts. Check the schema's remaining string/key lengths.
  const pending: unknown[] = [value];
  while (pending.length) {
    const item = pending.pop();
    if (typeof item === 'string') { if (!lengthAtMost(item, 2097152)) return false; }
    else if (Array.isArray(item)) { for (const child of item) pending.push(child); }
    else if (record(item)) {
      for (const [key, child] of Object.entries(item)) {
        if (forbidden.has(key) || !lengthAtMost(key, 256)) return false;
        pending.push(child);
      }
    }
  }
  return true;
}

export function validateOwnedSourceSnapshot(value: unknown): boolean {
  return wire(value) && record(value) && fields(value, ['documentId', 'revision', 'source', 'hash'])
    && id(value.documentId) && integer(value.revision, 0, Number.MAX_SAFE_INTEGER)
    && string(value.source, 262144) && digest(value.hash);
}
export function validateOwnedInputSnapshot(value: unknown): boolean {
  return wire(value) && record(value) && fields(value, ['revision', 'schemaId', 'schemaVersion', 'schemaHash', 'inputs', 'hash'])
    && integer(value.revision, 0, Number.MAX_SAFE_INTEGER) && id(value.schemaId)
    && string(value.schemaVersion, 128, 1) && digest(value.schemaHash) && jsonRecord(value.inputs) && digest(value.hash);
}
export function validateOwnedRunBudget(value: unknown): boolean {
  return wire(value) && record(value) && fields(value, Object.keys(budget))
    && Object.entries(budget).every(([key, [min, max]]) => integer(value[key], min, max));
}

const choices = (v: unknown, allowed: readonly string[]) => typeof v === 'string' && allowed.includes(v);
const list = (v: unknown, max: number, item: (value: unknown) => boolean): boolean =>
  Array.isArray(v) && v.length <= max && v.every(item);
function shape(v: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []): boolean {
  return required.every(k => Object.hasOwn(v, k)) && Object.keys(v).every(k => required.includes(k) || optional.includes(k));
}
function sourceRef(v: unknown): boolean {
  return record(v) && shape(v, ['id','originalRecord','snapshotVersion','snapshotHash','license','retrievedAt'], ['url','doi'])
    && id(v.id) && string(v.originalRecord,512,1) && string(v.snapshotVersion,128,1) && digest(v.snapshotHash)
    && string(v.license,256,1) && string(v.retrievedAt,64,1)
    && (!Object.hasOwn(v,'url') || v.url === null || (string(v.url,2048,1) && /^https?:\/\//.test(v.url)))
    && (!Object.hasOwn(v,'doi') || v.doi === null || string(v.doi,256,1));
}
function provenance(v: unknown): boolean {
  return record(v) && shape(v, ['origin','extraction','review','phaseMatch','sources','methodId','methodVersion','inputIds','limitations'])
    && choices(v.origin,['experimental','first_principles','fitted_model','heuristic','user_input','synthetic_fixture'])
    && choices(v.extraction,['direct_record','text_mined','manually_transcribed','derived'])
    && choices(v.review,['unreviewed','validated_schema','reviewed_source','independently_tested'])
    && choices(v.phaseMatch,['exact','composition_only','unresolved','incompatible'])
    && list(v.sources,256,sourceRef) && id(v.methodId) && string(v.methodVersion,128,1)
    && list(v.inputIds,10000,id) && list(v.limitations,128,item => string(item,2048,1));
}
/** Bounded v1 JSON contracts. Schema validity does not establish source truth or review. */
export function validateOwnedSourceRef(value: unknown): boolean {
  return wire(value) && sourceRef(value);
}
export function validateOwnedProvenance(value: unknown): value is Provenance {
  return wire(value) && provenance(value);
}
/** Exact v1 Element enum in schema order. Scientific coverage is a separate decision. */
export const ownedElementOrder: readonly Element[] = Object.freeze([
  'H', 'He', 'Li', 'Be', 'B', 'C', 'N', 'O', 'F', 'Ne', 'Na', 'Mg',
  'Al', 'Si', 'P', 'S', 'Cl', 'Ar', 'K', 'Ca', 'Sc', 'Ti', 'V', 'Cr',
  'Mn', 'Fe', 'Co', 'Ni', 'Cu', 'Zn', 'Ga', 'Ge', 'As', 'Se', 'Br', 'Kr',
  'Rb', 'Sr', 'Y', 'Zr', 'Nb', 'Mo', 'Tc', 'Ru', 'Rh', 'Pd', 'Ag', 'Cd',
  'In', 'Sn', 'Sb', 'Te', 'I', 'Xe', 'Cs', 'Ba', 'La', 'Ce', 'Pr', 'Nd',
  'Pm', 'Sm', 'Eu', 'Gd', 'Tb', 'Dy', 'Ho', 'Er', 'Tm', 'Yb', 'Lu', 'Hf',
  'Ta', 'W', 'Re', 'Os', 'Ir', 'Pt', 'Au', 'Hg', 'Tl', 'Pb', 'Bi', 'Po',
  'At', 'Rn', 'Fr', 'Ra', 'Ac', 'Th', 'Pa', 'U', 'Np', 'Pu', 'Am', 'Cm',
  'Bk', 'Cf', 'Es', 'Fm', 'Md', 'No', 'Lr', 'Rf', 'Db', 'Sg', 'Bh', 'Hs',
  'Mt', 'Ds', 'Rg', 'Cn', 'Nh', 'Fl', 'Mc', 'Lv', 'Ts', 'Og',
] as const);
const ownedElements = new Set<string>(ownedElementOrder);
const positiveRational = /^[1-9][0-9]{0,39}(?:\/[1-9][0-9]{0,39})?$/;

/** Validate only the pinned Composition schema. Core normalization checks duplicate elements and reduces rational amounts. */
export function validateOwnedComposition(value: unknown): boolean {
  return wire(value) && record(value) && fields(value, ['id','kind','formulaLabel','basis','basisStatus','elements','provenance'])
    && id(value.id) && value.kind === 'composition' && string(value.formulaLabel,256,1) && string(value.basis,256,1)
    && choices(value.basisStatus,['exact','approximate','unknown'])
    && Array.isArray(value.elements) && value.elements.length >= 1 && value.elements.length <= 118
    && value.elements.every(entry => record(entry) && fields(entry,['element','amount'])
      && typeof entry.element === 'string' && ownedElements.has(entry.element)
      && typeof entry.amount === 'string' && positiveRational.test(entry.amount))
    && provenance(value.provenance);
}

/** Schema validation and element ordering for the existing native reaction and economics engines. */
export const ownedReactionContracts: ReactionContracts = Object.freeze({
  elements: ownedElementOrder, validateComposition: validateOwnedComposition, validateProvenance: validateOwnedProvenance,
});
/** Pinned v1 structural contracts within the owned JSON and structure wire budgets. */
const vector3 = (value: unknown): boolean => Array.isArray(value) && value.length === 3
  && value.every(n => typeof n === 'number' && Number.isFinite(n));
const identifierList = (value: unknown, max: number): boolean => list(value, max, id);
function ownedLattice(value: unknown): boolean {
  return record(value) && fields(value, ['vectors','unit','convention']) && value.unit === 'angstrom' && value.convention === 'row_vectors'
    && Array.isArray(value.vectors) && value.vectors.length === 3 && value.vectors.every(vector3);
}
function ownedSite(value: unknown): boolean {
  return record(value) && fields(value, ['id','fractional','species']) && id(value.id) && vector3(value.fractional)
    && Array.isArray(value.species) && value.species.length >= 1 && value.species.length <= 8
    && value.species.every(item => record(item) && fields(item, ['element','occupancy'])
      && typeof item.element === 'string' && ownedElements.has(item.element)
      && typeof item.occupancy === 'number' && Number.isFinite(item.occupancy) && item.occupancy >= 0 && item.occupancy <= 1);
}
export function validateOwnedPhase(value: unknown): boolean {
  return wire(value) && record(value) && fields(value, ['id','kind','compositionId','formulaLabel','structureIds','label','provenance'])
    && id(value.id) && value.kind === 'phase' && id(value.compositionId) && string(value.formulaLabel,256,1)
    && identifierList(value.structureIds,256) && string(value.label,256,1) && provenance(value.provenance);
}
export function validateOwnedStructure(value: unknown): boolean {
  return wire(value) && record(value) && fields(value, ['id','kind','phaseId','lattice','sites','periodic','symmetry','provenance'])
    && id(value.id) && value.kind === 'structure' && id(value.phaseId) && ownedLattice(value.lattice)
    && Array.isArray(value.sites) && value.sites.length >= 1 && value.sites.length <= 100000 && value.sites.every(ownedSite)
    && Array.isArray(value.periodic) && value.periodic.length === 3 && value.periodic.every(item => typeof item === 'boolean')
    && jsonRecord(value.symmetry) && provenance(value.provenance);
}
export function validateOwnedSpecimen(value: unknown): boolean {
  return wire(value) && record(value) && fields(value, ['id','kind','phaseId','form','processingHistoryIds','conditions','provenance'])
    && id(value.id) && value.kind === 'specimen' && id(value.phaseId)
    && choices(value.form,['powder','dense-polycrystalline-pellet','thin-film','single-crystal','ceramic-body','unknown'])
    && identifierList(value.processingHistoryIds,256) && jsonRecord(value.conditions) && provenance(value.provenance);
}
/** Native catalogue contracts; scientific identity and geometry checks remain in the core. */
export const ownedCatalogueContracts = Object.freeze({ ...ownedReactionContracts, validatePhase: validateOwnedPhase,
  validateStructure: validateOwnedStructure, validateSpecimen: validateOwnedSpecimen,
  validateProvenance: validateOwnedProvenance });
export function validateOwnedDiagnostic(v: unknown): boolean {
  return wire(v) && record(v) && shape(v,['code','severity','message','evidenceIds'],['path','sourceRevision','line','column'])
    && typeof v.code === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(v.code)
    && choices(v.severity,['info','warning','error']) && string(v.message,4096,1) && list(v.evidenceIds,64,id)
    && (!Object.hasOwn(v,'path') || string(v.path,512))
    && (!Object.hasOwn(v,'sourceRevision') || integer(v.sourceRevision,0,Number.MAX_SAFE_INTEGER))
    && (!Object.hasOwn(v,'line') || integer(v.line,1,Number.MAX_SAFE_INTEGER))
    && (!Object.hasOwn(v,'column') || integer(v.column,1,Number.MAX_SAFE_INTEGER));
}
export function validateOwnedArtifactSummary(v: unknown): boolean {
  return wire(v) && record(v) && fields(v,['id','runId','kind','name','status','hash','bytes','mediaType','provenance'])
    && id(v.id) && id(v.runId)
    && choices(v.kind,['json','table','csv','structure','cif','route','cost','diagnostic-log','view','run-manifest','project','research-package'])
    && string(v.name,256,1) && choices(v.status,['complete','partial','invalid']) && digest(v.hash)
    && integer(v.bytes,0,Number.MAX_SAFE_INTEGER) && string(v.mediaType,128,1) && provenance(v.provenance);
}
/** Other ProjectStore contracts are intentionally absent and therefore fail closed. */
export function createOwnedProjectContracts(): ProjectContracts {
  return Object.freeze({ validateSourceSnapshot: validateOwnedSourceSnapshot, validateInputSnapshot: validateOwnedInputSnapshot,
    validateRunBudget: validateOwnedRunBudget, validateDiagnostic: validateOwnedDiagnostic, validateArtifactSummary: validateOwnedArtifactSummary });
}
/** A narrow store factory. Projects requiring other contracts remain unsupported. */
export function createOwnedProjectStore(backend: ProjectBackend, services: Pick<ProjectServices, 'hash' | 'timestamp'>): ProjectStore {
  // The session also checks run identifiers before capturing a project revision.
  return new ProjectStore(backend, { ...services, contracts: Object.freeze({ ...createOwnedProjectContracts(), validateIdentifier: id }) });
}
