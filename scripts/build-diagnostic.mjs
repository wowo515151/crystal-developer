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
const LICENSE_GUARDS = Object.freeze([
  'selected-member-valid', 'selected-member-missing', 'selected-member-empty',
  'selected-member-oversized', 'notice-text',
]);
const LICENSE_PRESENCE_KEYS = Object.freeze([
  'canonical', 'LICENSEtxt', 'lowercaseLICENSEtxt', 'LICENCE',
]);
let currentStage = 'build-startup';
let currentLicenseDetails = null;
let installed = false;

function snapshotOwnDataRecord(value, expectedKeys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return null;
  const keys = Reflect.ownKeys(value);
  if (keys.some(key => typeof key !== 'string')
      || keys.length !== expectedKeys.length
      || expectedKeys.some(key => !keys.includes(key))) return null;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const snapshot = Object.create(null);
  for (const key of expectedKeys) {
    const descriptor = descriptors[key];
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) return null;
    snapshot[key] = descriptor.value;
  }
  return snapshot;
}

export function setBuildDiagnosticContext(stage, details = undefined) {
  if (!Object.hasOwn(STAGES, stage)) throw new TypeError('unknown bounded build diagnostic stage');
  currentStage = stage;
  currentLicenseDetails = null;
  if (stage !== 'license-notice') {
    if (details !== undefined) throw new TypeError('license diagnostic details are limited to license-notice');
    return;
  }
  // Preserve the historical one-argument API as generic stage/code only.
  if (details === undefined) return;
  const detailsSnapshot = snapshotOwnDataRecord(details, ['guard', 'members']);
  if (!detailsSnapshot || !LICENSE_GUARDS.includes(detailsSnapshot.guard)) {
    throw new TypeError('license diagnostic details are outside the fixed allowlist');
  }
  const memberSnapshot = snapshotOwnDataRecord(detailsSnapshot.members, LICENSE_PRESENCE_KEYS);
  if (!memberSnapshot) throw new TypeError('license diagnostic details are outside the fixed allowlist');
  const members = Object.create(null);
  for (const key of LICENSE_PRESENCE_KEYS) {
    const value = memberSnapshot[key];
    if (typeof value !== 'boolean') throw new TypeError('license member presence must be boolean');
    members[key] = value;
  }
  currentLicenseDetails = Object.freeze({
    package: 'rdkit-2026.9.3', guard: detailsSnapshot.guard,
    members: Object.freeze({
      canonical: members.canonical,
      LICENSEtxt: members.LICENSEtxt,
      lowercaseLICENSEtxt: members.lowercaseLICENSEtxt,
      LICENCE: members.LICENCE,
    }),
  });
}

export function currentBuildDiagnosticContext() {
  const context = { stage: currentStage, code: STAGES[currentStage] };
  if (currentStage === 'license-notice' && currentLicenseDetails) {
    context.package = currentLicenseDetails.package;
    context.licenseGuard = currentLicenseDetails.guard;
    context.licenseMembers = currentLicenseDetails.members;
  }
  return Object.freeze(context);
}

export function formatBuildDiagnostic(stage = currentStage) {
  if (!Object.hasOwn(STAGES, stage)) throw new TypeError('unknown bounded build diagnostic stage');
  const base = `::error title=${BUILD_DIAGNOSTIC_TITLE}::stage=${stage};code=${STAGES[stage]}`;
  if (stage !== currentStage || stage !== 'license-notice' || !currentLicenseDetails) return base;
  const flags = LICENSE_PRESENCE_KEYS.map(key => `${key}=${currentLicenseDetails.members[key]}`).join(';');
  return `${base};package=${currentLicenseDetails.package};licenseGuard=${currentLicenseDetails.guard};${flags}`;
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
