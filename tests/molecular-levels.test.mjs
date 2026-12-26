import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectMolecularLevels as inspect } from '../packages/sdk/src/molecular-levels-native.mjs';
import { dispatchMolecularLevelsAgent as dispatch } from '../packages/sdk/src/molecular-levels-agent.mjs';

function fixture() {
  const selection = { origin:'authored', recordId:'chosen', recordSHA256:'a'.repeat(64),
    atoms:[{element:'H',position:[0,0,0]},{element:'He',position:[0,0,2]}], coordinateUnits:'angstrom',
    charge:1,multiplicity:1,method:'fixture',basis:'declared',runtime:{id:'marker',version:'v1',sha256:'b'.repeat(64)},
    electronScope:{kind:'all-electron',excludedCore:0} };
  return { selection, report:{selection:structuredClone(selection), kind:'molecular-levels', energyUnits:'eV',
    sourceEnergyReference:'vacuum', coverage:'complete', levels:[
      {sourceSpinChannel:'paired', capacity:2, energies:[2,-3,4],sourceOccupations:[0,2,0]}]} };
}
const both = (item,fn) => { fn(item.selection); item.report.selection = structuredClone(item.selection); };
const wire = request => JSON.stringify({protocolVersion:1,method:'orbitals.levels.inspect',requestId:'example',arguments:[request]});
const agent = async item => JSON.parse(await dispatch(wire(item)));

test('authored and retained records keep source ordering with agent parity', async () => {
  for (const origin of ['authored','retained']) for (const unit of ['Ha','J','eV']) {
    const request = fixture();
    both(request, selection => selection.origin = origin);
    request.report.energyUnits = unit;
    const native = await inspect(request);
    assert.deepEqual((await agent(request)).value,native);
    assert.equal(native.energyUnits,unit);
    assert.equal(native.frontier.occupied.index,1);
    assert.equal(native.frontier.vacant.index,0);
    assert.equal(native.admission,'none');
    assert.equal(native.executed,false);
    assert.equal(native.rightsGranted,false);
    assert.ok(Object.isFrozen(native.channels[0].rows[0]));
  }
});
test('independent source, method, runtime, geometry and state pins', async () => {
  for (const change of [s=>s.origin='retained',s=>s.recordId='another',s=>s.recordSHA256='c'.repeat(64),
    s=>s.method='other',s=>s.basis='other',s=>s.runtime.version='v2',s=>s.runtime.sha256='d'.repeat(64),
    s=>s.atoms.reverse(),s=>s.atoms[0].position[2]+=0.01,s=>s.coordinateUnits='bohr',s=>s.charge=0,s=>s.multiplicity=3]) {
    const item=fixture();change(item.report.selection);
    await assert.rejects(inspect(item),{code:'STALE_STUDY'});
    assert.equal((await agent(item)).error.code,'STALE_STUDY');
  }
});
test('missing, partial, fractional and ambiguous levels withhold frontier labels',async()=>{
  for(const [change,reason] of [
    [r=>r.energyUnits=null,'MISSING_ENERGY_UNIT'],[r=>r.sourceEnergyReference=null,'MISSING_ENERGY_REFERENCE'],
    [r=>r.levels=[],'MISSING_LEVELS'],[r=>r.coverage='partial','INCOMPLETE_COVERAGE'],
    [r=>r.levels[0].sourceOccupations=null,'MISSING_OCCUPATIONS'],
    [r=>r.levels[0].sourceOccupations[0]=null,'MISSING_OCCUPATIONS'],
    [r=>r.levels[0].sourceOccupations=[0.5,1.5,0],'FRACTIONAL_OCCUPATION'],
    [r=>r.levels[0].sourceOccupations=[0,1,0],'ELECTRON_COUNT_MISMATCH'],
    [r=>r.levels[0].energies=[2,-3,2],'DEGENERATE_FRONTIER'],
    [r=>r.levels[0].energies=[2,2,4],'DEGENERATE_FRONTIER'],
    [r=>r.levels[0].energies=[-4,-3,2],'OCCUPATION_INVERSION'],
    [r=>r.levels[0].sourceOccupations=[0,0,0],'FRONTIER_UNAVAILABLE']]){
    const item=fixture();change(item.report);
    const report=await inspect(item);
    assert.equal(report.frontier,null);
    assert.ok(report.reasons.includes(reason),reason);
    assert.deepEqual((await agent(item)).value,report);
  }
});
test('radical and spin-resolved records preserve separate counts',async()=>{
  const item=fixture();
  both(item,s=>{s.charge=0;s.multiplicity=2});
  item.report.levels=['beta','alpha'].map(spin=>({sourceSpinChannel:spin,capacity:1,
    energies:[0,1,2],sourceOccupations:spin==='alpha'?[1,1,0]:[1,0,0]}));
  const report=await inspect(item);
  assert.deepEqual(report.channels.map(c=>c.reportedElectrons),[1,2]);
  assert.deepEqual(report.reasons,['OPEN_SHELL','SPIN_RESOLVED']);
  assert.equal(report.frontier,null);
  item.report.levels.pop();
  assert.ok((await inspect(item)).reasons.includes('MISSING_SPIN_CHANNEL'));
});
test('valence scope counts explicitly excluded core pairs',async()=>{
  const item=fixture();
  both(item,s=>{s.atoms=[{element:'C',position:[1,0,0]}];s.charge=2;
    s.electronScope={kind:'valence',excludedCore:2}});
  assert.equal((await inspect(item)).electrons,2);
  both(item,s=>s.electronScope.excludedCore=1);
  await assert.rejects(inspect(item),{code:'ELECTRON_COUNT'});
});
test('spin, capacity, forged authority, unsupported labels and energy-only results fail closed',async()=>{
  for(const change of [r=>r.levels[0].sourceSpinChannel='unknown',r=>r.levels[0].capacity=1,
    r=>r.levels[0].sourceOccupations=[2],r=>r.levels[0].sourceOccupations=[0,3,0],
    r=>r.levels[0].sourceOccupations=[-1,2,0],r=>r.levels.push(r.levels[0]),
    r=>r.rightsGranted=true,r=>r.kind='total-energy',r=>r.energyUnits='eV/atom',r=>r.sourceEnergyReference='guessed']){
    const item=fixture();change(item.report);
    await assert.rejects(inspect(item));assert.equal((await agent(item)).ok,false);
  }
  for(const change of [s=>s.charge=0,s=>s.multiplicity=0,s=>s.atoms[0].element='Xx',
    s=>s.atoms[1].position=[],s=>s.runtime.sha256='other',s=>s.atoms=[]]){
    const item=fixture();both(item,change);await assert.rejects(inspect(item));
  }
  const item=fixture();item.report.levels[0].energies[0]=Infinity;
  await assert.rejects(inspect(item));
});
test('occupied degeneracy, unfilled shells and absent levels remain auditable',async()=>{
  const item = fixture();
  both(item,s=>{s.charge=-1});
  const channel = item.report.levels[0];
  channel.energies = [0,0,5]; channel.sourceOccupations = [2,2,0];
  assert.ok((await inspect(item)).reasons.includes('DEGENERATE_FRONTIER'));
  channel.energies = [0,1,2]; channel.sourceOccupations = [2,2,0];
  assert.equal((await inspect(item)).frontier.occupied.index,1);
  channel.energies = []; channel.sourceOccupations = [];
  assert.ok((await inspect(item)).reasons.includes('MISSING_LEVELS'));
  item.report.levels = [];
  item.report.coverage = 'unknown';
  assert.equal((await inspect(item)).frontier,null);
});
test('unmatched charge, impossible spin and external labels cannot silently select a frontier',async()=>{
  const item=fixture();
  both(item,s=>s.multiplicity=3);
  assert.equal((await inspect(item)).frontier,null);
  both(item,s=>s.multiplicity=5);
  await assert.rejects(inspect(item),{code:'ELECTRON_COUNT'});
  const damaged=fixture();
  damaged.report.levels[0].sourceSpinChannel='private-unsupported-label';
  const reply=await agent(damaged);
  assert.equal(reply.error.code,'UNSUPPORTED_CAPABILITY');
  assert.ok(!JSON.stringify(reply).includes('private-unsupported-label'));
  const extra=fixture();
  extra.report.levels[0].frontier='occupied';
  await assert.rejects(inspect(extra));
});
test('snapshot, duplicate keys, size and cancellation',async()=>{
  const item=fixture(),pending=inspect(item);item.report.levels[0].energies[0]=0;
  assert.equal((await pending).channels[0].rows[0].energy,2);
  assert.equal(JSON.parse(await dispatch(wire(item).replace('"method":','"method":"other","method":'))).ok,false);
  const abort=new AbortController(),delivery=dispatch(wire(item),abort.signal);abort.abort();
  assert.equal(JSON.parse(await delivery).error.code,'CANCELLED');
  item.report.levels[0].energies=Array(4097).fill(1);
  await assert.rejects(inspect(item));
});
