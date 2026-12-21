import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const profilePath = 'solver-pipeline/hosted-native-exports/profile.json';
const expected = process.env.EXPECTED_SHA;
const report = { scope: 'native-first-party-result-exports', sourceCommit: expected, runId: process.env.GITHUB_RUN_ID,
  checks: [], limitations: 'Native formatter and project services only; no browser transfer, generated compiler or guest parity.' };
const check = (ok, code) => { if (!ok) throw Error(code); };
let stage = 'host';
try {
  check(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted' &&
    process.env.RUNNER_OS === 'Linux' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
    process.env.GITHUB_REF === 'refs/heads/main' && process.env.GITHUB_RUN_ATTEMPT === '1' &&
    process.env.GITHUB_WORKFLOW_REF === 'wowo515151/crystal-developer/.github/workflows/native-result-exports.yml@refs/heads/main' &&
    /^[a-f0-9]{40}$/.test(expected ?? '') && process.env.GITHUB_SHA === expected &&
    process.version === 'v24.22.3' && process.env.ImageVersion === '20261129.29.1' &&
    !process.env.NODE_OPTIONS && !process.env.NODE_PATH, 'HOST');
  stage = 'pins';
  const bytes = readFileSync(profilePath), profile = JSON.parse(bytes);
  report.profileSHA256 = sha(bytes);
  check(profile.version === 1 && Object.keys(profile.files).length === profile.memberCount, 'PROFILE');
  const schemaPaths = readdirSync('packages/contracts/schemas/v1').sort().map(n => 'packages/contracts/schemas/v1/' + n);
  check(schemaPaths.length === 249 && schemaPaths.every(p => Object.hasOwn(profile.files, p)), 'SCHEMA_CLOSURE');
  for (const [p,h] of Object.entries(profile.files)) check(sha(readFileSync(p)) === h, 'SOURCE_PIN');
  const schemas = schemaPaths.map(p => JSON.parse(readFileSync(p, 'utf8')));
  check(schemas.every(s => s.$id === 'urn:crystal:v1:' + s.title &&
    s.$schema === 'http://json-schema.org/draft-07/schema#') && new Set(schemas.map(s => s.$id)).size === 249, 'SCHEMA_IDENTITY');
  // Admit only the fixed checked-in subset implemented by the native runtime.
  const byId = new Map(schemas.map(s => [s.$id, s]));
  const allowed = new Set(['$schema','$id','title','description','$ref','type','const','enum','not','anyOf','oneOf',
    'minimum','maximum','exclusiveMinimum','exclusiveMaximum','minLength','maxLength','pattern','items',
    'additionalItems','minItems','maxItems','uniqueItems','properties','required','additionalProperties',
    'propertyNames','minProperties','maxProperties']);
  function admit(s, root = false) {
    if (typeof s === 'boolean') return;
    check(s && typeof s === 'object' && !Array.isArray(s) && Object.keys(s).every(k => allowed.has(k)), 'SCHEMA_KEYWORD');
    check(root || !['$schema','$id','title'].some(k => Object.hasOwn(s,k)), 'SCHEMA_KEYWORD');
    if (Object.hasOwn(s,'$ref')) check(byId.has(s.$ref) && Object.keys(s).every(k => k === '$ref' || k === 'description'), 'SCHEMA_REF');
    if (s.type !== undefined) {
      const types = Array.isArray(s.type) ? s.type : [s.type];
      check(types.length && new Set(types).size === types.length && types.every(t =>
        ['null','boolean','number','integer','string','array','object'].includes(t)), 'SCHEMA_TYPE');
    }
    if (s.enum !== undefined) check(Array.isArray(s.enum) && s.enum.length && s.enum.every(v => v === null || ['string','number','boolean'].includes(typeof v)), 'SCHEMA_KEYWORD');
    if (Object.hasOwn(s,'const')) check(s.const === null || ['string','number','boolean'].includes(typeof s.const), 'SCHEMA_KEYWORD');
    for (const k of ['minimum','maximum','exclusiveMinimum','exclusiveMaximum']) if (Object.hasOwn(s,k)) check(Number.isFinite(s[k]), 'SCHEMA_KEYWORD');
    for (const k of ['minLength','maxLength','minItems','maxItems','minProperties','maxProperties']) if (Object.hasOwn(s,k)) check(Number.isSafeInteger(s[k]) && s[k] >= 0, 'SCHEMA_KEYWORD');
    if (s.pattern !== undefined) { check(typeof s.pattern === 'string' && s.pattern.length <= 512, 'SCHEMA_KEYWORD'); new RegExp(s.pattern,'u'); }
    if (s.uniqueItems !== undefined) check(typeof s.uniqueItems === 'boolean', 'SCHEMA_KEYWORD');
    if (s.required !== undefined) check(Array.isArray(s.required) && s.required.every(k => typeof k === 'string') && new Set(s.required).size === s.required.length, 'SCHEMA_KEYWORD');
    if (s.properties !== undefined) { check(s.properties && typeof s.properties === 'object' && !Array.isArray(s.properties), 'SCHEMA_KEYWORD'); Object.values(s.properties).forEach(v => admit(v)); }
    for (const k of ['anyOf','oneOf']) if (s[k] !== undefined) { check(Array.isArray(s[k]) && s[k].length, 'SCHEMA_KEYWORD'); s[k].forEach(v => admit(v)); }
    if (Array.isArray(s.items)) { check(s.items.length, 'SCHEMA_KEYWORD'); s.items.forEach(v => admit(v)); }
    else if (s.items !== undefined) admit(s.items);
    for (const k of ['not','additionalItems','additionalProperties','propertyNames']) if (s[k] !== undefined) admit(s[k]);
  }
  schemas.forEach(s => admit(s, true));
  stage = 'native-services';
  const { createNativeValidators } = await import('../packages/contracts/src/native-schema-runtime.mjs');
  const contracts = createNativeValidators(schemas);
  const { runProjectCases } = await import('../tests/projects/cases.ts');
  const { registerResultExportCases } = await import('../tests/exports/result-export-cases.mjs');
  const { test } = await import('node:test');
  const services = { contracts, hash: async text => sha(text), timestamp: () => '2026-12-01T10:00:00.000Z' };
  stage = 'original-cases';
  await test('original project persistence and portable export assertions', async () => {
    await runProjectCases(services, name => report.checks.push(name));
    check(report.checks.length === 22, 'CASE_COUNT');
  });
  registerResultExportCases(contracts);
  await import('../tests/exports/csv.test.mjs');
  await import('../tests/exports/native-project-result-binding.mjs').then(m => m.registerBindingCase(contracts));
  report.state = 'registered';
} catch (e) {
  report.state = 'failed'; report.stage = /^[A-Za-z0-9 ,.:;()/-]{1,200}$/.test(stage) ? stage : 'unknown';
  report.errorCode = /^(HOST|PROFILE|SCHEMA_CLOSURE|SOURCE_PIN|SCHEMA_IDENTITY|CASE_COUNT)$/.test(e?.message) ? e.message : 'NATIVE_CHECK_FAILED';
  process.exitCode = 1;
}
process.on('exit', code => {
  if (report.state === 'registered') report.state = code === 0 ? 'passed' : 'failed';
  console.log('NATIVE_EXPORTS_RESULT=' + JSON.stringify(report));
});
