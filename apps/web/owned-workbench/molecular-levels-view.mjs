import { inspectMolecularLevels } from '../../../packages/sdk/src/molecular-levels-native.mjs';
import { canonical, parseJSON } from '../../../packages/imports/src/json.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';

function verify(ok) {
  if (!ok) throw Object.assign(Error('Selection changed or invalid.'), { code:'STALE_STUDY' });
}

const fixture = {
  origin:'authored',recordId:'example-H2',recordSHA256:'a'.repeat(64),
  atoms:[{element:'H',position:[0,0,0]},{element:'H',position:[0,0,0.74]}],coordinateUnits:'angstrom',
  charge:0,multiplicity:1,method:'synthetic marker',basis:'illustrative only',
  runtime:{id:'example',version:'1',sha256:'b'.repeat(64)},electronScope:{kind:'all-electron',excludedCore:0}
};
const example = { selection:fixture,kind:'molecular-levels',coverage:'complete',energyUnits:'eV',
  sourceEnergyReference:'source-zero',levels:[{sourceSpinChannel:'paired',capacity:2,energies:[-2,1],
    sourceOccupations:[2,0]}] };
const pretty = value => JSON.stringify(value,null,2);
const labels = {
  MISSING_ENERGY_UNIT:'Missing energy unit', MISSING_ENERGY_REFERENCE:'Missing energy reference',
  INCOMPLETE_COVERAGE:'Incomplete level coverage', MISSING_LEVELS:'Missing energies',
  OPEN_SHELL:'Open shell', MISSING_OCCUPATIONS:'Missing occupations', FRACTIONAL_OCCUPATION:'Fractional occupations',
  SPIN_RESOLVED:'Spin channels reported separately', MISSING_SPIN_CHANNEL:'Missing spin channel',
  SPIN_CONFLICT:'Spin and multiplicity conflict', ELECTRON_COUNT_MISMATCH:'Occupation count differs from selected state',
  FRONTIER_UNAVAILABLE:'Occupied or empty endpoint unavailable', OCCUPATION_INVERSION:'Occupation order is inverted',
  DEGENERATE_FRONTIER:'Tied frontier energies'
};

function describe(result) {
  const s=result.selection;
  const provenance = [
    s.origin+' · '+s.recordId+' · input '+s.recordSHA256,
    s.atoms.length+' atoms · '+s.coordinateUnits+' · charge '+s.charge+' · multiplicity '+s.multiplicity,
    result.electrons+' electrons · '+s.electronScope.kind+' · excluded core '+s.electronScope.excludedCore,
    s.method+' · '+s.basis+' · '+s.runtime.id+' '+s.runtime.version+' · '+s.runtime.sha256,
    'Selection '+result.selectionSHA256, 'Report '+result.reportSHA256,
    'Caller supplied. Origin, method, permissions and scientific validity remain unverified.'
  ].join('\n');
  const levels = [];
  for (const channel of result.channels) {
    for (const line of channel.rows) {
      const state = line.occupation === null ? 'unresolved' : line.occupation === 0 ? 'empty'
        : line.occupation === channel.capacity ? 'occupied' : 'partially occupied';
      levels.push([channel.spin, line.index, line.energy, line.occupation ?? 'unknown', channel.capacity, state]);
    }
  }
  const frontier = result.frontier;
  const summary = frontier ? 'Occupied index '+frontier.occupied.index+' · empty index '+frontier.vacant.index+
    ' (zero-based source order).' : 'Frontier labels withheld. '+result.reasons.map(code => labels[code] ?? code).join(' · ');
  return { provenance, levels, summary, context:
    (result.energyUnits ?? 'Unknown energy unit')+' · '+(result.sourceEnergyReference ?? 'unknown energy reference')+
    ' · coverage '+result.coverage };
}

/** Local supplied data only. The application injects its existing retained 3D capture reader. */
export function mountMolecularLevels(host, current, capture) {
  const document=host.ownerDocument;
  const field=key=>host.querySelector('[data-levels="'+key+'"]');
  const status=message=>{field('status').textContent=message;};
  let pending=null, bound=null;
  function invalidate(message='Inputs changed. Inspect again.') {
    const previous=pending; pending=null;
    field('rows').replaceChildren();field('summary').textContent='';field('identity').textContent='';
    field('context').textContent='';field('output').hidden=true;
    field('cancel').disabled=true;field('inspect').disabled=false;field('current').disabled=false;
    status(message);previous?.abort();
  }
  function begin() {
    invalidate('Checking local evidence…');
    pending=new AbortController();
    field('cancel').disabled=false;field('inspect').disabled=true;field('current').disabled=true;
    return pending;
  }
  function matches(snapshot) {
    const fresh=current();
    return !!fresh && fresh.record===snapshot.record && fresh.cid===snapshot.cid && fresh.record.data===snapshot.sdf;
  }
  function finish(operation) {
    if(pending!==operation)return;
    pending=null;
    field('cancel').disabled=true;field('inspect').disabled=false;field('current').disabled=false;
  }
  async function useCurrent() {
    const operation=begin();
    try {
      const choice=current();
      verify(choice && choice.record?.id===choice.cid && typeof choice.record.data==='string');
      const snapshot={record:choice.record,cid:choice.cid,sdf:choice.record.data};
      const base=parseJSON(field('selection').value || '{}');
      verify(base && typeof base==='object' && !Array.isArray(base));
      const prepared=await capture(choice.record);
      if(pending!==operation)return;
      const { record, geometry }=prepared;
      verify(matches(snapshot) && record.cid===snapshot.cid && record.sdf===snapshot.sdf &&
        record.sha256===await sha256Text(snapshot.sdf));
      if(pending!==operation)return;
      verify(matches(snapshot) && geometry.siteLabels.length===geometry.coordinatesAngstrom.length);
      const atoms=geometry.siteLabels.map((name,i)=>{
        const element=name.replace(/[0-9]+$/,'');
        verify(name===element+(i+1));
        return {element,position:geometry.coordinatesAngstrom[i]};
      });
      const binding={origin:'retained',recordId:'pubchem:'+snapshot.cid,recordSHA256:record.sha256,
        coordinateUnits:'angstrom',atoms};
      // A sample method, charge or runtime must never become a provider declaration.
      const {charge,multiplicity,method,basis,runtime,electronScope}=base;
      const metadata=base.runtime?.id==='example' || !Object.keys(base).length
        ? {charge:null,multiplicity:null,method:'',basis:'',runtime:{id:'',version:'',sha256:''},
          electronScope:{kind:'all-electron',excludedCore:0}}
        : {charge,multiplicity,method,basis,runtime,electronScope};
      field('selection').value=pretty({...metadata,...binding});
      bound={snapshot,binding};
      status('Bound CID '+snapshot.cid+'. Confirm method and state, then supply an independently bound report.');
    } catch {
      if(pending===operation)status('Choose a matching retained 3D SDF with embedded CID and valid selection JSON first.');
    } finally { finish(operation); }
  }
  async function inspect() {
    const operation=begin();
    const left=field('selection').value,right=field('report').value;
    try {
      const selection=parseJSON(left),report=parseJSON(right);
      const check=()=>{
        verify(left===field('selection').value && right===field('report').value);
        if(selection.origin==='retained'){
          verify(bound && matches(bound.snapshot));
          for(const [key,value] of Object.entries(bound.binding))verify(canonical(selection[key])===canonical(value));
        } else verify(!bound && selection.origin==='authored');
      };
      check();
      const result=await inspectMolecularLevels({selection,report},operation.signal);
      if(pending!==operation)return;
      check();
      const display=describe(result);
      const rows=document.createDocumentFragment();
      for(const values of display.levels){
        const row=document.createElement('tr');
        for(const value of values){
          const cell=document.createElement('td');
          cell.textContent=String(value); row.append(cell);
        }
        rows.append(row);
      }
      field('rows').replaceChildren(rows);
      for(const key of ['identity','context','summary'])field(key).textContent=key==='identity'?display.provenance:display[key];
      field('output').hidden=false;
      status(display.levels.length+' supplied levels inspected locally. No calculation ran.');
    } catch(error) {
      if(pending!==operation)return;
      status(error?.code==='STALE_STUDY' ? 'Selection mismatch. Check the current molecule, ordered coordinates, state, method and runtime.'
        : error?.code==='UNSUPPORTED_CAPABILITY' ? 'Unsupported report, energy unit, reference or spin label.'
        : 'Check JSON, charge, multiplicity, channel capacities and aligned occupations.');
    } finally { finish(operation); }
  }
  function clear() {
    bound=null;field('selection').value='';field('report').value='';
    invalidate('Cleared. Supply an authored selection or load the example.');
  }
  function exampleData() {
    bound=null;field('selection').value=pretty(fixture);field('report').value=pretty(example);
    invalidate('Synthetic example loaded. It contains no measured orbital energies.');
  }
  field('selection').addEventListener('input',()=>invalidate());
  field('report').addEventListener('input',()=>invalidate());
  for(const [key,action] of Object.entries({current:useCurrent,inspect,example:exampleData,clear,
    cancel:()=>invalidate('Inspection cancelled.')}))field(key).addEventListener('click',action);
  return { invalidate, selectionChanged(){
    if(bound)field('selection').value='';
    bound=null;
    invalidate('Molecule selection changed. Review the record before inspecting.');
  } };
}
