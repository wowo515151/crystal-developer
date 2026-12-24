import { inspectJson } from '../../contracts/src/json.ts';
import { loadOrbitalLibrary, loadOrbitalField } from '../../../dataviewer/orbitals/library.mjs';
import { parseCube } from '../../../dataviewer/orbitals/volume.mjs';

const fail = code => { throw Object.assign(new Error('Orbital source unavailable.'), { code }); };
const checkAbort = signal => { if (signal?.aborted) fail('CANCELLED'); };
// The reviewed Materials Cloud record is a stored density, with CC BY attribution.
// Other provider records and evaluator/remote fields remain outside this host.
export function isEligibleStoredOrbitalField(dataset, field) {
  const archived = dataset.providerId === 'archived-orbital-fields';
  const aluminum = dataset.providerId === 'materials-cloud-electron-density'
    && dataset.id === 'materials-cloud-al-neutral' && field.id === 'neutral-electron-density'
    && dataset.source?.id === '8sbz4-6ng07' && dataset.source?.doi === '10.24435/materialscloud:1p-1m'
    && dataset.source?.license === 'CC BY 4.0' && dataset.license === 'CC BY 4.0'
    && dataset.provenance?.kind === 'retrieved-data' && field.quantity === 'electron-density'
    && field.units === 'electron/bohr^3' && field.sha256 === 'c4f4607b232ea1e03cd3124e03a733aafddbeb3f96143b5a0f42f53dc244e0a8'
    && field.textSHA256 === '2f588325d562261a049eae258d9a78829607ff5851b5de3da5c735c65c91889b';
  return (archived || aluminum)
  && !field.evaluator && !field.remoteSource && !field.runtimePayload
  && field.compression === 'gzip' && /^[A-Za-z0-9._-]+\.cube\.gz$/.test(field.file.split('/').at(-1))
  && /^data\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\.cube\.gz$/.test(field.file);
}
const deepFreeze = value => {
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) deepFreeze(item);
    Object.freeze(value);
  }
  return value;
};

/** Host supplies a fixed, verified local library and hash capability. No request can supply either. */
export function createOrbitalSourceCapture({ fetchLocal, verifyLocalField, manifestUrl, baseUrl, manifestIdentity, hashBytes, now }) {
  async function library(signal) {
    checkAbort(signal);
    try {
      const manifest = await loadOrbitalLibrary({ fetchImpl: fetchLocal, manifestUrl, signal });
      checkAbort(signal);
      return manifest;
    } catch (error) {
      checkAbort(signal);
      if (error?.code) throw error;
      fail('DATA_CORRUPT');
    }
  }
  async function list(signal) {
    const manifest = await library(signal);
    return deepFreeze(manifest.datasets
      .map(d => ({ datasetId: d.id, name: d.name, availability: 'manifest-declared; local read required', fields: d.fields.filter(f => isEligibleStoredOrbitalField(d, f))
        .map(f => ({ fieldId: f.id, quantity: f.quantity, units: f.units, file: f.file })) }))
      .filter(d => d.fields.length));
  }
  async function inspect(request, signal) {
    checkAbort(signal);
    inspectJson(request, { maxBytes: 4096, maxDepth: 4, maxNodes: 64, maxArrayLength: 32 });
    if (!request || Array.isArray(request) || Object.keys(request).sort().join(',') !== 'datasetId,fieldId,indices'
      || typeof request.datasetId !== 'string' || typeof request.fieldId !== 'string'
      || !/^[a-z0-9][a-z0-9._-]{0,79}$/i.test(request.datasetId)
      || !/^[a-z0-9][a-z0-9._-]{0,79}$/i.test(request.fieldId)
      || !Array.isArray(request.indices) || request.indices.length > 32
      || request.indices.some(i => !Number.isSafeInteger(i) || i < 0)
      || new Set(request.indices).size !== request.indices.length) fail('VALIDATION_FAILED');
    const manifest = await library(signal);
    const dataset = manifest.datasets.find(d => d.id === request.datasetId);
    const field = dataset?.fields.find(f => f.id === request.fieldId);
    if (!dataset || !field || !isEligibleStoredOrbitalField(dataset, field)) fail('COVERAGE_UNAVAILABLE');
    const count = field.grid.size.reduce((a, b) => a * b, 1);
    if (request.indices.some(i => i >= count)) fail('VALIDATION_FAILED');
    let loaded;
    try {
      // Check the installed source even if the page library already cached this ID.
      await verifyLocalField(field, signal);
      checkAbort(signal);
      loaded = await loadOrbitalField(dataset, field, { fetchImpl: fetchLocal, baseUrl, signal });
      checkAbort(signal);
      const bytes = new TextEncoder().encode(loaded.text);
      // The library caches by dataset/field ID. Rebind the cached text to this manifest
      // and parse it again rather than trusting a mutable cached values array.
      if (loaded.format !== 'cube' || bytes.length !== field.textBytes || await hashBytes(bytes) !== field.textSHA256)
        fail('DATA_CORRUPT');
      const grid = parseCube(loaded.text);
      if (grid.voxelCount !== count || grid.datasetCount !== 1) fail('DATA_CORRUPT');
      const geometryBytes = new TextEncoder().encode(dataset.geometry.data);
      const geometryHash = await hashBytes(geometryBytes);
      if (dataset.geometry.sha256 && dataset.geometry.sha256 !== geometryHash) fail('DATA_CORRUPT');
      const result = {
        kind: 'native-orbital-source-observation', version: 1, observedAt: now(),
        host: dataset.providerId === 'archived-orbital-fields' ? 'fixed-archived-orbital-library@1' : 'fixed-materials-cloud-density@1', manifest: manifestIdentity,
        dataset: { id: dataset.id, name: dataset.name, kind: dataset.kind, method: dataset.method ?? null,
          basis: dataset.basis ?? null, declaredCharge: dataset.charge ?? null,
          declaredMultiplicity: dataset.multiplicity ?? null, source: dataset.source, licenseDeclaration: dataset.license ?? null,
          provenance: dataset.provenance ?? null, calculationSourceGeometry: dataset.calculation?.sourceGeometry ?? null,
          geometry: { format: dataset.geometry.format, units: dataset.geometry.units,
            declaredSHA256: dataset.geometry.sha256 ?? null, textSHA256: geometryHash } },
        field: { id: field.id, label: field.label, quantity: field.quantity, units: field.units,
          compressedSHA256: field.sha256, compressedBytes: field.bytes, textSHA256: field.textSHA256,
          textBytes: field.textBytes, file: field.file, compression: field.compression,
          orbitalIndex: field.orbitalIndex ?? null, occupation: field.occupation ?? null, spin: field.spin ?? null,
          declaredEnergyHartree: field.energyHartree ?? null },
        grid: { format: grid.format, dimensions: grid.dimensions, voxelCount: grid.voxelCount,
          origin: grid.origin, axes: grid.axes, coordinateUnits: grid.units, inputUnits: grid.inputUnits,
          atoms: grid.atoms, orbitalIds: grid.orbitalIds, datasetCount: grid.datasetCount },
        samples: request.indices.map(index => ({ linearIndex: index, value: grid.values[index] })),
        representation: 'source-cube-parsed-float32',
        limits: { atomMapping: 'not-validated', charge: 'not-inferred', bonds: 'not-inferred',
          phase: 'unknown', normalization: 'unknown', physicalAccuracy: 'not-qualified',
          coefficients: 'unavailable', wavefunction: 'not-reconstructed',
          rights: dataset.providerId === 'archived-orbital-fields' ? 'repository-declaration-only; upstream-geometry-rights-not-established'
            : 'CC-BY-4.0; attribution-and-transformations-in-dataset-provenance' }
      };
      checkAbort(signal);
      return deepFreeze(result);
    } catch (error) {
      checkAbort(signal);
      if (error?.code) throw error;
      fail('DATA_CORRUPT');
    }
  }
  return Object.freeze({ list, inspect });
}
