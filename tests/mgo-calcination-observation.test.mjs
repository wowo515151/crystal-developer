import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { mgoCalcinationObservation as observation } from '../packages/data/src/mgo-calcination-observation.mjs';

test('calcination-stage facts retain attribution, literal masses, and unresolved scope without route promotion', async () => {
  assert.equal(observation.source.doi, '10.58224/2618-7183-2025-8-5-8');
  assert.match(observation.source.license, /^CC BY 3\.0$/u);
  assert.match(observation.source.licenseURL, /licenses\/by\/3\.0/u);
  assert.match(observation.source.attributionNotice, /adapted/u);
  assert.equal(observation.locator.printedPage, '11');
  assert.equal(observation.locator.pdfPage, '11');

  const stage = observation.calcination;
  assert.deepEqual([stage.inputMaterial, stage.inputQuantity, stage.inputUnit], ['magnesium hydroxide, Mg(OH)2', '20', 'g']);
  assert.equal(stage.inputActiveAssayFraction, null, 'gross hydroxide charge has no source-reported active assay fraction');
  assert.ok(observation.unknowns.some(value => /active assay fraction.*not reported/iu.test(value)));
  assert.deepEqual([stage.productMaterial, stage.productQuantity, stage.productUnit], ['magnesium oxide, MgO', '13.6', 'g']);
  assert.equal(stage.duration, '3–5 h');
  assert.equal(stage.reportedTemperatureRange, '20–1100 °C');
  assert.match(stage.temperatureRangeMeaning, /not a selected calcination setpoint/u);
  assert.equal(stage.productPhaseLabel, 'periclase (authors’ terminology)');
  assert.equal(stage.productPhaseMethod, null, 'ICP-MS elemental impurity evidence does not become phase evidence');
  assert.equal(stage.productForm, null);
  assert.deepEqual(stage.calciumObservation, {
    element: 'Ca', quantity: '0.0187', unit: '%', method: 'ICP-MS',
    scope: 'reported calcium impurity only; not a complete chemical assay or phase determination',
  });
  assert.equal(stage.reportedTheoreticalComparison.value, '98.6');
  assert.match(stage.reportedTheoreticalComparison.status, /not treated as accepted recovery\/yield/u);
  assert.equal(stage.precedingHydroxideBatch.quantity, '23.09');
  assert.equal(stage.precedingHydroxideBatch.linkageToCalcinationCharge, null);
  for (const key of ['fullRouteInputMass', 'acceptedProductMass', 'productGrade', 'measurementUncertainty', 'energy', 'cost', 'physicalSpecimenId', 'structureJoin']) {
    assert.equal(stage[key], null, `${key} remains unknown`);
  }
  assert.ok(Object.isFrozen(observation) && Object.isFrozen(observation.source) && Object.isFrozen(stage));
  assert.ok(Object.isFrozen(stage.calciumObservation) && Object.isFrozen(observation.unknowns));
  assert.throws(() => { stage.productQuantity = 'wrong'; }, TypeError);

  const routeModule = await readFile(new URL('../packages/data/src/mgo-process-reference.ts', import.meta.url), 'utf8');
  assert.match(routeModule, /mgoLiteratureRouteReferenceIds = Object\.freeze\(\[mgoRouteReferenceId, mgoDolomiteRouteReferenceId\]/u);
  assert.doesNotMatch(routeModule, /mgoCalcinationObservation/u, 'standalone facts are not registered as a third process route');
  const panel = await readFile(new URL('../apps/web/src/shared-material-study.tsx', import.meta.url), 'utf8');
  assert.match(panel, /Standalone literature observation · calcination stage/u);
  assert.match(panel, /data-testid="mgo-calcination-stage-observation"/u);
  assert.match(panel, /Calcination-stage observation only/u);
  assert.match(panel, /kept outside the selected routes, process model, and cost inputs/u);
  for (const field of ['inputQuantity', 'productQuantity', 'duration', 'reportedTemperatureRange', 'calciumObservation.quantity', 'precedingHydroxideBatch.quantity', 'reportedTheoreticalComparison.value']) {
    assert.match(panel, new RegExp(`mgoCalcinationObservation\\.calcination\\.${field}`, 'u'));
  }
});
