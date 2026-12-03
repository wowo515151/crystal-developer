import { loadOrbitalLibrary } from '../orbitals/library.mjs';
import { resolveQuery, sameFormula, sameMolecularFormula } from './query.mjs';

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
