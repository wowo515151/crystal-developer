import { zhouSnSeElectricalCurveInputs, zhouSnSeSourceSnapshot, zhouSnSeSourceSnapshotJson, zhouSnSeSourceSnapshotSha256 } from '../../data/src/te-zhou-snse-reference.mjs';
import { calculateMatchedThermoelectric } from './derive.ts';
import { NativeThermoelectricAuthority } from './curves.ts';

const SNAPSHOT_SHA256 = '4dbbb1e2f9157bc793c49dbd0af265427e67f03c0dc2d89651974892db3449f3';
const CURVE_SHA256 = Object.freeze([
  '984908758823e4d221a9847e7f41449966cc1fcd0f4f154afc6b7bc594911ab3',
  '883c00fb734b117f0935d02a2ad9e370d68d5c38a0fdb899c5ce7bf734a52a26',
]);

async function sha256(text: string): Promise<string> {
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi?.subtle || typeof TextEncoder === 'undefined') throw new Error('Web Crypto SHA-256 is unavailable.');
  const digest = await cryptoApi.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

/** Calculate only at the reviewed electrical knots. The independent thermal observation is excluded. */
export async function calculateZhouSnSeElectricalReference() {
  if (zhouSnSeSourceSnapshotSha256 !== SNAPSHOT_SHA256 || await sha256(zhouSnSeSourceSnapshotJson) !== SNAPSHOT_SHA256) {
    throw new Error('The curated thermoelectric source snapshot did not match its reviewed pin.');
  }
  if (zhouSnSeElectricalCurveInputs.length !== CURVE_SHA256.length) throw new Error('The reviewed electrical curve set is incomplete.');
  const texts = zhouSnSeElectricalCurveInputs.map(input => JSON.stringify(input));
  for (let index = 0; index < texts.length; index++) {
    if (await sha256(texts[index]) !== CURVE_SHA256[index]) throw new Error('A source curve did not match its reviewed pin.');
  }
  const authority = new NativeThermoelectricAuthority(
    CURVE_SHA256.map(curveSHA256 => ({ curveSHA256, scope: 'source-reference' as const })), sha256);
  const tokens = [];
  for (const text of texts) tokens.push(await authority.admit(text));
  const results = zhouSnSeElectricalCurveInputs[0].samples.map(point => ({
    temperatureK: point.temperature,
    calculation: calculateMatchedThermoelectric(authority, tokens, { temperature: { value: point.temperature, unit: 'K' } }),
  }));
  return Object.freeze({
    sourceSnapshot: zhouSnSeSourceSnapshot, sourceSnapshotSHA256: SNAPSHOT_SHA256,
    curveSHA256: CURVE_SHA256, results: Object.freeze(results),
    scope: 'source-reference-only' as const, scientificAdmission: false as const,
  });
}
