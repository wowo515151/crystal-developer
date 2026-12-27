import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { inspectMaterialsProjectBandsWithCustody } from '../packages/sdk/src/materials-project-band-custody.mjs';

const example = new URL('../examples/materials-project-band-custody-synthetic/', import.meta.url);
const cli = fileURLToPath(new URL('../apps/headless/commands/materials-project-bands.mjs', import.meta.url));
const sha = text => createHash('sha256').update(text).digest('hex');

for (const spin of ['up', 'down']) {
  for (const distinguished of [false, true]) {
    const orderCheck = distinguished ? 'transpose-distinguished' : 'ambiguous-square';
    test(`${spin} at band 1, k 2 uses only its own table for ${orderCheck}`, async t => {
      const receipt = JSON.parse(readFileSync(new URL('receipt.json', example)));
      const data = JSON.parse(readFileSync(new URL('slice.json', example)));
      const records = {};
      for (const kind of ['source', 'method', 'rights']) {
        const text = 'synthetic ' + kind;
        records[kind + 'RecordText'] = text;
        data[kind + 'SHA256'] = receipt.expected[kind + 'SHA256'] = sha(text);
      }
      Object.assign(receipt.selection, {spin, bandIndex:1, kIndex:2});
      Object.assign(receipt.expected.sourcePoint, {spin, bandIndex:7, kIndex:9, kFractional:[0.5,0,0]});
      data.spin = 'collinear';
      data.kpoints = [[0,0,0],[0.25,0,0],[0.5,0,0]];
      data.sourceIndices.bands = [2,7];
      data.sourceIndices.kpoints = [4,6,9];
      for (const [channel, key] of [['up','1'], ['down','-1']]) {
        data.bands[key] = [[1,1,1],[1,1,1]];
        data.projections[key] = data.bands[key].map((row, band) => row.map((_, k) => {
          const selected = channel === spin && band === 1 && k === 2;
          return [[0.2,0.8],[selected === distinguished ? 0.1 : 0.8,0.9]];
        }));
      }
      const sourceText = JSON.stringify(data);
      receipt.expected.exportSHA256 = sha(sourceText);
      const dir = mkdtempSync(join(tmpdir(), 'projection-selection-'));
      t.after(() => rmSync(dir, {recursive:true, force:true}));
      const path = join(dir, 'receipt.json');
      writeFileSync(path, JSON.stringify(receipt));
      const run = spawnSync(process.execPath, [cli,'check-order',path], {
        input:sourceText, encoding:'utf8', timeout:5000
      });
      assert.equal(run.status, 0, run.stderr);
      const limits = {sourceVerified:false, rightsVerified:false, modelAdmissionCount:0};
      assert.deepEqual(JSON.parse(run.stdout), {orderCheck, ...limits});
      const inspection = inspectMaterialsProjectBandsWithCustody({...receipt, sourceText, ...records});
      if (!distinguished) {
        await assert.rejects(inspection, {code:'VALIDATION_FAILED'});
        return;
      }
      const result = await inspection;
      assert.equal(result.status, 'full-raw-control');
      for (const [key,value] of Object.entries(limits)) assert.equal(result[key], value);
    });
  }
}
