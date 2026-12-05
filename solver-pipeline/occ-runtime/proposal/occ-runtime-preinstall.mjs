import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertOccRuntimePolicy } from './occ-runtime-policy.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const result = assertOccRuntimePolicy({ expectedCwd: path.join(root, 'solver-pipeline/occ-runtime') });
assert.equal(result.isolated, path.resolve('.'));
console.log(JSON.stringify({ state: 'preinstall-authorized', node: process.version,
  npm: '11.19.1', manifestSha256: result.manifestSha256,
  lockSha256: result.descriptor.approvedLock.sha256, rootLockUnchanged: true,
  hooksDisabled: process.env.NPM_CONFIG_IGNORE_SCRIPTS === 'true' }, null, 2));
