import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

export const noiseSourceURLs = Object.freeze([
  'https://hub.hamamatsu.com/us/en/technical-notes/detector-selection/the-wits-guide-to-selecting-a-photodetector.html',
  'https://www.hamamatsu.com/content/dam/hamamatsu-photonics/sites/documents/99_SALES_LIBRARY/ssd/s1223_series_kpin1050e.pdf'
]);
export const noiseRecordSHA256 = bytes => createHash('sha256').update(new TextDecoder('utf-8', { fatal: true }).decode(bytes).replaceAll('\r\n', '\n')).digest('hex');

/** Local extracted facts only. A fact-record digest never authenticates remote HTML/PDF. */
export function inspectNoiseReference(bytes, pin) {
  assert.ok(bytes instanceof Uint8Array && bytes.length <= 16384);
  assert.equal(pin.schema, 1);
  assert.equal(pin.state, 'manual-fact-extraction-no-remote-byte-pin');
  assert.equal(pin.digestScope, 'UTF-8 fact record with CRLF normalized to LF');
  assert.match(pin.factRecordSHA256, /^[a-f0-9]{64}$/);
  assert.equal(noiseRecordSHA256(bytes), pin.factRecordSHA256);
  const facts = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  assert.equal(facts.schema, 1);
  assert.equal(facts.state, 'worked-engineering-reference-not-adopted');
  assert.equal(facts.device, 'Hamamatsu S1223');
  assert.equal(facts.sources.length, 2);
  for (const [index, source] of facts.sources.entries()) {
    assert.equal(source.url, noiseSourceURLs[index]);
    assert.equal(source.representationSHA256, null);
    assert.equal(source.checkedLocalDate, '2026-12-01');
  }
  assert.equal(Object.keys(facts.unknowns).length, 9);
  assert.ok(Object.values(facts.unknowns).every(value => value === null));
  assert.equal(facts.softwareAssumptions.experimentalAdmission, false);
  assert.equal(facts.rights.sourceRedistribution, false);
  return Object.freeze({ facts, factRecordSHA256: pin.factRecordSHA256, sourceRepresentationPinned: false });
}
