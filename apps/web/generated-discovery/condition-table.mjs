import { snapshotConditions } from './condition-history.mjs';
import { conditionOutcomes, showConditionOutcomes } from './condition-outcomes.mjs';
import { createConditionReader, observationTemplate, studyCandidates, studyPlan } from './condition-study.mjs';
import { exportDiscoverySummary } from '../../../packages/sdk/src/discovery-attrition-native.mjs';

const words = text => text ? text.replaceAll('_',' ').toLowerCase() : '';
function element(parent,name,text) {
  const node=parent.ownerDocument.createElement(name);
  if (text!==undefined) node.textContent=text;
  parent.append(node);
  return node;
}

function showRows(root,rows) {
  const doc=root.ownerDocument, table=doc.createElement('table');
  element(table,'caption','Coverage in request order · hypothetical unrelaxed candidates · 0 scientifically qualified');
  const header=element(element(table,'thead'),'tr');
  for (const title of ['Candidate','Requested point','Retained evidence','Unknowns or exclusions','Caller note','Earlier campaign']) {
    element(header,'th',title).scope='col';
  }
  const body=element(table,'tbody');
  for (const [i,{candidate,identity,evidence,caller}] of rows.entries()) {
    const row=element(body,'tr'), c=identity.condition;
    const heading=element(row,'th',(i+1)+'. '+candidate.label);
    heading.scope='row';
    const detail=element(heading,'details');
    element(detail,'summary','Selection '+(identity.index+1));
    element(detail,'pre',JSON.stringify(identity,null,2));
    element(row,'td',c.temperatureK+' K · '+(c.route ? c.route+' · '+c.thicknessM+' m' :
      c.carrierType+' · '+c.densityCm3+' cm⁻³ · '+c.component));
    const evidenceCell=element(row,'td',evidence.value || 'Unknown');
    if (evidence.origin) {
      const provenance=element(evidenceCell,'details');
      element(provenance,'summary','Source and conditions');
      element(provenance,'p',evidence.origin);
    }
    const scope=element(row,'td',words(evidence.status)+(evidence.reason?' · '+words(evidence.reason):''));
    if (evidence.excluded?.length) {
      const excluded=element(scope,'details');
      element(excluded,'summary',evidence.excluded.length+' excluded');
      for (const item of evidence.excluded) element(excluded,'p',item);
    }
    element(row,'td',caller || 'None');
    element(row,'td',candidate.prior+' · '+candidate.reason);
  }
  root.replaceChildren(table);
}

export function mountConditionTable(container,current,read=createConditionReader(),onReset=()=>{},summaryExport=exportDiscoverySummary) {
  const doc=container.ownerDocument;
  const root=element(container,'section');
  root.dataset.independentChainView='';
  root.innerHTML=`<h4>Study candidate conditions</h4>
    <p>Choose live candidates and enter up to eight values per list. Conditions are requests only. Earlier campaign outcomes and optional caller notes stay separate from retained evidence. No ranking or achieved efficiency is inferred.</p>
    <fieldset><legend>Live selections in campaign order</legend><div data-options></div></fieldset>
    <label>Temperatures (K) <input data-temperatures value="300" maxlength="100"></label>
    <fieldset data-solar><legend>Absorbers</legend>
      <label>Report type <select data-route><option value="finite-band">Finite-band screening</option><option value="fixed-model">Fixed-condition model</option></select></label>
      <label>Thicknesses (m) <input data-thicknesses value="1e-6, 2e-6" maxlength="100"></label>
    </fieldset>
    <fieldset data-thermal><legend>Thermoelectrics</legend>
      <label>Carrier <select data-carrier><option>n-type</option><option>p-type</option></select></label>
      <label>Density (cm⁻³) <input data-density value="1e18" maxlength="40"></label>
      <label>Longitudinal component <select data-direction><option>xx</option><option>yy</option><option>zz</option></select></label>
    </fieldset>
    <details><summary>Optional caller observations</summary>
      <p>Generate a template for this exact selection. Only fill source and observation with short text including units. A new template replaces the text. Notes confer no custody.</p>
      <button type="button" data-template>Prepare empty notes</button>
      <label>Caller JSON <textarea data-notes rows="5" maxlength="131072"></textarea></label>
    </details>
    <button type="button" data-check>Review coverage</button>
    <button type="button" data-summary disabled>Prepare pooled summary</button>
    <button type="button" data-stop>Cancel review</button>
    <button type="button" data-clear>Clear selections and inputs</button>
    <label>Pooled summary JSON (copy explicitly; small complementary counts are withheld) <textarea data-export rows="4" readonly></textarea></label>
    <p data-feedback role="status" aria-live="polite"></p>
    <div data-table role="region" tabindex="0" aria-label="Condition coverage results"></div>`;
  const get=name=>root.querySelector('[data-'+name+']');
  const outcomes=element(root,'div');
  outcomes.tabIndex=0;
  outcomes.setAttribute('role','region');
  outcomes.setAttribute('aria-label','Campaign request and candidate outcomes');
  const fields=['temperatures','route','thicknesses','carrier','density','direction'];
  const inputs=()=>Object.fromEntries(fields.map(name=>[name,get(name).value]));
  const listeners=new AbortController();
  let live=null, controller=null, boxes=[], serial=0, reviewed=null, summaryInput=null;
  function invalidate(message='Inputs changed. Review coverage again.') {
    if (reviewed) onReset();
    reviewed=null;
    summaryInput=null;
    ++serial;
    controller?.abort();
    controller=null;
    get('table').replaceChildren();
    outcomes.replaceChildren();
    get('summary').disabled=true;
    get('export').value='';
    get('feedback').textContent=message;
    get('stop').disabled=true;
    get('check').disabled=get('template').disabled=!boxes.some(box=>box.checked && !box.disabled);
  }
  function replace(evidence) {
    live=evidence;
    boxes=[];
    invalidate('Start a live campaign to select candidates.');
    get('notes').value='';
    get('options').replaceChildren();
    root.hidden=!live;
    if (!live) return;
    const rows=studyCandidates(live);
    for (const row of rows) {
      const label=element(get('options'),'label'), box=element(label,'input');
      box.type='checkbox';
      box.disabled=!row.available;
      box.checked=row.available;
      boxes.push(box);
      const title=(boxes.length)+'. '+row.domain+' · '+row.label+' · '+row.prior;
      element(label,'span',title+(row.available?'':' · excluded: '+row.reason));
    }
    get('solar').hidden=!rows.some(r=>r.domain==='photovoltaic' && r.available);
    get('thermal').hidden=!rows.some(r=>r.domain==='thermoelectric' && r.available);
    invalidate(boxes.some(b=>b.checked)?'Ready to inspect exact retained conditions. No reviewed inventory is bundled.':
      'No retained photovoltaic or thermoelectric candidate in this campaign.');
  }
  function plan() {
    if (!live || current()!==live) throw Error('Stale campaign');
    return studyPlan(live,boxes.flatMap((box,i)=>box.checked&&!box.disabled?[i]:[]),inputs());
  }
  function on(target,event,fn) {
    target.addEventListener(event,fn,{signal:listeners.signal});
  }
  for (const event of ['input','change']) on(root,event,ev=>{
    if (ev.target!==get('notes')) get('notes').value='';
    invalidate();
  });
  const invalid='Check positive values, at most eight per list and 64 total points. Regenerate stale notes with both source and observation.';
  on(get('template'),'click',()=>{
    invalidate();
    try { get('notes').value=observationTemplate(plan()); get('feedback').textContent='Template ready. Fill only source and observation.'; }
    catch { get('feedback').textContent=invalid; }
  });
  on(get('stop'),'click',()=>invalidate('Review cancelled. Results cleared.'));
  on(get('summary'),'click',async()=>{
    const input=summaryInput, captured=live, token=serial;
    if (!input || captured!==current()) return;
    get('summary').disabled=true;
    get('feedback').textContent='Preparing the pooled summary…';
    try {
      const value=await summaryExport(input);
      if (token!==serial || input!==summaryInput || captured!==current()) return;
      get('export').value=JSON.stringify(value,null,2);
      get('feedback').textContent='Pooled summary ready. Counts are withheld unless both completed and remaining requests number at least five. No scientific qualification.';
    } catch {
      if (token===serial && input===summaryInput && captured===current())
        get('feedback').textContent='Pooled summary unavailable. Review the exact campaign again.';
    } finally {
      if (token===serial) get('summary').disabled=!summaryInput;
    }
  });
  on(get('clear'),'click',()=>{
    for (const box of boxes) box.checked=false;
    for (const field of ['temperatures','thicknesses','density','notes']) get(field).value='';
    for (const field of ['carrier','route','direction']) get(field).selectedIndex=0;
    invalidate('Selections, inputs and report cleared.');
  });
  on(get('check'),'click',async()=>{
    invalidate('Reviewing exact retained points…');
    const captured=live, token=serial, source=get('notes').value;
    controller=new AbortController();
    const signal=controller.signal;
    const selected=()=>token===serial && !signal.aborted && captured===current();
    try {
      const points=plan(), fields=inputs();
      const retained={campaignSHA256:captured.evidenceSHA256,identities:structuredClone(points.map(p=>p.identity))};
      get('stop').disabled=false;
      get('check').disabled=true;
      const rows=await read(points,source,signal);
      if (!selected()) return;
      let result;
      try { result=await conditionOutcomes(captured,retained,rows,signal); }
      catch { result=null; }
      if (!selected()) return;
      const identities=JSON.stringify(retained.identities);
      if (JSON.stringify(plan().map(p=>p.identity))!==identities ||
          JSON.stringify(rows.map(p=>p.identity))!==identities ||
          captured.evidenceSHA256!==retained.campaignSHA256) {
        invalidate();
        return;
      }
      reviewed=snapshotConditions(captured,points,fields,rows);
      summaryInput={evidence:captured,studyPlan:retained,studyRows:rows};
      get('summary').disabled=false;
      showRows(get('table'),rows);
      if (result) showConditionOutcomes(outcomes,result);
      else outcomes.textContent='Campaign outcomes unavailable. Check the campaign digest and retained point order.';
      const values=rows.filter(r=>r.evidence.value).length;
      get('feedback').textContent=values+' of '+rows.length+' points with retained values. '+(rows.length-values)+
        ' unknown. Zero qualified. Caller notes and prior outcomes are shown separately.';
    } catch {
      if (selected()) invalidate(invalid);
    } finally {
      if (token===serial) {
        controller=null;
        get('stop').disabled=true;
        get('check').disabled=false;
        if (captured!==current()) replace(null);
      }
    }
  });
  replace(null);
  function coverage() {
    if (!reviewed || live!==current()) return null;
    try {
      const identities=plan().map(p=>p.identity);
      if (JSON.stringify(identities)!==JSON.stringify(reviewed.points.map(p=>p.identity))) return null;
      return reviewed;
    } catch { return null; }
  }
  return {replace,coverage,dispose(){ replace(null); listeners.abort(); root.remove(); }};
}
