import { prepareSchinkeSiliconReference } from '../../../packages/solar/src/schinke-silicon-reference.ts';
import { sampleSpectrum } from '../../../packages/spectra/src/series.ts';
import { photovoltaicComparisonBoundary } from '../../../packages/applications/src/photovoltaic-comparison-boundary.mjs';

/** Inspect one retained source knot under an explicit wavelength interpretation. */
export async function inspectSchinkeKnot(bytes, wavelengthText, assumption) {
  if (typeof wavelengthText !== 'string' || !/^[1-9]\d{0,5}(?:\.\d{1,8})?$/.test(wavelengthText)) {
    throw Object.assign(new Error('Enter a positive decimal wavelength in nm.'), { code: 'VALIDATION_FAILED' });
  }
  const reference = await prepareSchinkeSiliconReference(bytes, assumption);
  const sample = sampleSpectrum(reference.spectrum, { axis: 'nm', x: Number(wavelengthText) });
  const sourceSample = sample.status === 'known' ? reference.sourceSamples[sample.sourceIndices[0]] : null;
  return {
    sample, sourceSample, source: reference.source, sourceContext: reference.sourceContext,
    sourceLimitations: reference.sourceLimitations, wavelengthAssumption: reference.wavelengthAssumption,
    sourceWavelengthMedium: reference.sourceWavelengthMedium,
    physicalSpecimenIdentity: reference.physicalSpecimenIdentity, thicknessM: reference.thicknessM,
    doping: reference.doping, fundamentalGapEV: reference.fundamentalGapEV,
    directAllowedGapEV: reference.directAllowedGapEV, uncertaintyCovariance: reference.uncertaintyCovariance,
    scientificAdmission: reference.scientificAdmission, slmeValidated: reference.slmeValidated, cellValidated: reference.cellValidated,
    comparisonBoundary: photovoltaicComparisonBoundary, comparisonScope: 'source-input-only',
    costEvaluation: 'not-provided', modeledPower: 'not-provided',
  };
}
