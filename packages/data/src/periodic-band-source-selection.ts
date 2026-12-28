import { inspectJson } from '../../contracts/src/json.ts';
import { inspectPublishedBandScreening } from './published-band-screening-anchors.ts';

/** Fixed, offline source-screening inventory. It never opens or fetches source data. */
export const periodicBandTargets = Object.freeze(['JVASP-1002', 'JVASP-48', 'JVASP-5', 'mp-149']);

const sources = Object.freeze([
  Object.freeze({
    id: 'materialscloud-mc2d-v3', label: 'Materials Cloud MC2D v3',
    primaryUrl: 'https://b2find.eudat.eu/dataset/5f9d86f9-efae-52f6-8f0a-d82593fd5e8b',
    license: 'CC-BY-4.0 (archive record)',
    bandVectors: 'documented-for-subset', projections: 'not-documented', exactTargets: 'unverified',
    state: 'reference-only',
    reason: 'The archive describes band structures for a subset, but does not establish a small member, any exact target match, or site/orbital-projected values. No member bytes were acquired.'
  }),
  Object.freeze({
    id: 'published-rutile-bzw-lca-gaps', label: 'Published bulk-rutile LDA/BZW numerical reference',
    primaryUrl: 'https://arxiv.org/abs/1011.1315',
    license: 'reference facts only; no data-member reuse is asserted',
    bandVectors: 'published-gap-and-cell-values', projections: 'qualitative-valence-hybridization-only',
    exactTargets: 'rutile-phase-reference; exact-task-match-unverified', state: 'published-reference-only',
    reason: 'The open paper reports bulk rutile LDA/BZW gaps and optimized cell parameters. Method and exact calculation identity differ or remain unbound; this is not a project score or validation.'
  }),
  Object.freeze({
    id: 'graphite-tu-wien-fig4-direct-interpolation', label: 'TU Wien graphite Figure 4 direct/interpolated reference metadata',
    primaryUrl: 'https://researchdata.tuwien.at/records/v573m-dsx73',
    license: 'CC BY 4.0 data per record; POTCAR restricted and excluded',
    bandVectors: 'direct-PBE-vs-interpolated-PBE-and-GW-files-indexed', projections: 'no state weights in listed Figure 4 band files',
    exactTargets: 'bulk graphite context; task inputs and member bytes unavailable', state: 'indexed-member-transfer-held',
    reason: 'Record metadata describes separate direct PBE, interpolated PBE and GW0 Wannier steps. Plot offsets place the Dirac point at K and are not Fermi levels. No listed member was readable; no transfer was retried.'
  }),
  Object.freeze({
    id: 'graphite-tu-wien-fig5-bilayer-projections', label: 'TU Wien graphite Figure 5 bilayer projection metadata',
    primaryUrl: 'https://researchdata.tuwien.at/records/v573m-dsx73',
    license: 'CC BY 4.0 data per record; POTCAR restricted and excluded',
    bandVectors: 'CSV indexed but member unreadable', projections: 'pz and sp2 weights described, values unavailable',
    exactTargets: 'bilayer graphite; not bound to the retained bulk target', state: 'indexed-member-transfer-held',
    reason: 'Figure 5 is identified as bilayer graphite. The CSV reader was inaccessible; member bytes and hash remain unknown. No retry or alternate route is used.'
  }),
  Object.freeze({
    id: 'published-graphite-gw-table-iii', label: 'Published bulk graphite GW Table III',
    primaryUrl: 'https://arxiv.org/pdf/0808.1467',
    license: 'published numeric reference; no data-member transfer',
    bandVectors: 'four pi-band eigenvalues at K,H,M,Gamma', projections: 'band labels only; no weights',
    exactTargets: 'bulk AB graphite context; exact retained calculation match unverified', state: 'published-reference-only',
    reason: 'Table III reports GW values and a separate TB-GW fit. Preserve its unspecified energy zero; the fitted rows are not an independent prediction.'
  }),
  Object.freeze({
    id: 'ntu-published-procar-excerpt', label: 'NTU published PROCAR excerpt (partial facts)',
    primaryUrl: 'https://www.cc.ntu.edu.tw/chinese/epaper/0047/20181220_4709.html',
    license: 'no reuse license established; facts-only reference',
    bandVectors: 'one-printed-k-band-fact', projections: 'printed-aggregate-s-p-d-per-ion-facts',
    exactTargets: 'silicon-context-only; calculation-identity-unresolved', state: 'partial-facts-only',
    reason: 'A page image description provides one printed PROCAR state and a rounded EIGENVAL value. Conflicting structure header and point-count context, absent original files, and missing spin/zero prevent task binding or admission.'
  }),
  Object.freeze({
    id: '2dmatpedia-v3', label: '2DMatPedia v3',
    primaryUrl: 'https://doi.org/10.6084/m9.figshare.7699910.v3',
    license: 'unverified', bandVectors: 'band-structure-calculations-documented',
    projections: 'not-documented', exactTargets: 'unverified', state: 'withheld',
    reason: 'The paper documents band-structure calculations and a JSON collection, but the checked source did not establish applicable member reuse terms, exact target membership, or site/orbital-projected data. No bytes were acquired.'
  }),
  Object.freeze({
    id: 'aflow-band-json', label: 'AFLOW band JSON',
    primaryUrl: 'https://aflowlib.org/documentation/',
    license: 'non-commercial-use-only (published restriction)',
    bandVectors: 'band-json-documented', projections: 'not-established', exactTargets: 'unverified', state: 'withheld',
    reason: 'AFLOW documents band JSON and a non-commercial restriction. Project reuse/redistribution and per-site orbital projection membership are not established; no data was acquired.'
  }),
  Object.freeze({
    id: 'matbench-discovery', label: 'Matbench Discovery',
    primaryUrl: 'https://matbench-discovery.materialsproject.org/',
    license: 'CC-BY-4.0 (v1 data-file record)',
    bandVectors: 'not-described', projections: 'not-described', exactTargets: 'not-established', state: 'not-a-fit',
    reason: 'The reviewed benchmark description concerns crystal stability and energies, forces, stresses and moments, not k-resolved band vectors or site/orbital projections.'
  }),
  Object.freeze({
    id: 'omdb-gap1', label: 'OMDB-GAP1',
    primaryUrl: 'https://omdb.mathub.io/dataset/',
    license: 'not-established-for-this-use', bandVectors: 'not-described', projections: 'not-described',
    exactTargets: 'not-established', state: 'not-a-fit',
    reason: 'The reviewed dataset description identifies structures and band gaps, not k-resolved band vectors or site/orbital projections.'
  }),
  Object.freeze({
    id: 'qmof', label: 'QMOF',
    primaryUrl: 'https://docs.materialsproject.org/apps/explorer-apps/mof-explorer/downloading-the-data',
    license: 'dataset-specific; not independently established here', bandVectors: 'not-described', projections: 'not-described',
    exactTargets: 'not-established', state: 'not-a-fit',
    reason: 'The reviewed download description lists MOF structures and scalar properties including gaps, not k-resolved bands or projections.'
  }),
  Object.freeze({
    id: 'materials-project-api', label: 'Materials Project electronic-structure API',
    primaryUrl: 'https://docs.materialsproject.org/downloading-data/using-the-api/examples', license: 'account/API terms require separate review',
    bandVectors: 'API-described', projections: 'not-established', exactTargets: 'not-established', state: 'held-no-authorized-input',
    reason: 'No authorized credential or exact locally supplied mp-149 bytes are available. This route does not contact the API or request credentials.'
  })
]);

const exactKeys = (value: object, keys: string[]) => Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const fail = (code: string): never => { throw Object.assign(Error('Periodic band source selection unavailable'), { code }); };

/** Select from reviewed source metadata only; never contacts or reads a source. */
export function selectPeriodicBandSources(request: unknown) {
  inspectJson(request, { maxBytes: 4096, maxDepth: 2, maxNodes: 8 });
  if (!request || typeof request !== 'object' || Array.isArray(request) || !exactKeys(request, ['mode', 'targetId'])) fail('VALIDATION_FAILED');
  const input = request as { mode: unknown; targetId: unknown };
  if (input.mode !== 'source-first' && input.mode !== 'record-first') fail('VALIDATION_FAILED');
  if (input.targetId !== null && (typeof input.targetId !== 'string' || !periodicBandTargets.includes(input.targetId))) fail('VALIDATION_FAILED');
  const rows = sources.map(source => Object.freeze({ ...source,
    targetId: input.targetId,
    inputBytes: 'not-supplied',
    scientificValidation: 'not-performed',
    admission: 'none'
  }));
  return Object.freeze({
    schema: 'periodic-band-source-selection@1', mode: input.mode, targetId: input.targetId,
    scope: 'offline source selection and evidence triage only; no network, source bytes, scientific validation, or model admission',
    publishedScreening: inspectPublishedBandScreening(input.targetId),
    rows: Object.freeze(rows)
  });
}
