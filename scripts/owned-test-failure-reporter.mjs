import { resolve } from 'node:path';

const MAX_FAILURE_ANNOTATIONS = 32;
const MAX_FAILURE_COUNT = 9999;
const UNKNOWN_FILE = 'UNKNOWN_OWNED_TEST_FILE';
const TITLE = 'OWNED_TEST_FAILURE';

// This allowlist covers only file arguments of reporter-enabled Pages test steps.
const TEST_FILES = Object.freeze([
  'tests/dataviewer-provider-verification.test.mjs',
  'tests/dataviewer-clients.test.mjs',
  'tests/dataviewer-search.test.mjs',
  'tests/dataviewer-source-errors.test.mjs',
  'tests/dataviewer-source-status.test.mjs',
  'tests/dataviewer-optimade-recovery.test.mjs',
  'tests/dataviewer-lattice.test.mjs',
  'tests/dataviewer-nomad-electronic.test.mjs',
  'tests/dataviewer-nomad-molecular-levels.test.mjs',
  'tests/dataviewer-field-library.test.mjs',
  'tests/dataviewer-cafes-payload.test.mjs',
  'tests/cafes-spatial-catalogue.test.mjs',
  'tests/dataviewer-volume.test.mjs',
  'tests/dataviewer-volume-fit.test.mjs',
  'tests/dataviewer-orbital-library.test.mjs',
  'tests/dataviewer-stored-gaussian.test.mjs',
  'tests/orbital-pipeline-guard.test.mjs',
  'tests/dataviewer-packaging.test.mjs',
  'tests/dataviewer-upgrade-hosted.test.mjs',
  'tests/electronic-acquisition-guard.test.mjs',
  'tests/dataviewer-lattice-hosted.test.mjs',
  'tests/dataviewer-asset-version.test.mjs',
  'tests/dataviewer-electronic-plot.test.mjs',
  'tests/dataviewer-band-metrics.test.mjs',
  'tests/iochem-spatial-worker.test.mjs',
  'tests/volume-sampling.test.mjs',
  'tests/solver-catalogue.test.mjs',
  'tests/openchemlib-adapter-contract.test.mjs',
  'tests/openchemlib-ensemble.test.mjs',
  'tests/solver-package-staging.test.mjs',
  'tests/rdkit-descriptors-contract.test.mjs',
  'tests/rdkit-descriptors-worker.test.mjs',
  'tests/rdkit-descriptors-bootstrap.test.mjs',
  'tests/rdkit-descriptors-adapter.test.mjs',
  'tests/solver-browser-pilot-policy.test.mjs',
  'tests/qft-rhf-adapter.test.mjs',
  'tests/solver-second-pass.test.mjs',
  'tests/nmajs-integrity.test.mjs',
  'tests/nmajs-mode-view.test.mjs',
  'tests/solver-public-runtime-copy.test.mjs',
  'tests/huckel-pi.test.mjs',
  'tests/first-party-symmetric-eigen.test.mjs',
  'tests/first-party-gnm.test.mjs',
  'tests/first-party-gnm-correlation.test.mjs',
  'tests/first-party-anm.test.mjs',
  'tests/solver-curated-examples.test.mjs',
  'tests/openmm-lj-curated-fixture.test.mjs',
  'tests/openmm-harmonic-bond.test.mjs',
  'tests/openmm-harmonic-angle.test.mjs',
  'tests/openmm-explicit-runtime.test.mjs',
  'tests/lammps-lj-curated-fixture.test.mjs',
  'tests/lammps-harmonic-valence.test.mjs',
  'tests/first-party-distance-geometry.test.mjs',
  'tests/first-party-proper-superposition.test.mjs',
  'tests/first-party-weighted-proper-superposition.test.mjs',
  'tests/first-party-mass-inertia.test.mjs',
  'tests/first-party-point-charge-coulomb.test.mjs',
  'tests/first-party-coulomb-field-probes.test.mjs',
  'tests/first-party-debye-point-scattering.test.mjs',
  'tests/first-party-pair-distance-histogram.test.mjs',
  'tests/first-party-pair-distance-histogram-adapter.test.mjs',
  'tests/first-party-signed-torsion-geometry.test.mjs',
  'tests/first-party-morse-bond-graph.test.mjs',
  'tests/first-party-graph-automorphism.test.mjs',
  'tests/first-party-sphere-union-area.test.mjs',
  'tests/first-party-sphere-union-area-adapter.test.mjs',
  'tests/first-party-sphere-union-area-result.test.mjs',
  'tests/solver-output-lifecycle.test.mjs',
  'scripts/lammps-public-adapter.test.mjs',
  'scripts/lammps-source-packet-policy.test.mjs',
  'tests/sphere-viewer-projection-notice.test.mjs',
  'tests/first-party-linear-rigid-rotor.test.mjs',
  'tests/first-party-linear-rigid-rotor-integration.test.mjs',
  'tests/first-party-cell-reciprocal-plane-geometry.test.mjs',
  'tests/first-party-cell-reciprocal-plane-integration.test.mjs',
  'tests/first-party-fractional-phase-sum.test.mjs',
  'tests/first-party-fractional-phase-sum-integration.test.mjs',
  'tests/first-party-fractional-phase-sum-checker-predicate.test.mjs',
  'tests/first-party-coulomb-matrix-spectrum.test.mjs',
  'tests/owned-test-failure-reporter.test.mjs',
  'tests/molstar-tmalign-contract.test.mjs',
  'tests/molstar-tmalign-adapter.test.mjs',
  'tests/molstar-tmalign-release-wiring.test.mjs',
]);
const ALLOWED = new Set(TEST_FILES);
const ABSOLUTE = new Map(TEST_FILES.map((file) => [resolve(process.cwd(), file), file]));

function allowedInputFile(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 4096) return null;
  const normalized = value.replaceAll('\\', '/');
  if (ALLOWED.has(normalized)) return normalized;
  return ABSOLUTE.get(resolve(value)) ?? null;
}

function escapeCommandText(value) {
  return String(value)
    .replaceAll('%', '%25')
    .replaceAll('\r', '%0D')
    .replaceAll('\n', '%0A')
    .replaceAll(':', '%3A')
    .replaceAll(',', '%2C');
}

function positiveIndex(value) {
  return Number.isSafeInteger(value) && value > 0 && value <= 1_000_000
    ? String(value)
    : 'unavailable';
}

// Read only fixed own data properties. Never interpolate runner messages, names or stacks.
function failureCategory(data) {
  const field = (obj, key) => obj && typeof obj === 'object'
    ? Object.getOwnPropertyDescriptor(obj, key)?.value : undefined;
  try {
    const error = field(field(data, 'details'), 'error') ?? field(data, 'error');
    const cause = field(error, 'cause') ?? error;
    if (field(cause, 'code') === 'ERR_ASSERTION') return 'assertion';
    if (field(cause, 'code') === 'ERR_MODULE_NOT_FOUND') return 'missing-module';
    if (field(cause, 'code') === 'ENOENT') return 'missing-file';
    switch (field(error, 'failureType')) {
      case 'testTimeoutFailure': return 'deadline';
      case 'cancelledByParent': return 'cancelled';
      case 'unhandledRejection': return 'unhandled-rejection';
      case 'uncaughtException': return 'uncaught-exception';
    }
    if (cause instanceof TypeError) return 'type';
    if (cause instanceof RangeError) return 'range';
  } catch { /* Nonstandard errors receive the same fixed label. */ }
  return 'unclassified';
}

export default async function* ownedTestFailureReporter(source) {
  let failuresSeen = 0;
  let failureCountCapped = false;
  let annotationsEmitted = 0;

  for await (const event of source) {
    if (!event || event.type !== 'test:fail') continue;

    if (failuresSeen < MAX_FAILURE_COUNT) failuresSeen += 1;
    else failureCountCapped = true;

    if (annotationsEmitted >= MAX_FAILURE_ANNOTATIONS) continue;
    annotationsEmitted += 1;

    const data = event.data && typeof event.data === 'object' ? event.data : {};
    const file = allowedInputFile(data.entryFile) ?? allowedInputFile(data.file);
    const index = positiveIndex(data.testNumber);
    const fields = [];
    if (file !== null) fields.push(`file=${escapeCommandText(file)}`);
    fields.push(`title=${escapeCommandText(TITLE)}`);
    const fileLabel = file === null ? UNKNOWN_FILE : file;
    const message = `${TITLE} file=${fileLabel} test-index=${index} category=${failureCategory(data)}`;
    yield `::error ${fields.join(',')}::${escapeCommandText(message)}\n`;
  }

  if (failuresSeen > 0) {
    const truncated = failuresSeen > MAX_FAILURE_ANNOTATIONS || failureCountCapped;
    yield `OWNED_TEST_FAILURE_SUMMARY failures_seen=${failuresSeen} failure_count_capped=${failureCountCapped} annotations=${annotationsEmitted} annotations_truncated=${truncated} annotation_cap=${MAX_FAILURE_ANNOTATIONS}\n`;
  }
}

export const OWNED_TEST_FAILURE_LIMITS = Object.freeze({
  maxFailureAnnotations: MAX_FAILURE_ANNOTATIONS,
  maxFailureCount: MAX_FAILURE_COUNT,
  maxPositiveTestIndex: 1_000_000,
  allowlistedInputCount: TEST_FILES.length,
});
