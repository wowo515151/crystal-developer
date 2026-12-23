import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isPublicProfileVerification } from './public-profile-verification-identity.mjs';

const checks = new Set(['exact-reviewed-monaco-sanitizer-derivation-before-build',
  'exact-rights-filtered-workbench-packs', 'single-production-build',
  'fixed-dompurify-and-derived-monaco-modules-bound-to-published-javascript',
  'actual-module-inventory-bound-to-written-javascript', 'actual-production-html-entries',
  'base-relative-profile-documentation', 'derived-monaco-and-dompurify-licenses-retained-in-publication',
  'static-path-link-type-secret-and-license-checks', 'noncircular-final-inventory', 'published-static-byte-budget']);

export function summarizePublicBuildFailure(report) {
  const phases = new Set(['production-build', 'module-inventory']);
  const codes = new Set(['UNCLASSIFIED', 'ERR_ASSERTION', 'ERR_MODULE_NOT_FOUND', 'ENOENT', 'EACCES']);
  const names = new Set(['Error', 'TypeError', 'RangeError', 'SyntaxError', 'AssertionError']);
  const last = Array.isArray(report?.checks) ? report.checks.at(-1)?.name : null;
  return { phase: phases.has(report?.phase) ? report.phase : 'preflight-or-packaging',
    errorCode: codes.has(report?.error?.code) ? report.error.code : 'OTHER',
    errorName: names.has(report?.error?.name) ? report.error.name : 'OTHER',
    lastPassedCheck: checks.has(last) ? last : 'NONE_OR_OTHER' };
}

export function publicBuildFailureAnnotation(report) {
  const summary = summarizePublicBuildFailure(report);
  return `::error title=Public build failure::phase=${summary.phase} code=${summary.errorCode} name=${summary.errorName} last=${summary.lastPassedCheck}`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  assert.ok(isPublicProfileVerification(process.env));
  const file = 'release-evidence/report.json';
  const report = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  if (report) assert.equal(report.sourceCommit, process.env.GITHUB_SHA);
  console.log(publicBuildFailureAnnotation(report));
}
