import { inspectJson } from '../../contracts/src/json.ts';
import { canonical } from '../../imports/src/json.ts';
import { prepareSchinkeSiliconReference, schinkeSiliconTablePin } from '../../solar/src/schinke-silicon-reference.ts';
import { admitLaspAM0SourceReference, laspAM0SourcePins } from '../../solar/src/lasp-am0-reference.ts';
import { calculateSLME } from '../../solar/src/slme.ts';
import { normalizeSpectrum } from '../../spectra/src/series.ts';
import { sha256Text } from './sha256.ts';

function fail(code = 'VALIDATION_FAILED'): never { throw Object.assign(Error('Conditional silicon screening unavailable.'), { code }); }

/** A deliberately finite-band screening scenario, not a device or material qualification.
 * Source wavelengths are explicitly interpreted as vacuum and linearly interpolated in nm.
 * The caller selects thickness only. Gaps are declared scenario assumptions, not source measurements.
 */
export async function screenSiliconAM0Finite(alphaBytes: Uint8Array, solarText: string, request: unknown, signal?: AbortSignal) {
  if (signal?.aborted) fail('CANCELLED');
  inspectJson(request, { maxBytes: 256, maxDepth: 3, maxNodes: 4 });
  if (!request || typeof request !== 'object' || Array.isArray(request) || Object.keys(request).length !== 1 || !Object.hasOwn(request, 'thicknessM')) fail();
  const thicknessM = (request as { thicknessM: number }).thicknessM;
  if (!Number.isFinite(thicknessM) || thicknessM < 1e-9 || thicknessM > .01) fail();
  const [alpha, solar] = await Promise.all([
    prepareSchinkeSiliconReference(alphaBytes, 'treat-source-nm-as-vacuum'), admitLaspAM0SourceReference(solarText, sha256Text),
  ]);
  if (signal?.aborted) fail('CANCELLED');
  const illumination = solar.authority.reference(solar.token), original = alpha.spectrum;
  const make = async (content: object, sourceId: string, version: string) => normalizeSpectrum({ ...content,
    source: { id: sourceId, version, sha256: await sha256Text(canonical(content)), origin: 'declared-source' } });
  const absorption = await make({ schemaVersion: 1, id: 'schinke-2015-linear-vacuum-assumption', quantity: 'absorption',
    axis: 'nm', wavelength: 'vacuum', unit: '1/m', samples: original.samples.map(p => ({ x: p.x, y: p.y })),
    interpolation: { kind: 'linear', maxGap: 10 }, context: original.context },
    'schinke-2015-table-i-derived-linear', 'vacuum-assumption-linear-nm-v1');
  const reference = await make({ schemaVersion: 1, id: 'lasp-am0-250.5-1449.5', quantity: 'irradiance',
    axis: 'nm', wavelength: 'vacuum', unit: 'W/(m2*nm)',
    samples: illumination.activeSpectrum.samples.filter(p => p.x >= 250.5 && p.x <= 1449.5).map(p => ({ x: p.x, y: p.y })),
    interpolation: { kind: 'linear', maxGap: 1 }, context: illumination.activeSpectrum.context },
    'lasp-tsis1-hsrs-derived-slice', '250.5-1449.5nm-linear-v1');
  if (signal?.aborted) fail('CANCELLED');
  const result = calculateSLME(absorption, reference, { schemaVersion: 1, id: 'silicon-am0-finite', version: '1',
    fundamentalGapEV: 1.12, directAllowedGapEV: 3.4, thicknessM, temperatureK: 295,
    absorptionOrientation: 'isotropic crystalline silicon', referenceOrientation: 'extraterrestrial-AM0-reference-plane',
    opticalModel: 'ideal-double-pass-screening', subGapPolicy: 'cutoff-below-direct-allowed', thermalBandEV: { min: 3.4, max: 4.9 } });
  if (signal?.aborted) fail('CANCELLED');
  return { kind: 'conditional-silicon-am0-finite-screen' as const, result,
    source: { absorptionSHA256: schinkeSiliconTablePin.sha256, solarBundleSHA256: laspAM0SourcePins.bundleSHA256,
      solarSourceSHA256: laspAM0SourcePins.sourceSHA256, solarRightsSHA256: laspAM0SourcePins.rightsSHA256,
      solarPolicySHA256: laspAM0SourcePins.policySHA256, absorptionDerivedSHA256: absorption.source.sha256,
      solarDerivedSHA256: reference.source.sha256 },
    assumptions: { wavelength: 'source-nm-treated-as-vacuum', interpolation: 'linear-in-nm-no-extrapolation',
      gaps: 'declared-scenario-not-source-measured', solarDenominator: 'AM0 slice 250.5–1449.5 nm only',
      thermalBand: '3.4–4.9 eV only', absorption: 'Schinke et al. 2015 Table I, CC BY 3.0; normalized to 1/m and linearly interpolated',
      illumination: 'Coddington et al. 2023 TSIS-1 HSRS, CC BY 4.0; sliced to common support' },
    scientificAdmission: false as const, experimentalValidation: false as const, fullSpectrumEfficiency: false as const,
    achievedDeviceEfficiency: false as const };
}
