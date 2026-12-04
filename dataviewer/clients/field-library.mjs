import { loadOrbitalLibrary } from '../orbitals/library.mjs';
import { resolveQuery, sameFormula, sameMolecularFormula } from './query.mjs';
import { searchCafesSpatialCatalogue } from './cafes-spatial-catalogue.mjs';

const ids = new Set(['materials-cloud-electron-density', 'archived-orbital-fields', 'materials-cloud-nio-spin-projectors']);
const manifestUrl = './orbitals/library.json';
const defaultCache = new Map();
async function library(options) {
  if (options.fetchImpl) return loadOrbitalLibrary({ ...options, manifestUrl });
  const cached = defaultCache.get('library');
  if (cached && Date.now() - cached.at < 60_000) return cached.value;
  const value = await loadOrbitalLibrary({ ...options, manifestUrl });
  defaultCache.set('library', { at: Date.now(), value });
  return value;
}
function phase(dataset) { return dataset.id === 'diamond-lda-gth-szv' ? 'diamond' : null; }
function metadata(dataset, field) {
  return { chemicalFormula: dataset.formula, commonName: dataset.name, fieldType: field.quantity,
    fieldUnits: field.units, providerId: dataset.providerId,
    ...(field.orbitalKind ? { orbitalKind: field.orbitalKind } : {}),
    ...(field.unitsUnknown === true ? { unitsUnknown: true, probabilityAllowed: field.probabilityAllowed === true } : {}),
    ...(phase(dataset) ? { phaseIdentity: 'diamond', spaceGroupITNumber: 227 } : {}),
    description: dataset.provenance?.description ?? dataset.provenance ?? '',
  };
}
function sourceUrl(dataset) {
  return dataset.provenance?.sourceUrl ?? dataset.source?.url ?? dataset.references?.find(url => typeof url === 'string' && url.startsWith('https:'));
}
export function createFieldLibraryClient(id) {
  if (!ids.has(id)) throw new TypeError('Unknown field-library source');
  const belongs = dataset => dataset.providerId === id;
  return Object.freeze({
    async search(query, options = {}) {
      const intent = query?.intent ? query : resolveQuery(query);
      const catalogue = await library(options);
      return catalogue.datasets.filter(belongs).filter(dataset => {
        if (intent.intent === 'formula') return dataset.kind === 'molecule'
          ? sameMolecularFormula(dataset.formula, intent.formula) : sameFormula(dataset.formula, intent.formula);
        if (intent.intent === 'phase') return phase(dataset) === intent.phase.phase;
        const term = intent.text.toLocaleLowerCase('en-US');
        return dataset.id.toLowerCase() === term || dataset.name?.toLowerCase() === term
          || dataset.name?.toLowerCase().startsWith(term + ' ');
      }).flatMap(dataset => dataset.fields.map(field => ({
        id: `${dataset.id}::${field.id}`, source: id, title: `${dataset.name} · ${field.label}`, format: 'xyz',
        sourceUrl: sourceUrl(dataset), metadata: metadata(dataset, field), license: dataset.license ?? 'See source record and field provenance.',
        volume: { datasetId: dataset.id, fieldId: field.id },
      }))).slice(0, 30);
    },
    async load(key, options = {}) {
      if (typeof key !== 'string' || key.length > 180) throw new TypeError('Invalid field record ID');
      const parts = key.split('::');
      if (parts.length !== 2) throw new TypeError('Field record ID must identify its dataset and field');
      const catalogue = await library(options);
      const dataset = catalogue.datasets.find(item => item.id === parts[0] && belongs(item));
      const field = dataset?.fields.find(item => item.id === parts[1]);
      if (!field) throw new Error('That field does not belong to this source or is unavailable.');
      return { id: key, source: id, title: `${dataset.name} · ${field.label}`, format: 'xyz', data: dataset.geometry.data,
        sourceUrl: sourceUrl(dataset), license: dataset.license ?? 'See source record and field provenance.',
        volume: { datasetId: dataset.id, fieldId: field.id },
        metadata: { ...metadata(dataset, field), coordinateUnits: 'angstrom', geometryType: 'Exact geometry accompanying the source field',
          ...(dataset.geometry.latticeVectorsAngstrom ? { latticeVectors: dataset.geometry.latticeVectorsAngstrom } : {}),
          provenance: dataset.provenance, references: dataset.references, method: dataset.method,
        } };
    },
  });
}
export const materialsCloudFields = createFieldLibraryClient('materials-cloud-electron-density');
export const archivedFields = createFieldLibraryClient('archived-orbital-fields');
export const materialsCloudNioProjectors = createFieldLibraryClient('materials-cloud-nio-spin-projectors');

function cafesDatasetForResult(catalogue, result) {
  return catalogue.datasets.find(dataset => dataset.providerId === 'cafes-qm9-spatial'
    && dataset.source?.moleculeId === result.moleculeId
    && dataset.source?.sampleId === result.sampleId);
}

function cafesDefaultField(dataset) {
  const orbitals = dataset.fields.filter(field => field.quantity === 'orbital'
    && Number.isFinite(field.sourceOccupation) && field.sourceOccupation > 0);
  return orbitals.at(-1) || dataset.fields.find(field => field.quantity === 'electron-density') || dataset.fields[0];
}

function cafesResultMetadata(dataset) {
  const source = dataset.source || {};
  return {
    formula: dataset.formula,
    chemicalFormula: dataset.formula,
    molecularFormula: dataset.formula,
    atomCount: dataset.geometry.data.trim().split(/\r?\n/u).length - 2,
    providerId: dataset.providerId,
    sourceMoleculeId: source.moleculeId,
    sourceSampleId: source.sampleId,
    fieldType: 'stored molecular orbitals and CCSD electron density',
    geometryType: 'source HF/CCSD geometry; source frame retained',
    geometryUnits: 'angstrom',
    description: 'Exact source formula and molecule ID. Formula matches may include distinct isomers; this entry retains its own source geometry and stored electronic data.',
    provenance: dataset.provenance,
    references: dataset.references,
  };
}

export const cafesSpatialFields = Object.freeze({
  async search(query, options = {}) {
    const intent = query?.intent ? query : resolveQuery(query);
    if (intent.intent !== 'formula' && !(intent.intent === 'identifier' && /^qm9_\d{6}$/iu.test(String(intent.recordId || '')))) return [];
    const catalogue = await library(options);
    const sourceCatalogue = catalogue.cafesSpatialCatalogue;
    if (!sourceCatalogue) throw new Error('The staged CAFES molecule catalogue is unavailable.');
    let searched;
    try { searched = searchCafesSpatialCatalogue(sourceCatalogue, intent.text); }
    catch (error) { return Promise.reject(error); }
    if (searched.status === 'unsupported-only') {
      const reasons = searched.unsupportedMatches.map(item => `${item.sampleId}: ${item.reason}`).join('; ');
      throw new Error(`CAFES source sample is marked unsupported: ${reasons}`);
    }
    return searched.results.map(result => {
      const dataset = cafesDatasetForResult(catalogue, result);
      if (!dataset) throw new Error(`Staged CAFES catalogue entry ${result.sampleId} has no matching field dataset.`);
      const field = cafesDefaultField(dataset);
      if (!field) throw new Error(`Staged CAFES molecule ${result.moleculeId} has no supported spatial field.`);
      return {
        id: result.moleculeId,
        source: 'cafes-qm9-spatial',
        title: result.label,
        format: 'xyz',
        sourceUrl: dataset.source?.url,
        license: dataset.source?.license || dataset.license,
        metadata: cafesResultMetadata(dataset),
        volume: { datasetId: dataset.id, fieldId: field.id },
      };
    });
  },
  async load(moleculeId, options = {}) {
    if (typeof moleculeId !== 'string' || !/^qm9_\d{6}$/u.test(moleculeId)) throw new TypeError('CAFES load requires an exact qm9_###### molecule ID.');
    const catalogue = await library(options);
    const dataset = catalogue.datasets.find(item => item.providerId === 'cafes-qm9-spatial' && item.source?.moleculeId === moleculeId);
    if (!dataset || dataset.source?.sampleId?.split(':', 1)[0] !== moleculeId) throw new Error('That exact CAFES source molecule is not present in the retained catalogue.');
    const field = cafesDefaultField(dataset);
    if (!field) throw new Error('That CAFES molecule has no supported spatial field.');
    const catalogueEntry = catalogue.cafesSpatialCatalogue?.samples?.find(item => item.molecule_id === moleculeId);
    if (catalogueEntry?.status !== 'retained' || catalogueEntry.sample_id !== dataset.source.sampleId) throw new Error('CAFES source catalogue and field dataset identity do not match.');
    return {
      id: moleculeId,
      source: 'cafes-qm9-spatial',
      title: `Source structure ${moleculeId} · ${dataset.source.sampleId} · ${dataset.formula}`,
      format: 'xyz', data: dataset.geometry.data,
      sourceUrl: dataset.source?.url,
      license: dataset.source?.license || dataset.license,
      volume: { datasetId: dataset.id, fieldId: field.id },
      metadata: { ...cafesResultMetadata(dataset), coordinateUnits: 'angstrom', provenance: dataset.provenance,
        references: dataset.references, method: dataset.method, basis: dataset.basis },
    };
  },
});
