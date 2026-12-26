import { reportDiscoveryAttrition } from '../../../packages/chains/src/discovery-attrition.mjs';

// The plan is captured by the caller before review. Never infer it from the returned rows.
export async function conditionOutcomes(evidence,studyPlan,studyRows,signal) {
  const report=await reportDiscoveryAttrition({evidence,studyPlan,studyRows},signal);
  if (report.studyOrder!=='matched-plan' || report.evidenceSHA256!==studyPlan.campaignSHA256)
    throw Error('Study identity mismatch');
  const rows=[];
  for (const request of report.requests) {
    rows.push([request.entryId,request.status,request.reason ?? '—',request.stop ?? 'Unknown',
      request.visited,request.unvisited ?? 'Unknown']);
  }
  const visits=report.decisions.map(d=>[
    d.entryId,d.traversalIndex,d.disposition,d.outcome,d.reason,
    d.conditionPoints.map(p=>String(p.ordinal+1)).join(', ') || '—'
  ]);
  return {digest:report.evidenceSHA256,rows,visits};
}

export function showConditionOutcomes(root,result) {
  const add=(parent,name,text)=>{
    const node=root.ownerDocument.createElement(name);
    node.textContent=text;
    parent.append(node);
    return node;
  };
  const table=(title,columns,rows)=>{
    const grid=add(root,'table','');
    add(grid,'caption',title);
    const head=add(add(grid,'thead',''),'tr','');
    for (const label of columns) add(head,'th',label);
    const body=add(grid,'tbody','');
    for (const cells of rows) {
      const row=add(body,'tr','');
      for (const cell of cells) add(row,'td',String(cell));
    }
  };
  add(root,'h4','Where campaign requests stopped');
  add(root,'p','Campaign SHA-256 '+result.digest);
  add(root,'p','Hypothetical designs from declared prototypes. Authored and acquired source counts are unavailable. A retained design still needs validation.');
  table('Requested selections ('+result.rows.length+')',
    ['Entry','Status','Reason','Traversal stop','Visited','Unvisited'],result.rows);
  table('Visited tuples and corresponding condition rows',
    ['Entry','Tuple visit (from 0)','Generation','Assessment','Reason','Condition rows (from 1)'],result.visits);
}
