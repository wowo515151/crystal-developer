import assert from 'node:assert/strict';
import fs from 'node:fs';
import { inspectDeclaredBandRows, inspectDeclaredSpinorProjection } from '../packages/data/src/retained-cell-correspondence.ts';

const retained = { id: 'retained:test-si', periodic: [true,true,true], lattice: { vectors: [[4,0,0],[0,4,0],[0,0,4]] },
  sites: [{ id: 'site:si:1', fractional: [0,0,0], species: [{ element: 'Si', occupancy: 1 }] }],
  provenance: { sources: [{ originalRecord: 'source:test-si' }] } };
const externalCell = { structureId: retained.id, sourceRecord: 'source:test-si', periodic: [true,true,true],
  lattice: { unit: 'angstrom', convention: 'row_vectors', vectors: [[4,0,0],[0,4,0],[0,0,4]] },
  sites: [{ id: 'site:si:1', element: 'Si', fractional: [0,0,0] }] };
const assignments = [
  { orbitalIndex: 1, siteId: 'site:si:1', externalSite: 1, label: 's', evidence: 'user declared' },
  { orbitalIndex: 2, siteId: 'site:si:1', externalSite: 1, label: 'px', evidence: 'user declared' }
];
const pin = { structureSHA256: 'a'.repeat(64), pack: { id: 'pack:test', version: '1', manifestSHA256: 'b'.repeat(64) } };
const old = inspectDeclaredBandRows(retained, pin, externalCell, assignments);
const fixture = JSON.parse(fs.readFileSync(new URL('../apps/web/owned-workbench/fixtures/retained-spinor-projection-v2.json', import.meta.url), 'utf8'));
const projection = { ...fixture.projection, binding: old.binding };
const result = inspectDeclaredSpinorProjection(retained, pin, externalCell, assignments, projection);
assert.equal(result.status, 'supplied-unverified');
assert.ok(Math.abs(result.entries[0].omittedWeight - 0.3) < 1e-12);
assert.equal(result.entries[0].spin, undefined);
assert.deepEqual(result.groups[0].fractions, [1.2, 0.2]);
assert.equal(result.groups[0].total, 1.4);
assert.ok(Math.abs(result.groups[0].omittedWeight - 0.6) < 1e-12);
assert.equal(result.groups[0].perBandGaugeInvariant, false);
assert.equal(result.modelAdmissionCount, 0);

const rejected = (patch, code = 'VALIDATION_FAILED') => assert.throws(() => inspectDeclaredSpinorProjection(retained, pin,
  externalCell, assignments, { ...projection, ...patch }), error => error.code === code);
rejected({ rows: [projection.rows[0], { ...projection.rows[1], band: 4 }] });
rejected({ rows: [projection.rows[0]] });
rejected({ rows: [{ ...projection.rows[0], fractions: [0.9, 0.2] }] });
rejected({ rows: [{ ...projection.rows[0], fractions: [0.6] }] });
rejected({ rows: [{ ...projection.rows[0], k: [0,0] }] });
assert.equal(inspectDeclaredSpinorProjection(retained, pin, externalCell, assignments,
  { ...projection, projectionSemantics: 'overlapping' }).reason, 'nonexclusive-projections-unsupported');
assert.equal(inspectDeclaredSpinorProjection(retained, pin, externalCell, assignments,
  { ...projection, spinRepresentation: 'up-down' }).reason, 'unsupported-spin-representation');
assert.equal(inspectDeclaredSpinorProjection(retained, pin, externalCell, assignments,
  { ...projection, projectionSemantics: 'mystery' }).reason, 'unknown-projection-semantics');
assert.equal(inspectDeclaredSpinorProjection(retained, pin, externalCell, assignments,
  { ...projection, convention: 'unknown@9' }).reason, 'unknown-projection-convention');
assert.equal(old.schema, 'declared-projected-bands@1');
console.log('retained spinor projection: 1 positive, 9 negative, v1 stable');
