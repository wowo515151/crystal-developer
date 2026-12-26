import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspectDFTBParameterCoverage, dispatchDFTBParameterCoverageAgent }
  from '../packages/sdk/src/dftb-parameter-preflight.mjs';

const syntheticHash=n=>n.toString(16).padStart(64,'0');
const elements=['Cl','N','Li','P','Fe','Si','H','C','O','Al','S','F','B','Mg','Na','Ti'];
function fixture(symbols=elements) {
  const sites=symbols.map((element,i)=>({siteId:'centre-'+i,element}));
  const request={structureId:'synthetic-only',structureSHA256:syntheticHash(1),sites,
    selectedSiteIds:sites.map(x=>x.siteId),purpose:'local-review',
    boundary:'periodic-3d',level:'scc',charge:0,spin:'unpolarized',
    outputs:['total-energy','band-energies','forces']};
  const claim={familyId:'fixture-parameter-study',release:'draft-2',manifestSHA256:syntheticHash(2)};
  const release={...claim,
    provenance:{recordId:'synthetic-metadata',recordSHA256:syntheticHash(3)},
    rights:{licenseId:'fixture-claim',evidenceSHA256:syntheticHash(4),permittedUses:['local-review']},
    profiles:[{boundary:request.boundary,level:request.level,charge:request.charge,spin:request.spin,
      outputs:[...request.outputs],validationSHA256:syntheticHash(5)}],
    elements:symbols.map((element,i)=>({...claim,element,fileSHA256:syntheticHash(10+i),
      terms:['orbital-basis','onsite','hubbard']})),
    pairs:symbols.flatMap((from,i)=>symbols.map((to,j)=>({...claim,from,to,fileSHA256:syntheticHash(100+i*symbols.length+j),
      terms:['hamiltonian','overlap','repulsion','force-derivatives']})))
  };
  return {lookup:{by:'structure',structureId:request.structureId},selections:[request],releases:[release]};
}
function methodFirst(input) {
  const {familyId,release,manifestSHA256}=input.releases[0];
  return {...input,lookup:{by:'release',familyId,release,manifestSHA256}};
}
async function first(input) {
  return (await inspectDFTBParameterCoverage(input)).results[0].rows[0];
}
const agent=(input,signal)=>dispatchDFTBParameterCoverageAgent(JSON.stringify({
  protocolVersion:1,requestId:'synthetic-test',method:'catalogue.dftb-parameter-preflight',arguments:[input]
}),signal).then(JSON.parse);

test('sixteen species require 256 directed declarations, independent of state order',async()=>{
  const input=fixture();
  const original=structuredClone(input);
  const direct=await inspectDFTBParameterCoverage(input);
  assert.deepEqual(input,original);
  assert.equal(direct.results[0].requiredPairs.length,256);
  assert.equal(direct.results[0].elements.length,16);
  const output=direct.results[0].rows[0];
  assert.equal(output.parameterCompatibility,'declared-only');
  assert.equal(output.independentReviewReady,true);
  assert.equal(output.executionAvailable,false);
  assert.equal(output.eligibleToRun,false);
  assert.equal(output.rightsVerified,false);
  assert.equal(output.sourceRecordSHA256,syntheticHash(3));
  assert.equal(output.rightsEvidenceSHA256,syntheticHash(4));
  assert.deepEqual(output.supportingProfileSHA256,[syntheticHash(5)]);
  assert.equal(direct.modelsAdmitted,0);
  assert.deepEqual((await agent(input)).value,direct);
  assert.deepEqual((await agent(methodFirst(input))).value,direct);
  assert.deepEqual(await inspectDFTBParameterCoverage(methodFirst(input)),direct);
  input.selections[0].selectedSiteIds.reverse();
  const other=await inspectDFTBParameterCoverage(input);
  assert.deepEqual(other.results[0].rows[0],output);
  assert.notEqual(other.results[0].requestSHA256,direct.results[0].requestSHA256);
});

test('preserves both pair directions and same-element rows, including singleton selections',async()=>{
  const x=fixture(['Cu','Ga','In','Se']);
  x.releases[0].pairs=x.releases[0].pairs.filter(r=>!(r.from==='Ga'&&r.to==='Se') && !(r.from==='Cu'&&r.to==='Cu'));
  const row=await first(x);
  assert.deepEqual(row.missingPairs,['Cu>Cu','Ga>Se']);
  assert.equal(row.parameterCompatibility,'excluded');
  const mono=fixture(['W']);
  mono.releases[0].pairs=[];
  assert.deepEqual((await first(mono)).missingPairs,['W>W']);
});

test('does not pool adjacent releases, substitute a sibling element or borrow a foreign member',async()=>{
  const x=fixture(['Ga','N','In']);
  const release=x.releases[0],alt=structuredClone(release);
  alt.release='sibling';
  alt.manifestSHA256=syntheticHash(22);
  for (const f of [...alt.pairs,...alt.elements]) {
    f.release=alt.release;
    f.manifestSHA256=alt.manifestSHA256;
  }
  release.pairs.pop();
  alt.pairs.shift();
  release.elements.pop();
  x.releases.push(alt);
  const both=(await inspectDFTBParameterCoverage(x)).results[0].rows;
  assert.ok(both.every(r=>r.parameterCompatibility==='excluded'));
  assert.deepEqual(both[0].missingElements,['In']);
  assert.deepEqual(both[0].missingPairs,['In>In']);
  assert.deepEqual(both[1].missingPairs,['Ga>Ga']);
  for(const key of ['familyId','release','manifestSHA256']){
    const y=fixture(['Ti','O']);
    y.releases[0].pairs[0][key]=key==='manifestSHA256'?syntheticHash(33):'other';
    assert.deepEqual((await first(y)).mixed,['Ti>Ti']);
    assert.equal((await first(y)).parameterCompatibility,'excluded');
  }
});

test('does not combine method scopes, charges, spin channels or disjoint output declarations',async()=>{
  const x=fixture(['Cr','O']);
  const [release]=x.releases;
  const profile=release.profiles[0];
  release.profiles=[{...profile,outputs:['forces']},{...profile,outputs:['band-energies','total-energy']}];
  assert.ok((await first(x)).outputReview.every(o=>o.reasons.includes('no-single-output-profile')));
  for(const [field,value] of [['boundary','molecule'],['charge',-1],['level','third-order'],['spin','spinor']]){
    const y=fixture(['V','S']);
    y.selections[0][field]=value;
    assert.ok((await first(y)).outputReview[0].reasons.includes('unsupported-'+field));
  }
});

test('uses explicit site selection and distinguishes molecules from periodic cells',async()=>{
  const x=fixture(['I','Pt','O']);
  const request=x.selections[0],release=x.releases[0];
  request.selectedSiteIds=['centre-1'];
  release.pairs=release.pairs.filter(p=>p.from==='Pt'&&p.to==='Pt');
  assert.ok((await first(x)).outputReview[0].reasons.includes('partial-periodic-cell'));
  release.profiles[0].boundary=request.boundary='molecule';
  assert.ok((await first(x)).outputReview[1].reasons.includes('periodic-boundary-required'));
  request.outputs=['orbital-energies'];
  release.profiles[0].outputs=['orbital-energies'];
  const small=await first(x);
  assert.equal(small.parameterCompatibility,'declared-only');
  assert.equal(small.independentReviewReady,false);
  assert.equal(small.pairCount,1);
  request.sites=[request.sites[1]];
  assert.equal((await first(x)).independentReviewReady,true);
  request.sites.push({siteId:'other',element:'Pt'});
  request.selectedSiteIds.push('other');
  assert.equal((await first(x)).pairCount,1);
});

test('separates electronic prerequisites from repulsion, derivatives, spin and third-order terms',async()=>{
  const x=fixture(['S','Hg','Te']);
  const p=x.releases[0].pairs[0];
  p.terms=['hamiltonian','overlap'];
  const record=await first(x);
  assert.deepEqual(record.outputReview.map(o=>o.decision),['excluded','declared-only','excluded']);
  assert.deepEqual(record.missingRepulsionPairs,['S>S']);
  assert.deepEqual(record.missingDerivativePairs,['S>S']);
  x.selections[0].spin=x.releases[0].profiles[0].spin='collinear';
  x.selections[0].level=x.releases[0].profiles[0].level='third-order';
  const extra=await first(x);
  assert.equal(extra.missingElementTerms.length,6);
  assert.ok(extra.requiredElementTerms.includes('hubbard-derivative'));
  assert.ok(extra.requiredElementTerms.includes('spin-coupling'));
  p.terms=[];
  assert.deepEqual((await first(x)).missingPairTerms,[['S>S','hamiltonian'],['S>S','overlap']]);
});

test('keeps declared compatibility, provenance, validation evidence and rights separate from execution',async()=>{
  const x=fixture(['B','N']);
  const release=x.releases[0];
  release.provenance=null;
  release.profiles[0].validationSHA256=null;
  x.selections[0].purpose='public-redistribution';
  let row=await first(x);
  assert.equal(row.parameterCompatibility,'declared-only');
  assert.equal(row.independentReviewReady,false);
  assert.deepEqual(row.evidenceIssues,['missing-source-record','purpose-outside-declared-rights','missing-profile-validation']);
  release.rights=null;
  row=await first(x);
  assert.ok(row.evidenceIssues.includes('rights-undeclared'));
  assert.equal(row.eligibleToRun,false);
  const empty=fixture(['Cs','Br']); empty.releases=[];
  assert.deepEqual((await inspectDFTBParameterCoverage(empty)).results[0].rows,[]);
});

test('rejects ambiguous dispatch, unknown elements, duplicate IDs, oversized, cancelled and active input',async()=>{
  for(const patch of [x=>x.selections[0].sites[0].element='Xx',x=>x.selections[0].charge=0.2,
    x=>x.selections[0].selectedSiteIds.push('centre-1'),x=>x.selections[0].selectedSiteIds.push('absent'),
    x=>x.releases[0].pairs.push(x.releases[0].pairs[0]),x=>x.releases.push(x.releases[0]),
    x=>x.releases[0].profile='command',x=>x.releases[0].pairs[0].script='not accepted',
    x=>x.releases.push({...structuredClone(x.releases[0]),release:'relabeled'}),
    x=>x.selections[0].outputs=['orbitals'],x=>x.releases[0].elements[0].terms=['onsite','onsite']]){
    const input=fixture(['Ti','Se']);
    patch(input);
    assert.equal((await agent(input)).ok,false);
  }
  const large=fixture([...elements,'Xe']);
  assert.equal((await agent(large)).error.code,'RESOURCE_LIMIT');
  const x=fixture(['Pd']);
  x.lookup.structureId='unmatched';
  assert.equal((await agent(x)).error.code,'NOT_FOUND');
  assert.equal((await agent(x,AbortSignal.abort())).error.code,'CANCELLED');
  assert.equal(JSON.parse(await dispatchDFTBParameterCoverageAgent(' '.repeat(1048577))).error.code,'RESOURCE_LIMIT');
});

test('snapshots supplied metadata across async fingerprints and checks both discovery directions',async()=>{
  const x=fixture(['As','Ga','P']);
  const second=structuredClone(x.selections[0]);
  second.structureId='second';
  second.structureSHA256=syntheticHash(77);
  second.outputs=['stress'];
  x.selections.push(second);
  const expected=structuredClone(x);
  const pending=inspectDFTBParameterCoverage(methodFirst(x));
  x.releases[0].pairs.length=0;
  x.selections[0].selectedSiteIds.length=0;
  const value=await pending;
  assert.deepEqual(value,(await agent(methodFirst(expected))).value);
  assert.equal(value.results.length,2);
  assert.equal(value.results[0].rows[0].independentReviewReady,true);
  assert.equal(value.results[1].rows[0].parameterCompatibility,'excluded');
  assert.equal(value.results[1].rows[0].outputReview[0].reasons.includes('output-not-in-context'),true);
});
