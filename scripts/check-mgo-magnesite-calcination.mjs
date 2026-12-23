import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assessMgoMagnesiteCalcinationContext } from '../packages/chains/src/mgo-magnesite-calcination-context.mjs';
import { assessNativeMgoMagnesiteCalcination } from '../packages/sdk/src/mgo-magnesite-calcination-native.mjs';
import { dispatchMgoMagnesiteCalcinationAgent } from '../packages/sdk/src/mgo-magnesite-calcination-agent.mjs';

// Hosted source-contract checks only. No solver or candidate authority is invoked.
const analog = JSON.parse(readFileSync('packages/candidates/reference/mgo-magnesite-calcination-analog.json', 'utf8'));
assert.equal(analog.source.doi, '10.14203/risetgeotam2019.v29.1016');
assert.equal(analog.source.license, 'CC BY-SA 4.0');
assert.equal(analog.observation.feed, 'MgCO3');
assert.equal(analog.observation.product, 'MgO');
assert.equal(analog.observation.coproduct, 'CO2');
assert.equal(analog.limits.gasMeasurement, null);
const context = { feedPhase: 'magnesite', feedForm: 'mixed-ore-powder', productPhase: 'periclase',
  temperatureC: 400, dwellSeconds: 1800, atmosphere: null };
const nominal = assessMgoMagnesiteCalcinationContext(context);
assert.equal(nominal.source.citation, analog.source.citation);
assert.equal(nominal.source.licenseUrl, 'https://creativecommons.org/licenses/by-sa/4.0/');
assert.equal(nominal.source.adaptation, analog.source.adaptation);
assert.deepEqual(assessNativeMgoMagnesiteCalcination(context), nominal);
const command = { protocolVersion: 1, requestId: 'analog:context', method: 'materials.mgoMagnesiteCalcination.context', arguments: [context] };
const response = JSON.parse(dispatchMgoMagnesiteCalcinationAgent(JSON.stringify(command)));
assert.equal(response.ok, true);
assert.deepEqual(response.value, nominal);
const cancelled = new AbortController(); cancelled.abort();
assert.throws(() => assessNativeMgoMagnesiteCalcination(context, cancelled.signal), { code: 'CANCELLED' });
assert.equal(JSON.parse(dispatchMgoMagnesiteCalcinationAgent(JSON.stringify(command), cancelled.signal)).error.code, 'CANCELLED');
assert.equal(JSON.parse(dispatchMgoMagnesiteCalcinationAgent(JSON.stringify({ ...command, arguments: [] }))).error.code, 'VALIDATION_FAILED');
assert.equal(nominal.status, 'nominal-source-context-only');
assert.deepEqual(nominal.mismatches, []);
for (const key of ['candidateParent', 'acceptedYield', 'quantitativePhasePurity']) assert.equal(nominal[key], null);
for (const key of ['candidateAdmission', 'physicalQualification']) assert.equal(nominal[key], false);
for (const [key, value] of Object.entries({ feedPhase: 'dolomite', feedForm: 'pure-powder', productPhase: 'dense-ceramic',
  temperatureC: 500, dwellSeconds: 3600, atmosphere: 'air' })) {
  const result = assessMgoMagnesiteCalcinationContext({ ...context, [key]: value });
  assert.equal(result.status, 'context-not-established');
  assert.deepEqual(result.mismatches, [key]);
}
assert.throws(() => assessMgoMagnesiteCalcinationContext({ ...context, temperatureC: NaN }), TypeError);
assert.throws(() => assessMgoMagnesiteCalcinationContext({ ...context, candidateParent: 'invented' }), TypeError);
console.log('MGO_MAGNESITE_ANALOG_CONTEXT_PASSED');
