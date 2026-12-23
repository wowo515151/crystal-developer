import assert from 'node:assert/strict';
import { inspectZhouSnSeThermalJoin } from '../packages/thermoelectric/src/zhou-snse-thermal-join-check.ts';

const result = await inspectZhouSnSeThermalJoin();
assert.equal(result.conditions.sourceClass, 'same-declared-class');
assert.equal(result.conditions.physicalSpecimen, 'not-established');
assert.equal(result.conditions.thermalBoundary, 'unknown');
assert.equal(result.exactCommonTemperatureCount, 0);
assert.deepEqual(result.reasons, ['PHYSICAL_SPECIMEN_JOIN_NOT_ESTABLISHED','THERMAL_BOUNDARY_NOT_ESTABLISHED','NO_COMMON_EXACT_TEMPERATURE']);
assert.equal(result.zt, null);
assert.equal(result.scientificAdmission, false);
console.log(JSON.stringify(result));
