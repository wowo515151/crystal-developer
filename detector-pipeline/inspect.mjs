import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
export const primaryURL = 'https://www.nature.com/articles/s41467-023-40620-3';
export const primaryDOI = '10.1038/s41467-023-40620-3';
const sha = value => createHash('sha256').update(value).digest('hex');
const reject = code => { throw Object.assign(new Error(), { code }); };
function requireValue(ok, code) { if (!ok) reject(code); }
function attributes(tag) {
  const result = new Map();
  for (const match of tag.matchAll(/([A-Za-z_:][A-Za-z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    const key = match[1].toLowerCase(); requireValue(!result.has(key), 'DETECTOR_HTML_DUPLICATE_ATTRIBUTE');
    result.set(key, match[2] ?? match[3]);
  }
  return result;
}
function text(html) {
  return html.replace(/<[^>]*>/g, ' ').replace(/&#(?:x([0-9a-f]+)|([0-9]+));/gi, (_, hex, decimal) => {
    const value = Number.parseInt(hex ?? decimal, hex ? 16 : 10);
    return value >= 0 && value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff) ? String.fromCodePoint(value) : ' ';
  }).replace(/&(nbsp|thinsp|ensp|emsp|minus|amp|lt|gt|quot|apos);/g, (_, name) =>
    ({ nbsp: ' ', thinsp: ' ', ensp: ' ', emsp: ' ', minus: '-', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[name])
    .replace(/\u2212/g, '-').replace(/\s+/g, ' ').trim();
}
/** Inert bounded fact inspection; never executes HTML, scripts, equations or links.
 * This narrow expected-paragraph check is not a general HTML parser or rights adjudicator.
 */
export function inspectPrimaryHTML(bytes) {
  requireValue(bytes instanceof Uint8Array && bytes.byteLength >= 1024 && bytes.byteLength <= 4194304, 'DETECTOR_HTML_SIZE');
  let html; try { html = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { reject('DETECTOR_HTML_UTF8'); }
  requireValue(/<!doctype\s+html\b/i.test(html) && !html.includes('\0'), 'DETECTOR_HTML_DOCUMENT');
  // Remove executable/template content before inspecting document metadata or paragraphs.
  html = html.replace(/<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ');
  html = html.replace(/<!--[\s\S]*?-->/g, ' ');
  requireValue(!html.includes('<!--') && !html.includes('-->'), 'DETECTOR_HTML_COMMENT');
  const links = html.match(/<link\b[^>]{0,4096}>/gi) ?? [], metas = html.match(/<meta\b[^>]{0,4096}>/gi) ?? [];
  requireValue(links.length <= 2048 && metas.length <= 2048, 'DETECTOR_HTML_TAG_BOUND');
  const canonical = links.map(attributes).filter(a => (a.get('rel') ?? '').toLowerCase().split(/\s+/).includes('canonical'));
  requireValue(canonical.length === 1 && canonical[0].get('href') === primaryURL, 'DETECTOR_HTML_CANONICAL');
  const doi = metas.map(attributes).filter(a => ['citation_doi', 'doi', 'dc.identifier.doi'].includes((a.get('name') ?? '').toLowerCase()));
  requireValue(doi.some(a => a.get('content') === primaryDOI || a.get('content') === 'https://doi.org/' + primaryDOI), 'DETECTOR_HTML_DOI');
  const paragraphs = [...html.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p\s*>/gi)];
  requireValue(paragraphs.length > 0 && paragraphs.length <= 4096, 'DETECTOR_HTML_PARAGRAPHS');
  const rendered = paragraphs.map(match => text(match[1]));
  const indices = rendered.flatMap((value, index) => /\bEQE\b/.test(value) && /responsivity/i.test(value) && /-\s*2\s*V\b/.test(value)
    && /76\.6\s*%/.test(value) && /43\.4\s*%/.test(value) ? [index] : []);
  requireValue(indices.length === 1, 'DETECTOR_RESPONSE_PARAGRAPH_AMBIGUOUS');
  const response = rendered[indices[0]];
  const quantities = [...response.matchAll(/([0-9]+(?:\.[0-9]+)?)\s*(%|A\s*W\s*-\s*1|nm)(?![A-Za-z])/g)].map(match => ({ value: Number(match[1]), unit: match[2].replace(/\s+/g, '') }));
  requireValue(quantities.length >= 6, 'DETECTOR_RESPONSE_QUANTITIES_MISSING');
  const expected = [[76.6, '%'], [0.38, 'AW-1'], [620, 'nm'], [43.4, '%'], [0.34, 'AW-1'], [970, 'nm']];
  requireValue(expected.every(([value, unit], i) => quantities[i].value === value && quantities[i].unit === unit), 'DETECTOR_RESPONSE_PAIRS_CHANGED');
  const rights = rendered.flatMap((value, index) => /Creative Commons Attribution 4\.0 International License/.test(value) ? [index] : []);
  requireValue(rights.length === 1 && /https?:\/\/creativecommons\.org\/licenses\/by\/4\.0\//.test(paragraphs[rights[0]][1]), 'DETECTOR_RIGHTS_ASSOCIATION');
  requireValue(/third.party/i.test(rendered[rights[0]]) && /unless/i.test(rendered[rights[0]]), 'DETECTOR_RIGHTS_EXCLUSIONS_NOTICE');
  requireValue(rendered.some(value => /noise current spectral density/i.test(value) && /-\s*1\s*V\b/.test(value)), 'DETECTOR_NOISE_BIAS_NOT_CONFIRMED');
  requireValue(rendered.some(value => /electrical bandwidth\s*\(\s*0\.5\s*Hz\s*\)/i.test(value)), 'DETECTOR_BANDWIDTH_NOT_CONFIRMED');
  return { identity: { canonicalURLVerified: true, doiMetadataVerified: true },
    rights: { license: 'CC BY 4.0', licenseURL: 'https://creativecommons.org/licenses/by/4.0/', sameDocumentNoticeObserved: true,
      thirdPartyExclusionsNoticeObserved: true, scope: 'manual-primary-review-plus-same-document-association; not-automated-legal-authority' },
    facts: { biasV: -2, pairs: [{ wavelengthNm: 620, eqePercent: 76.6, responsivityAW: 0.38 }, { wavelengthNm: 970, eqePercent: 43.4, responsivityAW: 0.34 }],
      unmatchedNoiseBiasV: -1, reportedElectricalBandwidthHz: 0.5, enbwHz: null, temperatureK: null, orientation: null, experimentalUncertainty: null },
    inspection: { paragraphCount: paragraphs.length, responseParagraphSHA256: sha(response), rightsParagraphSHA256: sha(rendered[rights[0]]) } };
}

export async function runInspectionChecks(test) {
  const fixture = (overrides = {}) => Buffer.from('<!doctype html><html><head><link rel="canonical" href="' + (overrides.url ?? primaryURL)
    + '"><meta name="citation_doi" content="' + primaryDOI + '"></head><body><p>EQE responsivity at -2 V: '
    + (overrides.percent ?? '76.6') + '% and ' + (overrides.response ?? '0.38') + ' A W<sup>-1</sup> at 620 nm; 43.4% and 0.34 A W<sup>-1</sup> at 970 nm.</p>'
    + '<p>Noise current spectral density measured at -1 V.</p><p>Reported electrical bandwidth (0.5 Hz).</p><p>'
    + (overrides.rights ?? 'Creative Commons Attribution 4.0 International License; third-party exclusions apply unless otherwise credited. <a href="https://creativecommons.org/licenses/by/4.0/">License</a>')
    + '</p>' + (overrides.tail ?? '') + '<!--' + ' inert synthetic padding '.repeat(60) + '--></body></html>');
  function rejected(work, code) { assert.throws(work, error => error.code === code); }
  await test('inert synthetic HTML maps only the expected primary identity rights and two response tuples', () => {
    const result = inspectPrimaryHTML(fixture()); assert.equal(result.facts.pairs.length, 2); assert.equal(result.facts.enbwHz, null);
  });
  await test('foreign canonical source cannot supply a detector proposal', () => rejected(() => inspectPrimaryHTML(fixture({ url: 'https://example.invalid/article' })), 'DETECTOR_HTML_CANONICAL'));
  await test('changed response pairs and absent rights fail closed', () => {
    rejected(() => inspectPrimaryHTML(fixture({ percent: '75.6' })), 'DETECTOR_RESPONSE_PARAGRAPH_AMBIGUOUS');
    rejected(() => inspectPrimaryHTML(fixture({ response: '0.39' })), 'DETECTOR_RESPONSE_PAIRS_CHANGED');
    rejected(() => inspectPrimaryHTML(fixture({ rights: 'Unresolved rights' })), 'DETECTOR_RIGHTS_ASSOCIATION');
  });
  await test('script and comment content cannot supply missing article rights', () => {
    rejected(() => inspectPrimaryHTML(fixture({ rights: 'Unresolved rights',
      tail: '<script>"Creative Commons Attribution 4.0 International License https://creativecommons.org/licenses/by/4.0/"</script>' })), 'DETECTOR_RIGHTS_ASSOCIATION');
    rejected(() => inspectPrimaryHTML(fixture({ rights: 'Unresolved rights',
      tail: '<!-- <p>Creative Commons Attribution 4.0 International License https://creativecommons.org/licenses/by/4.0/</p> -->' })), 'DETECTOR_RIGHTS_ASSOCIATION');
  });
  await test('ambiguous repeated response paragraph is rejected', () => rejected(() => inspectPrimaryHTML(fixture({ tail: '<p>EQE responsivity -2 V 76.6% 43.4%</p>' })), 'DETECTOR_RESPONSE_PARAGRAPH_AMBIGUOUS'));
  await test('oversized and malformed UTF8 article representations are rejected', () => {
    rejected(() => inspectPrimaryHTML(new Uint8Array(4194305)), 'DETECTOR_HTML_SIZE');
    const bytes = fixture(); bytes[bytes.length - 1] = 255; rejected(() => inspectPrimaryHTML(bytes), 'DETECTOR_HTML_UTF8');
  });
}
