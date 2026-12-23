import { appendFileSync } from 'node:fs';
const names = new Map([["historical inventory and reviewed successor fingerprints match their declared sources","N01"],["typed projection and maintained histogram retain source, mapping and immutable output","N02"],["failed branch skips its dependent while independent output survives","N03"],["preflight rejects cycles, missing ports, incompatible edges, 2D, tampering and limits","N04"],["chain cancellation withholds in-flight results and retains completed independent artifacts","N05"],["caller cancellation removes queued chain work","N06"],["whole-run deadline cancels queued chain work before the per-node deadline","N07"],["per-node timeout skips dependents while the whole-run budget remains available","N08"],["current component inventory and historical bundles remain distinct","G01"],["actual histograms join as source-bound references and reopen inertly","G02"],["single-binding Chain A keeps its native result and receipt semantics","G03"],["failed branch skips join and retains independent evidence","G04"],["preflight rejects malformed ports, cycles, unsafe data and wrong meanings before scheduling","G05"],["inputs are captured before asynchronous validation and byte/depth limits withhold artifacts","G06"],["timed-out callback retains its run slot until settlement and global capacity stays bounded","G07"],["cancellation returns withheld outcomes while native callback still owns its slot","G08"],["native settlement acknowledges queued cancellation and trusted stop completion","G09"]]);
const codes = new Set();
const operators = new Set(['strictEqual','notStrictEqual','deepStrictEqual','notDeepStrictEqual','ok','throws','rejects','doesNotReject']);
const errors = new Set(['ERR_ASSERTION','VALIDATION_FAILED','CANCELLED','TIMED_OUT','RESOURCE_LIMIT','ERR_MODULE_NOT_FOUND']);
export default async function* report(source) {
  for await (const event of source) {
    if (event.type !== 'test:fail') continue;
    const id = names.get(event.data.name);
    if (!id) { codes.add('FILE_OTHER'); continue; }
    const outer = event.data.details?.error;
    const error = outer?.cause ?? outer;
    const code = errors.has(error?.code) ? error.code : 'OTHER';
    const operator = operators.has(error?.operator) ? error.operator : 'NONE';
    codes.add(id + '-' + code + '-' + operator);
  }
  const result = [...codes].sort().join('_') || 'PASS';
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'codes=' + result + '\n');
  yield 'Bounded diagnostic: ' + result + '\n';
}
