import { writeSync } from 'node:fs';

export const BUILD_DIAGNOSTIC_TITLE = 'CrystalDeveloper bounded build diagnostic';
const STAGES = Object.freeze({
  'build-startup': 'BUILD_STARTUP_FAILED',
  'hosted-preflight': 'HOSTED_PREFLIGHT_FAILED',
  'r1-workbench': 'R1_WORKBENCH_FAILED',
  'site-assets': 'SITE_ASSET_COPY_FAILED',
  'package-manifest': 'PACKAGE_MANIFEST_INVALID',
  'package-fetch': 'PACKAGE_FETCH_FAILED',
  'archive-integrity': 'PACKAGE_ARCHIVE_INTEGRITY_FAILED',
  'archive-format': 'PACKAGE_ARCHIVE_FORMAT_INVALID',
  'package-metadata': 'PACKAGE_METADATA_INVALID',
  'selected-member': 'PACKAGE_SELECTED_MEMBER_MISSING',
  'required-member': 'PACKAGE_REQUIRED_MEMBER_MISSING',
  'license-notice': 'PACKAGE_LICENSE_INVALID',
  'package-publication': 'PACKAGE_PUBLICATION_FAILED',
  'qft-runtime': 'QFT_RUNTIME_PUBLICATION_FAILED',
  'public-runtime-copy': 'PUBLIC_RUNTIME_COPY_FAILED',
  'electronic-data': 'ELECTRONIC_DATA_STAGING_FAILED',
  'catalogue-fixture-gates': 'CATALOGUE_FIXTURE_GATE_FAILED',
  'site-inventory': 'SITE_INVENTORY_FAILED',
});
let currentStage = 'build-startup';
let installed = false;

export function setBuildDiagnosticContext(stage) {
  if (!Object.hasOwn(STAGES, stage)) throw new TypeError('unknown bounded build diagnostic stage');
  currentStage = stage;
}

export function currentBuildDiagnosticContext() {
  return Object.freeze({ stage: currentStage, code: STAGES[currentStage] });
}

export function formatBuildDiagnostic(stage = currentStage) {
  if (!Object.hasOwn(STAGES, stage)) throw new TypeError('unknown bounded build diagnostic stage');
  return `::error title=${BUILD_DIAGNOSTIC_TITLE}::stage=${stage};code=${STAGES[stage]}`;
}

// Replace Node's arbitrary fatal exception/rejection text with one fixed,
// allowlisted Actions annotation. The build still exits immediately with 1.
export function installBuildDiagnosticHandler() {
  if (installed) return;
  installed = true;
  process.on('uncaughtException', () => {
    try { writeSync(1, `${formatBuildDiagnostic()}\n`); }
    finally { process.exit(1); }
  });
}
