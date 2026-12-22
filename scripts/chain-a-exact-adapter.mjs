// Explicit new native runs from a bounded, integrity-checked retained capture.
// Imported projects are data only and never supply executable definitions.
import { createHash } from 'node:crypto';
import { canonical } from '../packages/imports/src/json.ts';
import { inspectDeclaredChainAProject, runDeclaredChainA } from '../packages/chains/src/chain-a-service.ts';

const sha = value => createHash('sha256').update(value).digest('hex');
const hash = value => sha(canonical(value));
const check = (ok, code) => { if (!ok) throw Object.assign(Error(code), { code }); };
const same = (a, b) => canonical(a) === canonical(b);

export function createChainAExactAdapter(observeRuntime) {
  function parse(text) {
    check(typeof text === 'string' && Buffer.byteLength(text) <= 4194304, 'CAPSULE_LIMIT');
    let value; try { value = JSON.parse(text); } catch { check(false, 'CAPSULE_INVALID'); }
    check(value && Object.keys(value).sort().join(',') === 'binding,kind,project,sha256' &&
      value.kind === 'chain-a-exact-capsule@1' && typeof value.project === 'string', 'CAPSULE_INVALID');
    const { sha256, ...body } = value;
    check(sha(canonical(body)) === sha256, 'CAPSULE_DIGEST');
    return value;
  }
  async function inspect(project, signal) {
    const { study } = await inspectDeclaredChainAProject({ project }, signal);
    const rows = study.rows.map(row => ({ cid: row.cid, status: row.status, reason: row.reason,
      definitionSHA256: row.result?.definitionSHA256 ?? null, inputsSHA256: row.result?.inputsSHA256 ?? null,
      resultSHA256: row.result ? hash(row.result) : null }));
    return { study, rows };
  }
  async function binding(project, signal) {
    const { study, rows } = await inspect(project, signal);
    return { protocol: 'chain-a-exact-binding@1', captureSHA256: study.captureSHA256,
      schemaVersion: study.schemaVersion, selection: study.selection,
      definitions: rows.map(({cid,definitionSHA256,inputsSHA256}) => ({cid,definitionSHA256,inputsSHA256})),
      runtime: observeRuntime(true), comparisonPolicy: 'canonical-complete-study-results@1',
      sourceCaptureTrust: 'caller-supplied-unverified', importedAuthority: false, scientificQualification: false };
  }
  async function seal(project, signal) {
    const body = { kind: 'chain-a-exact-capsule@1', project, binding: await binding(project, signal) };
    return JSON.stringify({ ...body, sha256: hash(body) });
  }
  async function prepare(capsule, signal) {
    check(!signal?.aborted, 'CANCELLED');
    const saved = parse(capsule), current = await binding(saved.project, signal);
    check(same(current, saved.binding) && !signal?.aborted, 'VERSION_UNAVAILABLE');
    return { protocol: 'chain-a-exact-preview@1', capsuleSHA256: sha(capsule),
      bindingSHA256: hash(current), binding: current, importedAuthority: false };
  }
  async function create(project, signal) {
    const { study } = await inspect(project, signal);
    const before = observeRuntime(true);
    check(!signal?.aborted, 'CANCELLED');
    const fresh = await runDeclaredChainA({ capture: study.capture, selectedCID: study.selection.cid }, signal);
    const capsule = await seal(fresh.project, signal);
    check(same(before, parse(capsule).binding.runtime) && !signal?.aborted, 'VERSION_CHANGED_DURING_RUN');
    return { project: fresh.project, capsule, sourceCaptureTrust: fresh.sourceCaptureTrust };
  }
  async function recalculate(capsule, preview, signal) {
    const current = await prepare(capsule, signal);
    check(same(current, preview), 'PREVIEW_CHANGED');
    const saved = parse(capsule), old = await inspect(saved.project, signal);
    const fresh = await create(saved.project, signal), next = parse(fresh.capsule);
    check(same(saved.binding, next.binding), 'VERSION_CHANGED_DURING_RUN');
    const result = await inspect(fresh.project, signal);
    const sameValues = same(old.rows, result.rows) && same(old.study.counts, result.study.counts) &&
      same(old.study.selection, result.study.selection);
    return { ...fresh, comparison: { kind: 'chain-a-exact-recalculation@1', sameValues,
      comparison: sameValues ? 'declared-values-match' : 'result-mismatch',
      parentCapsuleSHA256: current.capsuleSHA256, freshCapsuleSHA256: sha(fresh.capsule),
      bindingSHA256: current.bindingSHA256, originalRows: old.rows, freshRows: result.rows,
      importedAuthority: false, scientificQualification: false } };
  }
  return { create, prepare, recalculate };
}
