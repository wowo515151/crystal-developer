import source from '../../../solar-reference/schinke-2015-silicon-alpha-table-i.json' with { type: 'json' };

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
