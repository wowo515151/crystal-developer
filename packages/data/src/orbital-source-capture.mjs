import { inspectJson } from '../../contracts/src/json.ts';
import { loadOrbitalLibrary, loadOrbitalField } from '../../../dataviewer/orbitals/library.mjs';
import { parseCube } from '../../../dataviewer/orbitals/volume.mjs';

const fail = code => { throw Object.assign(new Error('Orbital source unavailable.'), { code }); };
const checkAbort = signal => { if (signal?.aborted) fail('CANCELLED'); };
const eligible = (dataset, field) => dataset.providerId === 'archived-orbital-fields'
  && !field.evaluator && !field.remoteSource && !field.runtimePayload
  && field.compression === 'gzip' && /^[A-Za-z0-9._-]+\.cube\.gz$/.test(field.file.split('/').at(-1))
  && /^data\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\.cube\.gz$/.test(field.file);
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
    return deepFreeze(manifest.datasets.filter(d => d.providerId === 'archived-orbital-fields')
      .map(d => ({ datasetId: d.id, name: d.name, availability: 'manifest-declared; local read required', fields: d.fields.filter(f => eligible(d, f))
        .map(f => ({ fieldId: f.id, quantity: f.quantity, units: f.units })) }))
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
    if (!dataset || !field || !eligible(dataset, field)) fail('COVERAGE_UNAVAILABLE');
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
        host: 'fixed-archived-orbital-library@1', manifest: manifestIdentity,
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
          rights: 'repository-declaration-only; upstream-geometry-rights-not-established' }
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
