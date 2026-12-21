// INACTIVE candidate. Do not execute without separate exact-graph authorization.
// node:vm is NOT a security boundary. Cross-realm API objects are capabilities.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createContext, Script, runInContext } from 'node:vm';
import { compileResearch } from '../packages/compiler/src/research-policy.ts';

const check = condition => { if (!condition) throw new Error('FIXED_ASSERTION_FAILED'); };
const sha256 = text => createHash('sha256').update(text).digest('hex');
let failureCode = 20;
try {
const input = JSON.parse(readFileSync(0, 'utf8'));
check(typeof input.entry === 'string' && input.entry.length <= 13_000_000);
const entry = Buffer.from(input.entry, 'base64');
check(entry.length === 9112572 && sha256(entry) === '3ae902c92cc44dace175c0e69e13a4b0899f6983c6121d76b9ab8dd5795e7675');

// No require, process, fetch, timers, filesystem or host objects are explicitly
// installed in the context. This does not provide OS-level isolation.
const realm = createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false } });
runInContext('var module = { exports: {} }; var exports = module.exports;', realm, { timeout: 1000 });
new Script(entry.toString('utf8'), { filename: 'typescript-5.9.3.js' }).runInContext(realm, { timeout: 15000 });
const ts = realm.module.exports;
check(ts && ts.version === '5.9.3' && typeof ts.createProgram === 'function');

// Match the existing standalone worker's bounded ES2022 reference closure.
failureCode = 21;
const available = input.libraries;
check(available && typeof available === 'object' && Object.keys(available).length <= 150);
const libraries = new Map();
const allowed = /^lib\.(?:es(?:5|6|20(?:15|16|17|18|19|20|21|22))(?:\.[a-z0-9]+)*|decorators(?:\.legacy)?)\.d\.ts$/;
let bytes = 0;
function collect(name) {
  check(allowed.test(name) && !name.includes('.full.'));
  if (libraries.has('/' + name)) return;
  const source = available[name];
  check(typeof source === 'string' && libraries.size < 100);
  bytes += Buffer.byteLength(source, 'utf8');
  check(bytes <= 8 * 1024 * 1024);
  libraries.set('/' + name, source);
  const parsed = ts.createSourceFile(name, source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  check(parsed.referencedFiles.length === 0 && parsed.typeReferenceDirectives.length === 0);
  for (const ref of parsed.libReferenceDirectives) collect('lib.' + ref.fileName + '.d.ts');
}
collect('lib.es2022.d.ts');

const sdkDeclarations = 'export interface StudyContext { readonly id: string; }';
const fixtures = [
  {
    name: 'positive',
    source: "import type { StudyContext } from '@crystal/sdk';\nexport default async function main(ctx: StudyContext): Promise<void> { void ctx; }\n",
  },
  {
    name: 'type-error',
    source: "import type { StudyContext } from '@crystal/sdk';\nexport default async function main(ctx: StudyContext): Promise<void> { const bad: number = \"wrong\"; void ctx; void bad; }\n",
  },
];
for (const [index, fixture] of fixtures.entries()) {
  failureCode = index === 0 ? 22 : 23;
  const snapshot = { documentId: 'typescript-static-' + fixture.name, revision: index, hash: sha256(fixture.source), source: fixture.source };
  const result = compileResearch(ts, { snapshot, sdkDeclarations, libraries });
  check(result.documentId === snapshot.documentId && result.revision === snapshot.revision && result.hash === snapshot.hash);
  check(result.compilerVersion === '5.9.3');
  if (fixture.name === 'positive') {
    check(result.accepted && !result.diagnostics.some(d => d.severity === 'error'));
    check(typeof result.emitted?.javascript === 'string' && result.emitted.javascript.length > 0);
    check(typeof result.emitted?.sourceMap === 'string' && JSON.parse(result.emitted.sourceMap).version === 3);
  } else {
    check(!result.accepted && !result.emitted && result.diagnostics.some(d => d.code === 2322 && d.severity === 'error'));
  }
}
} catch {
  // Only these fixed exit codes cross the child boundary.
  process.exit(failureCode);
}
// Input and emitted JavaScript are never evaluated.
