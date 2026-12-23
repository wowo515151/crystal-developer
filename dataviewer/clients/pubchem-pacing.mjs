import { pacedProviderFetch } from './provider-pacing.mjs';

export function pacedPubChemFetch(fetchImpl = globalThis.fetch) {
  return pacedProviderFetch('pubchem', fetchImpl);
}
