import { parseJSON } from '../../imports/src/json.js';
import { fail } from '../../spectra/src/constants.js';
import { frozen, normalizeSpectrum } from '../../spectra/src/series.js';

/** Retained Table I transcription. This pin identifies bytes, not scientific truth. */
export const schinkeSiliconTablePin = Object.freeze({
  sha256: '389ef27141199f7309882ae6838bc2ea5f19399d62e166a57006fa78e823ebd6',
  bytes: 18070,
  gitBlob: 'ac23d95aabd3898acfe8056a3e25e3f901a93b4b',
});

                       
                      
                                                     
                                                      
                              
                                  
                                    
                                                        
      
                                          
 

                
                                                                                               
                                                                                                          
  

/** Create a conditional spectral input from the exact retained source bytes.
 * The source does not specify wavelength medium. The caller must explicitly
 * choose the vacuum interpretation required by the native spectral API.
 */
export async function prepareSchinkeSiliconReference(
  input            , wavelengthAssumption                              ,
) {
  if (wavelengthAssumption !== 'treat-source-nm-as-vacuum') fail('schinke.wavelengthAssumption', 'UNSUPPORTED_CAPABILITY');
  if (!(input instanceof Uint8Array) || input.byteLength !== schinkeSiliconTablePin.bytes) fail('schinke.bytes');
  const runtime = globalThis                      ;
  if (!runtime.crypto?.subtle || !runtime.TextDecoder) fail('schinke.webCrypto', 'UNSUPPORTED_CAPABILITY');
  // Snapshot before awaiting the digest so caller mutation cannot change the parsed bytes.
  const bytes = new Uint8Array(input);
  const digest = new Uint8Array(await runtime.crypto.subtle.digest('SHA-256', bytes.buffer));
  const hash = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
  if (hash !== schinkeSiliconTablePin.sha256) fail('schinke.integrity');
  // The exact pinned UTF-8 record is the only admitted input to this conversion.
  const record = parseJSON(new runtime.TextDecoder('utf-8', { fatal: true }).decode(bytes))               ;
  const spectrum = normalizeSpectrum({
    schemaVersion: 1, id: record.id + ':conditional-vacuum', quantity: 'absorption',
    axis: 'nm', wavelength: 'vacuum', unit: '1/cm',
    samples: record.samples.map(row => ({ x: Number(row.wavelengthNm), y: Number(row.alphaCmInverse) })),
    interpolation: { kind: 'none', maxGap: null },
    context: { orientation: 'isotropic crystalline silicon', temperatureK: 295,
      collection: 'not-applicable', subGap: 'as-sampled-no-extension' },
    source: { id: record.id + ':conditional-vacuum', version: '2015-appendix-a-table-i',
      sha256: hash, origin: 'declared-source' },
  });
  return frozen({ spectrum, source: record.source, sourceContext: record.context,
    sourceSamples: record.samples, sourceLimitations: record.limitations,
    sourceWavelengthMedium: null, wavelengthAssumption,
    physicalSpecimenIdentity: null, thicknessM: null, doping: null,
    fundamentalGapEV: null, directAllowedGapEV: null, uncertaintyCovariance: null,
    scope: 'conditional-source-input-only'         ,
    scientificAdmission: false         , slmeValidated: false         , cellValidated: false         ,
  });
}
