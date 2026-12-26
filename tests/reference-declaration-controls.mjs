import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const setting=process.env.CD067_REFERENCE_REPLAY;
assert(setting===undefined || setting==='1','Set CD067_REFERENCE_REPLAY=1 only for a complete local archive.');
export const replay=setting==='1'?test:test.skip;

// Different labels, geometry and points from the registered study. This probes shape and withholding only.
export function localDeclaration() {
  return {referenceBasis:{functional:'synthetic-only'},
    sampling:{fractionalPoints:Array.from({length:13},(_,n)=>({fractionalReciprocal:[(n+1)/32,1/16,0]}))},
    cases:[2,3,5].map((retainedSites,i)=>({id:'mock-'+i,retainedStructureId:'cell-'+i,retainedSites}))};
}

export function pinnedBytes(bytes,expected) {
  assert.equal(createHash('sha256').update(bytes).digest('hex'),expected,'Registered archive bytes changed.');
  return bytes.toString('utf8');
}

export function readDeclaration() {
  if (setting!=='1') return JSON.stringify(localDeclaration());
  return pinnedBytes(readFileSync(new URL('../../management/research/cd067-band-edge-holdout-20261224.json',import.meta.url)),
    'd4355aec99478dc2a3dd1b82fe2067a62ba6b82f467a4a74c0ccbf7433c9f93e');
}

export function readObservations() {
  assert.equal(setting,'1');
  const body=pinnedBytes(readFileSync(new URL('../../.runtime/cd067-sample-coverage-20261225-v1/receipt.json',import.meta.url)),
    '43dc1d7d62e2bdaa39357381649a616743fd28fd9a4ba9edfdafb094b2fa8bd1');
  const {observations}=JSON.parse(body);
  assert(Array.isArray(observations));
  return observations;
}
