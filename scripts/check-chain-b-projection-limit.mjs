import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { diagnoseCapturedChainBPreflight } from '../packages/chains/src/chain-b-study.ts';

// Authored source-only rejection control. No provider or native worker is invoked.
const sdf = 'Authored count control\n  Control 3D\n\n 33  0  0  0  0  0            999 V2000\nM  END\n> <PUBCHEM_COMPOUND_CID>\n1\n\n$$$$\n';
const capture = {cid:'1', sourceUrl:'https://pubchem.ncbi.nlm.nih.gov/compound/1',
  retrievalUrl:'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/1/SDF?record_type=3d',
  retrievedAt:'2026-12-20T00:00:00Z', rights:'Authored control only; no provider acquisition.',
  representation:'PubChem SDF text returned by maintained client', dimension:3,
  identityCheck:'Embedded CID matches the requested CID.', sdf,
  sha256:createHash('sha256').update(sdf).digest('hex')};
const result = await diagnoseCapturedChainBPreflight({version:1,capture,
  options:{forceFieldTable:'MMFF94',maxIterations:1000,conformerCount:2}});
assert.deepEqual(result, {stage:'projection',status:'rejected',reason:'ATOM_COUNT_OUTSIDE_SCOPE'});
console.log('CHAIN_B_PROJECTION_LIMIT=PASS');
