import { canonical, freeze, object } from '../../../packages/imports/src/json.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { studyPlan } from './condition-study.mjs';

const format='generated-condition-coverage@1';
function check(ok) {
  if (!ok) throw Error('Condition history unavailable.');
}
const digest=x=>typeof x==='string' && /^[a-f0-9]{64}$/.test(x);
const reason=x=>typeof x==='string' && /^[A-Z][A-Z0-9_]{0,79}$/.test(x);
const same=(a,b)=>canonical(a)===canonical(b);
const controls=['temperatures','thicknesses','route','carrier','direction','density'];

// Discard free text, reported values, model payloads, source IDs and disclosure bodies.
function coverage(row) {
  const {status,reason:code,excluded=[]}=row.evidence;
  const reasons=excluded.map(item=>item.slice(item.lastIndexOf(' ')+1));
  check(reasons.length<=256 && reasons.every(reason));
  if (status==='reported' || status==='conditional-pf-and-zt') {
    return {state:'historical-value-withheld',reason:'VALUE_NOT_PORTABLE',reasons};
  }
  return {state:'unknown',reason:reason(code)?code:'INCOMPLETE_COVERAGE',reasons};
}

export function snapshotConditions(campaign,points,input,rows) {
  const indices=[...new Set(points.map(p=>p.identity.index))];
  const expected=studyPlan(campaign,indices,input);
  check(expected.length===rows.length && same(expected,points));
  const used=new Set(['temperatures']);
  for(const p of points) {
    const solar=p.candidate.domain==='photovoltaic';
    for(const key of solar?['route','thicknesses']:['carrier','direction','density']) used.add(key);
  }
  const fields=Object.fromEntries(controls.map(key=>[key,used.has(key)?input[key].trim():'']));
  const report={format,campaignSHA256:campaign.evidenceSHA256,indices,fields,
    points:rows.map((row,i)=>{
      check(same(row.identity,expected[i].identity));
      return {identity:expected[i].identity,coverage:coverage(row)};
    })};
  return freeze(report);
}

function verifyPoints(report,campaign) {
  object(report,['format','campaignSHA256','indices','fields','points']);
  check(report.format===format && digest(report.campaignSHA256) &&
    report.campaignSHA256===campaign.evidenceSHA256 && Array.isArray(report.indices) &&
    Array.isArray(report.points) && report.points.length>0 && report.points.length<=64);
  object(report.fields,controls);
  check(controls.every(k=>typeof report.fields[k]==='string' && report.fields[k].length<=100));
  const planned=studyPlan(campaign,report.indices,report.fields);
  check(planned.length===report.points.length);
  const solar=planned.some(p=>p.candidate.domain==='photovoltaic');
  const transport=planned.some(p=>p.candidate.domain==='thermoelectric');
  if(!solar) check(report.fields.route==='' && report.fields.thicknesses==='');
  if(!transport) check(report.fields.direction==='' && report.fields.carrier==='' && report.fields.density==='');
  for (const [index,point] of report.points.entries()) {
    object(point,['identity','coverage']);
    check(same(planned[index].identity,point.identity));
    const c=point.coverage;
    object(c,['state','reason','reasons']);
    check((c.state==='unknown' && reason(c.reason) && c.reason!=='VALUE_NOT_PORTABLE' ||
      c.state==='historical-value-withheld' && c.reason==='VALUE_NOT_PORTABLE') &&
      Array.isArray(c.reasons) && c.reasons.length<=256 && c.reasons.every(reason));
  }
}

export function conditionProjection(data,project,inspection) {
  inspectJson(data,{maxBytes:262144,maxDepth:14,maxNodes:25000,maxArrayLength:256,maxProperties:32});
  object(data,['projectId','revision','recordSHA256','report']);
  check(project.id===data.projectId && project.revision===data.revision && digest(data.recordSHA256));
  const matches=inspection.entries.filter(entry=>entry.status==='integrity-checked-untrusted' &&
    entry.record.sha256===data.recordSHA256);
  check(matches.length===1);
  const record=matches[0].record;
  check(record.projectId===project.id && Number.isSafeInteger(record.baseRevision) &&
    record.baseRevision>=1 && record.baseRevision+1===project.revision);
  verifyPoints(data.report,record.evidence);
  return freeze(JSON.parse(JSON.stringify(data)));
}

export function compareConditions(saved,current,activeProject) {
  if (!saved) return 'No coverage report in this package.';
  if (!activeProject) return 'No active project for comparison.';
  if (saved.projectId!==activeProject.id || saved.revision!==activeProject.revision)
    return 'Project or revision differs.';
  if (!current) return 'No current saved campaign and reviewed selection.';
  if (saved.recordSHA256!==current.recordSHA256 || saved.report.campaignSHA256!==current.report.campaignSHA256)
    return 'Saved campaign differs.';
  const recorded=saved.report.points,live=current.report.points;
  if (recorded.length!==live.length) return 'Point counts differ.';
  const mismatch=recorded.findIndex((point,i)=>!same(point.identity,live[i].identity));
  if (mismatch>=0) return 'Selection, condition or order differs at point '+(mismatch+1)+'.';
  const changed=recorded.filter((p,i)=>!same(p.coverage,live[i].coverage)).length;
  return 'Same declared requests. '+changed+' coverage statements differ. Historical claims remain untrusted.';
}
