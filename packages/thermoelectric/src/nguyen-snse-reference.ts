import { nguyenSnSeCurveInputs, nguyenSnSeSourceSnapshot, nguyenSnSeSourceSnapshotJson, nguyenSnSeSourceSnapshotSha256 } from '../../data/src/te-nguyen-snse-reference.mjs';
import { calculateMatchedThermoelectric } from './derive.ts';
import { NativeThermoelectricAuthority } from './curves.ts';

const SNAPSHOT_SHA256 = "20b88960df1f3c901c000404eba6634e99026851840679719e0d916b28bd9c0c";
const CURVE_SHA256 = Object.freeze(["339ca022f8728e8e79649fc7a72445808fd8c71cfee624db60e17b6002025b13","74381e77e95e8391b699131623d79fd2d7f63c6f6161146522b3b68c1dd47c70","cea0596b823d91331935fecbabc03bba5aa6e68e8cc493b7b102fe40b820e665"]);
async function sha256(text: string): Promise<string> {
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi?.subtle || typeof TextEncoder === 'undefined') throw new Error('Web Crypto SHA-256 is unavailable.');
  const digest = await cryptoApi.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

/** Source-class exact-knot reference. Unknown thermal boundary prevents ZT admission. */
export async function calculateNguyenSnSeReference() {
  if (nguyenSnSeSourceSnapshotSha256 !== SNAPSHOT_SHA256 || await sha256(nguyenSnSeSourceSnapshotJson) !== SNAPSHOT_SHA256) throw new Error('The source snapshot did not match its reviewed pin.');
  if (nguyenSnSeCurveInputs.length !== CURVE_SHA256.length) throw new Error('The source curve set is incomplete.');
  const texts = nguyenSnSeCurveInputs.map(input => JSON.stringify(input));
  for (let index = 0; index < texts.length; index++) if (await sha256(texts[index]) !== CURVE_SHA256[index]) throw new Error('A source curve did not match its reviewed pin.');
  const authority = new NativeThermoelectricAuthority(CURVE_SHA256.map(curveSHA256 => ({ curveSHA256, scope: 'source-reference' as const })), sha256);
  const tokens = [];
  for (const text of texts) tokens.push(await authority.admit(text));
  const results = nguyenSnSeCurveInputs[0].samples.map(point => ({ temperatureK: point.temperature, calculation: calculateMatchedThermoelectric(authority, tokens, { temperature: { value: point.temperature, unit: 'K' } }) }));
  return Object.freeze({ sourceSnapshot: nguyenSnSeSourceSnapshot, sourceSnapshotSHA256: SNAPSHOT_SHA256, curveSHA256: CURVE_SHA256, results: Object.freeze(results), scope: 'source-reference-only' as const, scientificAdmission: false as const });
}
