import { NativeSolarAuthority, type SolarApproval, type SolarHashText } from './illumination.ts';

/** Native source-reference adoption only. No model, SLME validation or public API. */
export const laspAM0SourcePins = Object.freeze({
  bundleSHA256: 'f64bb0108b8de491fa61c995f3d34d36d22a4fe0380f83fce0d644c0e0756776',
  sourceSHA256: 'e63693db630363c0263847154a6aec4c3828d94ac13605dab27949de58f19bc1',
  rightsSHA256: 'ad8bbdb47e456ae3eda016e98e1e06cab19aaacae13e6d491a7ae83390786195',
  policySHA256: 'bae9c7514ba469a98bdfaaf12e21369c369e03eafd0580d4ce495f1201fce2b1',
  scope: 'source-reference' as const,
});
export const laspAM0SourceIdentity = Object.freeze({
  bundleBytes: 215973, sourceCSVBytes: 10305808, sourceRows: 199885,
  dataset: 'TSIS-1 HSRS Full Spectrum Extension v2', version: 'c2022-11-30', illumination: 'extraterrestrial-AM0',
  workflowRunId: '46683374225', sourceCommit: '6052c9262f4d5e1cf5b4f8736676da6462393a9a',
  archiveSHA256: 'b33b4de3197115e6f34e375f8c17c0004a3ac0ee5d8d1b66f366a8c6a2fbba47',
  scientificAdmission: false, slmeValidated: false, publicAvailability: 'unavailable',
});
/** The cryptographic callback is native-owned. JSON supplies neither approval nor hash service. */
export async function admitLaspAM0SourceReference(exactBundleText: string, hashText: SolarHashText) {
  const approval: SolarApproval = laspAM0SourcePins;
  const authority = new NativeSolarAuthority([approval], hashText);
  const token = await authority.admit(exactBundleText);
  return Object.freeze({ authority, token });
}
