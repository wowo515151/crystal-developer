import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { getSiliconBlochSourceLead, getSiliconSourceRecord, inspectSiliconBlochSourceLead,
  inspectSiliconSourceRecord } from './silicon-source-record.mjs';

const bytes = await readFile(new URL('../../../solar-reference/schinke-2015-silicon-alpha-table-i.json', import.meta.url));
const published = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
const blochBytes = await readFile(new URL('../../../solar-reference/gamble-2015-silicon-cbm-bloch-source-lead.json', import.meta.url));
const publishedBlochLead = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(blochBytes));

test('retained article Table I stays pinned and every displayed string is unchanged', () => {
  assert.equal(createHash('sha256').update(bytes).digest('hex'), '389ef27141199f7309882ae6838bc2ea5f19399d62e166a57006fa78e823ebd6');
  const view = getSiliconSourceRecord();
  assert.deepEqual(view, published);
  assert.equal(view.samples.length, 121);
  for (const [index, row] of view.samples.entries()) assert.equal(row.wavelengthNm, String(250 + 10 * index));
  assert.deepEqual(view.samples[0], { wavelengthNm: '250', alphaCmInverse: '1.804e+6', relativeExpandedUncertaintyPercent: '0.26' });
  assert.deepEqual(view.samples.at(-1), { wavelengthNm: '1450', alphaCmInverse: '9.447e-9', relativeExpandedUncertaintyPercent: '180' });
  assert.equal(view.context.uncertaintyMeaning, 'Relative expanded uncertainty, coverage factor k=2');
  assert.equal(view.context.alphaUnit, 'cm^-1');
  assert.equal(view.context.wavelengthUnit, 'nm');
  for (const key of ['thickness', 'doping', 'uncertaintyCovariance', 'fundamentalGapEV', 'directAllowedGapEV']) assert.equal(view.context[key], null);
});

test('views are immutable and validation does not freeze or alter caller data', () => {
  const input = structuredClone(published);
  const view = inspectSiliconSourceRecord(input);
  assert.equal(Object.isFrozen(view.samples[0]), true);
  assert.equal(Object.isFrozen(view.source.authors), true);
  assert.throws(() => { view.samples[0].alphaCmInverse = '1.000e+0'; }, TypeError);
  input.samples[0].alphaCmInverse = '1.000e+0';
  assert.equal(view.samples[0].alphaCmInverse, '1.804e+6');
  assert.equal(getSiliconSourceRecord(), getSiliconSourceRecord());
});

test('malformed rows and altered scientific context cannot be displayed as this record', () => {
  const mutations = [
    r => r.samples.pop(),
    r => { [r.samples[0], r.samples[1]] = [r.samples[1], r.samples[0]]; },
    r => { r.samples[0].alphaCmInverse = 1804000; },
    r => { r.samples[0].relativeExpandedUncertaintyPercent = 'NaN'; },
    r => { r.context.alphaUnit = 'm^-1'; },
    r => { r.context.uncertaintyMeaning = 'standard uncertainty'; },
    r => { r.context.fundamentalGapEV = 1; },
    r => { r.context.uncertaintyCovariance = 'independent'; },
    r => { r.source.doi = 'other'; },
    r => { r.samples[0].converted = true; },
  ];
  for (const mutate of mutations) {
    const input = structuredClone(published);
    mutate(input);
    assert.throws(() => inspectSiliconSourceRecord(input), /retained silicon reference is unavailable/);
  }
});

test('arXiv silicon Bloch coefficients are represented as a metadata-only held source lead', () => {
  assert.equal(createHash('sha256').update(blochBytes).digest('hex'), 'bc01b0713b2a49d6d731693f7790ea96fb3f66959b6abd7394b2237c5f9e8d89');
  const lead = getSiliconBlochSourceLead();
  assert.deepEqual(lead, publishedBlochLead);
  assert.equal(lead.source.doi, '10.1103/PhysRevB.91.235318');
  assert.equal(lead.source.ancillaryFileName, 'BlochCoeffsPZ.txt');
  assert.equal(lead.source.ancillaryListingSize, '17.824 KB');
  assert.equal(lead.source.exactBytes, null);
  assert.equal(lead.source.sha256, null);
  assert.equal(lead.source.contentInspected, false);
  assert.equal(lead.source.rightsClearedForDataUse, false);
  assert.equal(lead.admission.numericalData, false);
  assert.equal(lead.admission.modelInput, false);
  assert.equal(lead.admission.publication, false);
  assert.match(lead.scientificScope.coefficientMeaning, /complex plane-wave Fourier amplitudes/);
  assert.match(lead.scientificScope.fileToMethodBinding, /has not been verified/);
  assert.equal(Object.isFrozen(lead.source.authors), true);
});

test('the offline inspector shows the lead and rights hold without loading its data file', async () => {
  const preview = await readFile(new URL('./silicon-source-preview.tsx', import.meta.url), 'utf8');
  assert.match(preview, /getSiliconBlochSourceLead/);
  assert.match(preview, /unadmitted source lead/);
  assert.match(preview, /No supplementary coefficient contents are loaded, displayed, or admitted/);
  assert.match(preview, /ancillaryFileLicense/);
  assert.match(preview, /ancillaryListingUrl/);
  assert.doesNotMatch(preview, /BlochCoeffsPZ\.txt.*fetch|fetch.*BlochCoeffsPZ\.txt/u);
});

test('the source lead rejects attempts to imply rights, file identity, or scientific admission', () => {
  const mutations = [
    lead => { lead.source.rightsClearedForDataUse = true; },
    lead => { lead.source.contentInspected = true; },
    lead => { lead.source.exactBytes = 18252; },
    lead => { lead.scientificScope.fileToMethodBinding = 'verified PAW/HSE'; },
    lead => { lead.admission.numericalData = true; },
    lead => { lead.scientificScope.representation = 'real-valued projection'; },
  ];
  for (const mutate of mutations) {
    const input = structuredClone(publishedBlochLead);
    mutate(input);
    assert.throws(() => inspectSiliconBlochSourceLead(input), /retained silicon reference is unavailable/);
  }
});
