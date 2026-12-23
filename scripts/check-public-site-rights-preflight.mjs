import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// The existing Molstar source pin proves byte identity, but explicitly
// declines to establish license applicability. No public-profile acquisition
// may proceed until a separately reviewed exact-module rights record exists.
export function checkPublicSiteRightsPreflight(root = process.cwd()) {
  const bytes = Buffer.from(readFileSync(path.join(root, 'scripts/molstar-tmalign-module-pins.json'), 'utf8').replaceAll('\r\n', '\n'));
  const hash = createHash('sha256').update(bytes).digest('hex');
  assert.equal(bytes.length, 3131);
  assert.equal(hash, '10fcf34a06dcd77d2a8c7dbc24924b5d88310d21c83682c1aee13e5d9d3068ed');
  const pins = JSON.parse(bytes);
  assert.equal(pins.package.name, 'molstar');
  assert.equal(pins.package.version, '5.13.0');
  assert.ok(pins.licenseApplicabilityClosed === true,
    'Public full-site profile held: Molstar 5.13.0 exact-module license applicability remains unreviewed');
}
