import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { sources } from '../dataviewer/clients/index.mjs';
import { searchableSources, sourceAvailabilityLabel, sourceQueryHint } from '../dataviewer/source-status.mjs';

const catalogue = JSON.parse(await readFile(new URL('../dataviewer/sources.json', import.meta.url), 'utf8')).families;
const page = await readFile(new URL('../dataviewer/index.html', import.meta.url), 'utf8');

function effectiveCatalogueCapabilities(entry) {
  if (entry.status !== 'implemented') return [];
  if (Array.isArray(entry.capabilities)) return entry.capabilities;
  return /crystal|materials/i.test(entry.kind || '') ? ['structure', 'crystal'] : ['structure'];
}

test('all catalogue rows agree with their actual connector, filter capabilities, and acquisition mode', () => {
  const catalogueById = new Map(catalogue.map(entry => [entry.id, entry]));
  const sourceById = new Map(sources.map(source => [source.id, source]));
  assert.equal(catalogue.length, 29);
  assert.equal(sources.length, 29);
  assert.deepEqual([...catalogueById.keys()].sort(), [...sourceById.keys()].sort());

  for (const entry of catalogue) {
    const source = sourceById.get(entry.id);
    assert.equal(entry.status === 'implemented', source.supported, `${entry.id}: support status`);
    assert.equal(entry.available, source.available !== false, `${entry.id}: current search availability`);
    assert.deepEqual(effectiveCatalogueCapabilities(entry).slice().sort(), (source.capabilities || []).slice().sort(), `${entry.id}: type filters`);
    const expectedLabel = source.supported === false ? 'Not implemented'
      : source.available === false ? 'Currently unavailable'
        : ({ 'live-provider': 'Live provider', 'service-mediated-live': 'Live via project service', 'retained-local': 'Retained local records' })[entry.availabilityMode];
    assert.equal(sourceAvailabilityLabel({ ...entry, ...source }), expectedLabel, `${entry.id}: visible availability label`);

    const expectedMode = source.available === false ? 'unavailable-provider'
      : source.endpoint?.startsWith('./') ? 'retained-local'
        : String(source.endpoint || '').startsWith('Approved fixed-origin') ? 'service-mediated-live'
          : 'live-provider';
    assert.equal(entry.availabilityMode, expectedMode, `${entry.id}: acquisition mode`);
  }
});

test('structure, crystal, electronic, and volume filters expose only searchable matching connectors', () => {
  const searchable = searchableSources(sources);
  const filter = capability => searchable.filter(source => (source.capabilities || []).includes(capability)).map(source => source.id).sort();
  assert.equal(searchable.length, 12);
  assert.equal(filter('structure').length, 7);
  assert.equal(filter('crystal').length, 3);
  assert.equal(filter('electronic').length, 7);
  assert.equal(filter('volume').length, 5);
  assert.ok(filter('structure').includes('cafes-qm9-spatial'));
  assert.ok(filter('electronic').includes('materials-cloud-electron-density'));
  assert.ok(!searchable.some(source => source.id === 'local-file' || source.id === 'local-demo'));
});

test('visible access wording distinguishes live providers, retained data, and imports', () => {
  const byId = new Map(catalogue.map(entry => [entry.id, entry]));
  const clientById = new Map(sources.map(source => [source.id, source]));
  assert.equal(sourceAvailabilityLabel(byId.get('materials-cloud-electron-density')), 'Retained local records');
  assert.equal(sourceAvailabilityLabel(byId.get('cafes-qm9-spatial')), 'Retained local records');
  assert.equal(sourceAvailabilityLabel(byId.get('iochem-bd-molecular-electronics')), 'Live via project service');
  assert.equal(sourceAvailabilityLabel(byId.get('pubchem')), 'Live provider');
  assert.equal(sourceAvailabilityLabel(clientById.get('materials-cloud-electron-density')), 'Retained local records');
  assert.equal(sourceAvailabilityLabel(clientById.get('iochem-bd-molecular-electronics')), 'Live via project service');
  assert.equal(sourceAvailabilityLabel(undefined), 'Source status unknown');
  assert.equal(sourceAvailabilityLabel({ id: 'pubchem' }), 'Availability unverified');
  assert.equal(sourceAvailabilityLabel({ id: 'hidden', supported: false, available: true, availabilityMode: 'live-provider' }), 'Not implemented');
  assert.equal(sourceAvailabilityLabel({ id: 'hidden', supported: true, available: false, availabilityMode: 'live-provider' }), 'Currently unavailable');
  assert.equal(sourceAvailabilityLabel({ id: 'bad', supported: true, available: true, availabilityMode: 'unavailable-provider' }), 'Availability metadata inconsistent');
  assert.equal(sourceAvailabilityLabel({ id: 'unknown', supported: true, available: true, availabilityMode: 'toString' }), 'Connection type unverified');
  assert.equal(sourceAvailabilityLabel({ id: 'unknown', supported: true, available: true, availabilityMode: 'constructor' }), 'Connection type unverified');
  assert.equal(sourceAvailabilityLabel({ id: 'unknown', supported: true, available: true, endpoint: 'custom-scheme:source' }), 'Connection type unverified');
  assert.match(page, /id="file-input" type="file"/);
  assert.match(page, /id="orbital-file-input" type="file"/);
  assert.match(sourceQueryHint(null, true), /all available sources/i);
});
