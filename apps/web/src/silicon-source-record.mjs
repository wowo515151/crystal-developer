import source from '../../../solar-reference/schinke-2015-silicon-alpha-table-i.json' with { type: 'json' };
import blochLead from '../../../solar-reference/gamble-2015-silicon-cbm-bloch-source-lead.json' with { type: 'json' };

/** Read-only inspection of the retained article table. No model input is constructed. */
function invalid() {
  throw new Error('The retained silicon reference is unavailable.');
}
function keys(value, expected) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  const actual = Object.keys(value);
  if (actual.length !== expected.length || expected.some(key => !Object.hasOwn(value, key))) invalid();
}
function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

/** Check the fixed source contract without converting any reported values. */
export function inspectSiliconSourceRecord(value) {
  keys(value, ['schema', 'id', 'state', 'source', 'context', 'samples', 'limitations']);
  if (value.schema !== 1 || value.id !== 'schinke-2015-crystalline-silicon-table-i' ||
      value.state !== 'source-reference-candidate') invalid();
  keys(value.source, ['title', 'authors', 'year', 'citation', 'doi', 'url', 'license', 'licenseUrl',
    'location', 'transcriptionDate', 'changes', 'copyright']);
  if (value.source.doi !== '10.1063/1.4923379' || value.source.year !== 2015 ||
      value.source.license !== 'CC BY 3.0 Unported' ||
      value.source.licenseUrl !== 'https://creativecommons.org/licenses/by/3.0/' ||
      value.source.location !== 'Appendix A, Table I' ||
      !Array.isArray(value.source.authors) || !value.source.authors.length ||
      value.source.authors.some(author => typeof author !== 'string' || !author.length) ||
      ['title', 'citation', 'url', 'transcriptionDate', 'changes', 'copyright'].some(key =>
        typeof value.source[key] !== 'string' || !value.source[key].length)) invalid();
  keys(value.context, ['material', 'temperatureK', 'response', 'direction', 'measurement', 'alphaUnit',
    'wavelengthUnit', 'uncertaintyUnit', 'uncertaintyMeaning', 'thickness', 'doping',
    'uncertaintyCovariance', 'fundamentalGapEV', 'directAllowedGapEV']);
  if (value.context.material !== 'Crystalline silicon' || value.context.temperatureK !== 295 ||
      value.context.alphaUnit !== 'cm^-1' || value.context.wavelengthUnit !== 'nm' ||
      value.context.uncertaintyUnit !== '%' ||
      value.context.uncertaintyMeaning !== 'Relative expanded uncertainty, coverage factor k=2' ||
      ['thickness', 'doping', 'uncertaintyCovariance', 'fundamentalGapEV', 'directAllowedGapEV']
        .some(key => value.context[key] !== null) ||
      ['response', 'direction', 'measurement'].some(key => typeof value.context[key] !== 'string' || !value.context[key].length)) invalid();
  if (!Array.isArray(value.limitations) || !value.limitations.length ||
      value.limitations.some(item => typeof item !== 'string' || !item.length)) invalid();
  if (!Array.isArray(value.samples) || value.samples.length !== 121) invalid();
  for (const [index, sample] of value.samples.entries()) {
    keys(sample, ['wavelengthNm', 'alphaCmInverse', 'relativeExpandedUncertaintyPercent']);
    if (sample.wavelengthNm !== String(250 + index * 10) ||
        typeof sample.alphaCmInverse !== 'string' || !/^[1-9]\.\d{3}e[+-]\d{1,2}$/.test(sample.alphaCmInverse) ||
        typeof sample.relativeExpandedUncertaintyPercent !== 'string' ||
        !/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(sample.relativeExpandedUncertaintyPercent)) invalid();
  }
  return freeze(structuredClone(value));
}

let retained;
export function getSiliconSourceRecord() {
  if (!retained) retained = inspectSiliconSourceRecord(source);
  return retained;
}

/** Inspect publication and ancillary-file metadata only; this does not read the listed numerical file. */
export function inspectSiliconBlochSourceLead(value) {
  keys(value, ['schema', 'id', 'state', 'source', 'scientificScope', 'limitations', 'admission']);
  if (value.schema !== 1 || value.id !== 'gamble-2015-silicon-cbm-bloch-coefficients-lead'
    || value.state !== 'source-lead-unadmitted') invalid();
  keys(value.source, ['title', 'authors', 'arxivId', 'arxivUrl', 'journalCitation', 'doi', 'ancillaryListingUrl',
    'ancillaryFileName', 'ancillaryListingSize', 'exactBytes', 'sha256', 'contentInspected', 'articleLicense',
    'articleLicenseUrl', 'ancillaryFileLicense', 'rightsClearedForDataUse', 'transcription']);
  if (value.source.title !== 'Multivalley effective mass theory simulation of donors in silicon'
    || value.source.arxivId !== '1408.3159v3' || value.source.doi !== '10.1103/PhysRevB.91.235318'
    || value.source.ancillaryFileName !== 'BlochCoeffsPZ.txt' || value.source.ancillaryListingSize !== '17.824 KB'
    || value.source.exactBytes !== null || value.source.sha256 !== null || value.source.contentInspected !== false
    || value.source.rightsClearedForDataUse !== false
    || value.source.ancillaryFileLicense !== 'not stated in the inspected ancillary listing'
    || !Array.isArray(value.source.authors) || value.source.authors.length !== 7
    || value.source.authors.some(author => typeof author !== 'string' || !author.length)
    || ['arxivUrl', 'journalCitation', 'ancillaryListingUrl', 'articleLicense', 'articleLicenseUrl', 'transcription']
      .some(field => typeof value.source[field] !== 'string' || !value.source[field].length)) invalid();
  keys(value.scientificScope, ['material', 'state', 'valleySet', 'valleyPosition', 'coefficientMeaning',
    'articleMethodLead', 'fileToMethodBinding', 'normalizationNote', 'representation']);
  if (value.scientificScope.material !== 'pure bulk silicon'
    || value.scientificScope.state !== 'conduction-band-minimum Bloch states'
    || value.scientificScope.representation !== 'complex Bloch amplitudes, not printed real-valued projections or a density table'
    || value.scientificScope.fileToMethodBinding !== 'The exact relation between the listed BlochCoeffsPZ.txt file and the article\'s selected PAW/HSE coefficient table has not been verified.'
    || ['valleySet', 'valleyPosition', 'coefficientMeaning', 'articleMethodLead', 'fileToMethodBinding', 'normalizationNote']
      .some(field => typeof value.scientificScope[field] !== 'string' || !value.scientificScope[field].length)) invalid();
  if (!Array.isArray(value.limitations) || value.limitations.length !== 5
    || value.limitations.some(item => typeof item !== 'string' || !item.length)) invalid();
  keys(value.admission, ['numericalData', 'modelInput', 'publication', 'reason']);
  if (value.admission.numericalData !== false || value.admission.modelInput !== false
    || value.admission.publication !== false || typeof value.admission.reason !== 'string' || !value.admission.reason.length) invalid();
  return freeze(structuredClone(value));
}

let retainedBlochLead;
export function getSiliconBlochSourceLead() {
  if (!retainedBlochLead) retainedBlochLead = inspectSiliconBlochSourceLead(blochLead);
  return retainedBlochLead;
}
