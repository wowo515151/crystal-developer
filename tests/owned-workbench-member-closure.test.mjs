import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ownedWorkbenchMemberDefinitions, ownedWorkbenchMemberPaths } from '../scripts/owned-workbench-member-closure.mjs';

const entry = path => ({ path, sha256:'a'.repeat(64) });
function manifest() {
  return { version:1, modules:[entry('packages/chains/src/example.ts')], assets:[], browserWorkers:[], notices:[],
    entry:entry('apps/web/owned-workbench/entry.mjs'), html:entry('apps/web/owned-workbench/index.html'),
    style:entry('apps/web/owned-workbench/style.css'), standaloneChainB:{html:entry('apps/web/chain-b/index.html')} };
}

test('includes the object-form standalone Chain B page in the pinned closure', () => {
  const value = manifest();
  const paths = ownedWorkbenchMemberPaths(value);
  assert(paths.includes('apps/web/chain-b/index.html'));
  assert.equal(ownedWorkbenchMemberDefinitions(value).find(item => item.path === 'apps/web/chain-b/index.html').sha256, 'a'.repeat(64));
});

test('rejects missing, malformed and duplicate standalone members', () => {
  const missing = manifest(); missing.standaloneChainB = {};
  assert.throws(() => ownedWorkbenchMemberPaths(missing), /WORKBENCH_STANDALONE_CHAIN_B_HTML/);
  const malformed = manifest(); malformed.standaloneChainB.html.path = '../chain-b/index.html';
  assert.throws(() => ownedWorkbenchMemberDefinitions(malformed), /WORKBENCH_MEMBER_PATH/);
  const duplicate = manifest(); duplicate.modules.push(entry('apps/web/chain-b/index.html'));
  assert.throws(() => ownedWorkbenchMemberPaths(duplicate), /WORKBENCH_MEMBER_MALFORMED_OR_DUPLICATE/);
});
