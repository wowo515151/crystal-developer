import { inspectMotionInversionReview } from '../../../packages/sdk/src/motion-inversion-review.mjs';
import { canonical } from '../../../packages/imports/src/json.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';

const pin=value=>sha256Text(canonical(value));
function describe(rows) {
  return rows.map(row=>{
    const gaps=row.missingSamples.map(p=>
      'sample '+(p.ordinal+1)+' '+p.axis+' '+p.side+' · '+p.reasons.join(', '));
    return [row.stateId||'unidentified state',row.reasons.join(', ')||'Base and refinement rows matched',...gaps].join('\n');
  });
}

// The caller owns the inspected projection and the retained site assignment.
export function bindInversionPanel(el,current) {
  const input=el('inversion-input'),status=el('inversion-status'),run=el('inversion-check'),
    cancel=el('inversion-cancel'),lines=[el('inversion-k'),el('inversion-opposite')];
  if (!input || !status || !run || !cancel || !lines.every(Boolean)) return ()=>{};
  let task=null;
  function clear(message='Comparison cleared. Recheck both branches.') {
    task?.abort();
    task=null;
    cancel.disabled=true;
    run.disabled=false;
    status.textContent=message;
    for (const line of lines) line.textContent='';
  }
  input.oninput=()=>clear();
  cancel.onclick=()=>clear('Comparison cancelled. Your supplied rows are still editable.');
  el('inversion-clear').onclick=()=>{input.value='';clear('Branch inputs and comparison cleared.');};
  run.onclick=async()=>{
    clear('Checking the selected structure and supplied stencils…');
    const controller=new AbortController(),raw=input.value;
    task=controller;cancel.disabled=false;run.disabled=true;
    try {
      const original=current();
      if (!original) throw Error('Inspect a current v2 spinor projection for this ordered site mapping first.');
      if (raw.length>262144) throw Error('Reduce the branch input to 262144 characters.');
      const payload=JSON.parse(raw);
      if (!payload || Object.keys(payload).sort().join(',')!=='branches,derivativeSourceId,derivativeSourceSHA256,frameId,methodId,reciprocalConvention,symmetry')
        throw Error('Supply branches, derivative source identity, frameId, methodId, reciprocalConvention and symmetry.');
      const {branches,derivativeSourceId,derivativeSourceSHA256,methodId,frameId,reciprocalConvention,symmetry}=payload;
      const {selection,report}=original;
      const vectorsAngstrom=selection.structure.lattice.vectors;
      const projection={methodId,frameId,reciprocalConvention,report};
      const selected={structureId:selection.structure.id,structureSHA256:selection.structureSHA256,
        sourceId:report.sourceEvidence.calculationId,sourceSHA256:report.sourceEvidence.fileSHA256,
        derivativeSourceId,derivativeSourceSHA256,
        methodId,frameId,reciprocalConvention,symmetry,
        cellSHA256:await pin({id:selection.structure.id,lattice:{vectors:vectorsAngstrom}}),
        projectionSHA256:await pin(projection)};
      if (task!==controller) return;
      const evidenceSHA256=await sha256Text(original.evidenceText);
      if (task!==controller) return;
      const result=await inspectMotionInversionReview({selected,vectorsAngstrom,projection,branches},controller.signal);
      if (task!==controller) return;
      if (input.value!==raw || current()!==original) return clear();
      const messages=describe(result.rows);
      lines.forEach((line,i)=>line.textContent=messages[i]);
      status.textContent=(result.reasons.length?'Withheld · '+result.reasons.join(', '):
        'Consistent under the supplied spatial inversion assumption only.')+
        ' Cell '+selected.structureId+' · '+selected.structureSHA256+' · '+methodId+' · '+frameId+
        ' · site and projection evidence '+evidenceSHA256;
    } catch(error) {
      if (task===controller) clear(error instanceof SyntaxError?'Repair the JSON and check again.':
        'Check the current v2 projection, two branch bindings and declared inversion. Keep missing observations explicit.');
    } finally {
      if (task===controller) { task=null;run.disabled=false;cancel.disabled=true; }
    }
  };
  return clear;
}
