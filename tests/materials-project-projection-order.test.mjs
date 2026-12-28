import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { inspectProjectionOrderPair } from '../packages/sdk/src/materials-project-band-pair.mjs';
import { inspectProjectionOrder } from '../packages/sdk/src/materials-project-projection-order.mjs';

const example = new URL('../examples/materials-project-band-custody-synthetic/', import.meta.url);
const receipt = new URL('receipt.json', example);
const slice = readFileSync(new URL('slice.json', example), 'utf8');
const input = () => ({ ...JSON.parse(readFileSync(receipt, 'utf8')), sourceText:slice });
const repin = (request, edit) => {
  const data = JSON.parse(request.sourceText);
  edit(data);
  request.sourceText = JSON.stringify(data);
  request.expected.exportSHA256 = createHash('sha256').update(request.sourceText).digest('hex');
};
const report = orderCheck => ({
  orderCheck, sourceVerified:false, rightsVerified:false, modelAdmissionCount:0
});

test('command exposes the axis decision without publishing coordinates or weights', () => {
  const cli = fileURLToPath(new URL('../apps/headless/commands/materials-project-bands.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [cli,'check-order',fileURLToPath(receipt)], {
    input:slice, encoding:'utf8', timeout:5000
  });
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), report('transpose-distinguished'));
});

test('a saved diagonal agrees before and after transpose, a distinguishing witness rejects the swap', async () => {
  const request = input();
  const second = request.expected.sourceChecks[1];
  request.expected.sourceChecks[1] = {...second, orbital:'px',orbitalIndex:1,sourceOrbitalIndex:3,rawValue:0.9};
  assert.deepEqual(await inspectProjectionOrder(request), report('ambiguous-square'));
  repin(request, data => { data.projections[1][0][0] = [[0.2,0.1],[0.8,0.9]]; });
  assert.deepEqual(await inspectProjectionOrder(request), report('ambiguous-square'));
  request.expected.sourceChecks[1] = second;
  await assert.rejects(inspectProjectionOrder(request), {code:'STALE_SELECTION'});
});

test('missing comparisons and energy-only data remain distinct from unequal axes', async () => {
  const request = input();
  repin(request, data => {
    data.siteIds.push('c');
    data.sourceIndices.sites.push(12);
    for (const row of data.projections[1][0][0]) row.push(0);
  });
  assert.deepEqual(await inspectProjectionOrder(request), report('distinct-axis-lengths'));
  delete request.expected.sourceChecks;
  assert.deepEqual(await inspectProjectionOrder(request), report('missing-source-checks'));
  repin(request, data => {
    data.orbitals = data.projections = data.sourceIndices.orbitals = null;
    delete data.projectorDefinition;
  });
  delete request.expected.projectorDefinition;
  request.selection.siteId = request.selection.orbital = null;
  assert.deepEqual(await inspectProjectionOrder(request), report('energy-only'));
});

test('the diagnostic snapshots the slice before asynchronous digest work', async () => {
  const request = input();
  const inspection = inspectProjectionOrder(request);
  request.sourceText = '{}';
  assert.deepEqual(await inspection, report('transpose-distinguished'));
  await assert.rejects(inspectProjectionOrder(request, AbortSignal.abort()), {code:'CANCELLED'});
});

test('both phases bind their own witnesses before either digest and omit private fields', async () => {
  const first = input(), second = input();
  second.expected = JSON.parse(readFileSync(new URL('receipt-diagonal-only.json',example),'utf8')).expected;
  const task = inspectProjectionOrderPair([first,second]);
  second.expected.sourceChecks = [];
  first.sourceText = '{}';
  const success = order => ({ status:'inspected', value:report(order) });
  assert.deepEqual(await task,{phases:[success('transpose-distinguished'),success('ambiguous-square')]});
  for (const reverse of [false,true]) {
    const phases=[input(),first];
    const wanted=[success('transpose-distinguished'),{status:'unavailable',code:'STALE_SELECTION'}];
    if (reverse) { phases.reverse(); wanted.reverse(); }
    assert.deepEqual(await inspectProjectionOrderPair(phases),{phases:wanted});
  }
  const abort={status:'unavailable',code:'CANCELLED'};
  assert.deepEqual(await inspectProjectionOrderPair([input(),input()],AbortSignal.abort('sensitive-reason')),
    {phases:[abort,abort]});
});

test('two local receipts report only the diagnostic, even when a private sibling fails', t => {
  const dir = mkdtempSync(join(tmpdir(),'band-pair-order-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const cli = fileURLToPath(new URL('../apps/headless/commands/materials-project-bands.mjs',import.meta.url));
  const file = name => fileURLToPath(new URL(name,example));
  const pair = name => [file(name),file('slice.json')];
  const good = pair('receipt.json'), diagonal = pair('receipt-diagonal-only.json');
  const run = args => spawnSync(process.execPath,[cli,...args],{encoding:'utf8',timeout:5000});
  const checked = order => ({status:'inspected',value:report(order)});
  const summary = run(['check-order-pair',...good,...diagonal]);
  assert.equal(summary.status,0,summary.stderr);
  assert.deepEqual(JSON.parse(summary.stdout),{phases:[checked('transpose-distinguished'),checked('ambiguous-square')]});
  const broken = join(dir,'unpublished-task.json');
  writeFileSync(broken,'{"private":"local-owner-sentinel"}',{flag:'wx'});
  for(const index of [0,1]){
    const paths=[good,good],outs=[checked('transpose-distinguished'),checked('transpose-distinguished')];
    paths[index]=[broken,good[1]];
    outs[index]={status:'unavailable',code:'VALIDATION_FAILED'};
    const outcome=run(['check-order-pair',...paths.flat()]);
    assert.equal(outcome.status,0);
    assert.equal(outcome.stderr,'');
    assert.deepEqual(JSON.parse(outcome.stdout),{phases:outs});
  }
  const wrongMode=run(['inspect-pair',good[0],good[1],diagonal[0],'check-order-pair']);
  assert.equal(wrongMode.status,1);
  assert.equal(wrongMode.stdout,'');
  assert.equal(wrongMode.stderr.trim(),'BAND_SELECTION_REJECTED VALIDATION_FAILED');
});

test('errors-only pair summary hides successful sibling diagnostics and sorts unique errors', t => {
  const dir=mkdtempSync(join(tmpdir(),'band-pair-order-errors-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const cli=fileURLToPath(new URL('../apps/headless/commands/materials-project-bands.mjs',import.meta.url));
  const file=name=>fileURLToPath(new URL(name,example));
  const good=[file('receipt.json'),file('slice.json')],ambiguous=[file('receipt-diagonal-only.json'),file('slice.json')];
  const run=paths=>spawnSync(process.execPath,[cli,'check-order-pair','--errors-only',...paths],{encoding:'utf8',timeout:5000});
  const broken=join(dir,'private-sentinel.json');writeFileSync(broken,'{"private":"local-owner-sentinel"}',{flag:'wx'});
  const stale=join(dir,'changed-slice.json');writeFileSync(stale,readFileSync(good[1],'utf8')+' ',{flag:'wx'});
  for(const [bad,sibling,code] of [[[broken,good[1]],good,'VALIDATION_FAILED'],[[good[0],stale],ambiguous,'STALE_SELECTION']]) {
    const out=run([...bad,...sibling]);
    assert.equal(out.status,0,out.stderr);assert.equal(out.stderr,'');
    assert.deepEqual(JSON.parse(out.stdout),{errors:[code]});
    assert.equal(out.stdout.includes('transpose-distinguished'),false);
    assert.equal(out.stdout.includes('ambiguous-square'),false);
    assert.equal(out.stdout.includes('private-owner-sentinel'),false);
  }
  const both=run([broken,good[1],good[0],stale]);
  assert.equal(both.status,0,both.stderr);
  assert.deepEqual(JSON.parse(both.stdout),{errors:['STALE_SELECTION','VALIDATION_FAILED']});
  const empty=run([...good,...good]);
  assert.equal(empty.status,0,empty.stderr);assert.deepEqual(JSON.parse(empty.stdout),{errors:[]});
  for(const args of [
    ['inspect-pair','--errors-only',...good,...good],
    ['check-order-pair',...good,'--errors-only',...good.slice(0,1)],
    ['check-order-pair','--errors-only','--errors-only',...good,...good],
    ['inspect','--errors-only'],
    ['agent','--errors-only'],
  ]) {
    const out=spawnSync(process.execPath,[cli,...args],{encoding:'utf8',timeout:5000,input:'{"private":"sentinel"}'});
    assert.equal(out.status,1);assert.equal(out.stdout,'');
    assert.equal(out.stderr.trim(),'BAND_SELECTION_REJECTED VALIDATION_FAILED');
  }
});
