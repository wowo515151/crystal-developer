import { inspectDFTBParameterCoverage } from '../../../packages/sdk/src/dftb-parameter-preflight.mjs';
import { inspectRetainedDFTBCompatibility } from '../../../packages/sdk/src/dftb-retained-compatibility.mjs';
import { inspectJson } from '../../../packages/contracts/src/json.ts';

const encoder = new TextEncoder();
const fail = code=>{throw Object.assign(Error('Parameter declarations unavailable.'),{code});};
const bounded = value=>inspectJson(value,{maxBytes:1048576,maxDepth:10,maxNodes:50000,maxArrayLength:1024});
const token = value=>typeof value==='string' && /^[A-Za-z0-9][A-Za-z0-9_.:@+-]{0,99}$/.test(value);
const hex = value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
const display = values=>values.length ? values.join(', ') : 'none';
const disabled = 'Execution unavailable. No archive opened, model admitted or distribution right verified.';

function bindCell(selected,context) {
  if (!selected || !selected.structure?.periodic?.every(axis=>axis===true) ||
      selected.structure.periodic.length!==3 || !hex(selected.structureSHA256) ||
      !hex(selected.pack?.manifestSHA256) || !token(selected.structure.id)) fail('STALE_BINDING');
  if (!context || Array.isArray(context) || Object.keys(context).sort().join(',')!=='charge,level,outputs,purpose,spin')
    fail('INVALID_CONTEXT');
  const sites=selected.structure.sites.map(site=>{
    if (site.species.length!==1 || site.species[0].occupancy!==1) fail('AMBIGUOUS_SITE');
    return { siteId:site.id, element:site.species[0].element };
  });
  return { ...context, structureId:selected.structure.id,structureSHA256:selected.structureSHA256,
    boundary:'periodic-3d',sites,selectedSiteIds:sites.map(site=>site.siteId) };
}

function describe(value) {
  if (value.schema === 'retained-dftb-compatibility@1') return [
    'Pinned retained cohort · '+value.requestCount+' structures · '+value.recordsWithNoDeclaredMethod+' with no declared DFTB method',
    'Distinct record-method pairs: '+value.distinctRecordMethodPairs+' · requested outputs: '+display(value.requestedOutputs),
    'Structure-source rights do not establish parameter-member rights.',
    'Files inspected: '+value.filesInspected+' · archive opened: '+value.archiveOpened+' · solver executed: '+value.solverExecuted,
    'Scientific qualification: '+value.scientificQualification+' · execution available: '+value.executionAvailable+
      ' · eligible to run: '+value.eligibleToRun
  ].join('\n');
  const out=['Metadata review only · '+value.methodId,disabled,
    'Execution available: '+value.executionAvailable+' · solver executed: '+value.solverExecuted+
    ' · rights confirmed: '+value.rightsConfirmed+' · models admitted: '+value.modelsAdmitted];
  for (const target of value.results) {
    out.push('',target.structureId+' · '+target.structureSHA256,
      target.siteCount+' sites · '+target.elements.join(', ')+' · '+target.boundary+' · '+target.level+
        ' · charge '+target.charge+' · spin '+target.spin,
      'All declared sites selected: '+target.completeDeclaredSelection,
      'Request SHA-256 '+target.requestSHA256,
      'Required ordered pairs ('+target.requiredPairs.length+'): '+display(target.requiredPairs));
    if (!target.rows.length) out.push('No supplied release. There is no family to review.');
    for (const row of target.rows) {
      out.push('',row.familyId+' · '+row.release+' · manifest SHA-256 '+row.manifestSHA256,
        'Declaration SHA-256 '+row.declarationSHA256,
        'Parameter compatibility: '+row.parameterCompatibility+' · independent review ready: '+row.independentReviewReady,
        'Provenance: '+(row.sourceRecord??'missing')+' · record SHA-256 '+(row.sourceRecordSHA256??'missing'),
        'Declared licence: '+(row.licenseId??'unavailable')+' · requested use: '+row.requestedUse+
          ' · rights evidence SHA-256 '+(row.rightsEvidenceSHA256??'missing'),
        'Profile evidence: '+display(row.supportingProfileSHA256),
        'Evidence and rights issues: '+display(row.evidenceIssues),
        'Required element terms: '+display(row.requiredElementTerms),
        'Missing elements: '+display(row.missingElements),
        'Missing element terms: '+display(row.missingElementTerms.map(term=>term.join(': '))),
        'Foreign family or release rows: '+display(row.mixed),
        'Missing ordered pairs ('+row.missingPairs.length+'): '+display(row.missingPairs),
        'Missing electronic terms: '+display(row.missingPairTerms.map(term=>term.join(': '))),
        'Missing repulsion: '+display(row.missingRepulsionPairs),
        'Missing force derivatives: '+display(row.missingDerivativePairs));
      for (const output of row.outputReview)
        out.push(output.output+': '+output.decision+' · reasons: '+display(output.reasons));
      out.push('Parameter files opened: '+row.parametersOpened+' · rights verified: '+row.rightsVerified+
        ' · scientifically validated: '+row.scientificValidation+' · runtime available: '+row.runtimeAvailable+
        ' · execution available: '+row.executionAvailable+' · eligible to execute: '+row.eligibleToRun);
    }
  }
  return out.join('\n');
}

export function mountDFTBReviewPanel(el, activeBasis, inspect=inspectDFTBParameterCoverage,
  loadRetainedCohort, inspectCohort=inspectRetainedDFTBCompatibility) {
  const source=el('dftb-source'),direction=el('dftb-direction'),choice=el('dftb-choice');
  const structures=el('dftb-structures'),releases=el('dftb-releases'),run=el('dftb-run');
  const cancel=el('dftb-cancel'),status=el('dftb-status'),report=el('dftb-report');
  let revision=0, staged, pending, disposed=false;
  const retained=()=>source.value==='retained';
  const binding=()=>retained()?activeBasis():undefined;
  const stamp=selected=>selected ? JSON.stringify([selected.structure.id,selected.structureSHA256,
    selected.pack.manifestSHA256,selected.projectRevision,selected.structure.periodic,
    selected.structure.sites.map(site=>[site.id,site.species])]) : '';
  function reset(message,discard=false,erase=false) {
    revision++;
    pending?.abort();
    pending=undefined;
    cancel.disabled=true;
    report.textContent='';
    if (discard) {
      staged=undefined;
      choice.replaceChildren();
      choice.disabled=true;
    }
    if (erase) { structures.value='';releases.value=''; }
    run.disabled=!staged;
    status.textContent=message;
  }
  function sync() {
    if (disposed) return;
    const selected=binding();
    el('dftb-identity').textContent=retained() ? selected ?
      'Bound to '+selected.structure.id+' · '+selected.structureSHA256+' · pack '+selected.pack.manifestSHA256+
        ' · '+selected.structure.sites.length+' retained sites.' : 'Inspect the exact retained crystal before listing choices.' :
      'Caller-declared structures. No retained selection or source authority is inferred.';
    if (staged && (staged.selected!==selected || staged.binding!==stamp(selected)))
      reset('Source or project changed. Inspect the current cell again.',true,true);
  }
  function scopeChanged() {
    if (disposed) return;
    reset('Retained selection or project changed. Previous review cleared.',true,true);
    sync();
  }
  async function listChoices() {
    if (disposed) return;
    reset('Reading supplied declarations…',true);
    const requestRevision=revision;
    sync();
    try {
      const a=structures.value,b=releases.value,selected=binding();
      if (!a.trim() || !b.trim()) fail('MISSING_DECLARATIONS');
      if (a.length+b.length>1048576 || encoder.encode(a).length+encoder.encode(b).length>1048576)
        fail('RESOURCE_LIMIT');
      const declarations=JSON.parse(a), families=JSON.parse(b);
      bounded(declarations); bounded(families);
      const cohort=source.value==='cohort';
      const records=cohort ? await loadRetainedCohort?.() : undefined;
      if (disposed || requestRevision!==revision) return;
      if (cohort && (!Array.isArray(records) || records.length!==28)) fail('COHORT_UNAVAILABLE');
      const requests=retained() ? [bindCell(selected,declarations)] : cohort ? [] : declarations;
      if ((!cohort && (!Array.isArray(requests) || !requests.length || requests.length>12)) ||
          !Array.isArray(families) || families.length>8 ||
          (!cohort && !requests.every(r=>token(r?.structureId) && hex(r.structureSHA256))) ||
          !families.every(f=>token(f?.familyId) && token(f.release) && hex(f.manifestSHA256))) fail('INVALID_CATALOGUE');
      const entries=cohort ? [{lookup:{by:direction.value==='structure'?'structure':'release'},label:'Pinned retained cohort · '+records.length+' structures'}] : direction.value==='structure' ?
        requests.map(r=>({lookup:{by:'structure',structureId:r.structureId},label:r.structureId+' · '+r.structureSHA256})) :
        families.map(f=>({lookup:{by:'release',familyId:f.familyId,release:f.release,manifestSHA256:f.manifestSHA256},
          label:f.familyId+' · '+f.release+' · '+f.manifestSHA256}));
      if (!entries.length) fail('EMPTY_RELEASE_LIST');
      if (new Set(entries.map(e=>e.label)).size!==entries.length) fail('AMBIGUOUS_IDENTITY');
      for(const [index,item] of entries.entries()) {
        const option=choice.ownerDocument.createElement('option');
        option.textContent=item.label;
        option.value=String(index);
        choice.append(option);
      }
      choice.value='0';
      staged={a,b,selected,binding:stamp(selected),requests,families,entries,source:source.value,direction:direction.value,records};
      choice.disabled=false;run.disabled=false;
      status.textContent=entries.length+' exact choices listed. Select one to check all corresponding declarations.';
    } catch(err) {
      reset('Cannot list choices · '+(err?.code==='RESOURCE_LIMIT'?'RESOURCE_LIMIT':
        ['MISSING_DECLARATIONS','STALE_BINDING','INVALID_CONTEXT','AMBIGUOUS_SITE','EMPTY_RELEASE_LIST','AMBIGUOUS_IDENTITY','COHORT_UNAVAILABLE'].includes(err?.code)?
          err.code:'INVALID_DECLARATION')+'. '+disabled,true);
    }
  }
  function current(draft,index) {
    return staged===draft && structures.value===draft.a && releases.value===draft.b &&
      source.value===draft.source && direction.value===draft.direction && choice.value===index &&
      binding()===draft.selected && stamp(draft.selected)===draft.binding;
  }
  async function review() {
    if (disposed) return;
    reset('Reviewing the selected declaration…');
    const draft=staged,index=choice.value;
    if (!draft || !current(draft,index) || !/^(0|[1-9][0-9]?)$/.test(index) || !draft.entries[Number(index)]) {
      reset('Stale selection. List the current declarations again.',true);
      return;
    }
    const token=revision, controller=pending=new AbortController();
    cancel.disabled=false;
    run.disabled=true;
    try {
      const result=draft.source==='cohort' ? await inspectCohort({records:draft.records,
        context:JSON.parse(draft.a),releases:draft.families,lookup:draft.direction},controller.signal) :
        await inspect({selections:draft.requests,releases:draft.families,
          lookup:draft.entries[Number(index)].lookup},controller.signal);
      if (token!==revision || disposed || controller.signal.aborted) return;
      if (!current(draft,index)) { reset('Stale result discarded. List the current declarations again.',true); return; }
      report.textContent=describe(result);
      status.textContent=result.results.reduce((n,x)=>n+x.rows.length,0)+' metadata rows reviewed. '+disabled;
    } catch(err) {
      if (token!==revision || disposed || controller.signal.aborted) return;
      reset('Review unavailable · '+(['RESOURCE_LIMIT','CANCELLED','NOT_FOUND'].includes(err?.code)?
        err.code:'INVALID_DECLARATION')+'. '+disabled,!current(draft,index));
    } finally {
      if (token===revision) { pending=undefined; cancel.disabled=true;run.disabled=!staged; }
    }
  }
  for(const field of [structures,releases,direction]) for(const event of ['input','change'])
    field.addEventListener(event,()=>reset('Supplied bytes or discovery direction changed. List again.',true));
  for(const event of ['input','change']) {
    choice.addEventListener(event,()=>reset('Review the new exact selection.'));
    source.addEventListener(event,()=>{reset('Source changed. Supply the exact matching request.',true,true);sync();});
  }
  el('dftb-index').addEventListener('click',listChoices);
  run.addEventListener('click',review);
  cancel.addEventListener('click',()=>reset('Review cancelled. No report retained.'));
  el('dftb-clear').addEventListener('click',()=>reset('Supplied bytes and report cleared.',true,true));
  sync();
  return { scopeChanged,sync,dispose(){disposed=true;reset('Review closed.',true,true);} };
}
