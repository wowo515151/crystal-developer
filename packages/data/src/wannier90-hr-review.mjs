const bad=code=>{throw Object.assign(Error('Wannier90 intake withheld.'),{code})};
const digest=async text=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))].map(x=>x.toString(16).padStart(2,'0')).join('');
export async function inspectWannier90Hr(text, expected, options={}) {
  if(typeof text!=='string'||new TextEncoder().encode(text).length>16*1024*1024) bad('RESOURCE_LIMIT');
  if(options.wsvecText!==undefined) bad('WSVEC_UNSUPPORTED');
  if(!expected||!Array.isArray(expected.siteOrder)||!Array.isArray(expected.basisCentres)||expected.basisCentres.length===0||!['preweighted-expanded','raw-degeneracy'].includes(expected.translationConvention)||!Array.isArray(expected.cellRows)||expected.cellRows.length!==3) bad('BINDING_REQUIRED');
  const lines=text.trim().split(/\r?\n/); if(lines.length<4) bad('MALFORMED_HR');
  const nw=Number(lines[1].trim()), nr=Number(lines[2].trim()); if(!Number.isSafeInteger(nw)||nw<1||!Number.isSafeInteger(nr)||nr<1) bad('MALFORMED_HR');
  const deg=lines.slice(3,3+nr).flatMap(x=>x.trim().split(/\s+/).map(Number)); if(deg.length!==nr||deg.some(x=>!Number.isSafeInteger(x)||x<1)) bad('MALFORMED_DEGENERACY');
  const data=lines.slice(3+nr); if(data.length!==nr*nw*nw) bad('INCOMPLETE_HR'); const rows=[],seen=new Set();
  for(const line of data){const x=line.trim().split(/\s+/);if(x.length!==7)bad('MALFORMED_HR_ROW');const [a,b,c,i,j,re,im]=x.map(Number);if(![a,b,c,i,j,re,im].every(Number.isFinite)||!Number.isSafeInteger(i)||!Number.isSafeInteger(j)||i<1||j<1||i>nw||j>nw)bad('MALFORMED_HR_ROW');const key=[a,b,c,i,j].join(',');if(seen.has(key))bad('DUPLICATE_HR_ROW');seen.add(key);rows.push({R:[a,b,c],i,j,re,im});}
  for(const r of rows){const reverse=rows.find(x=>x.i===r.j&&x.j===r.i&&x.R.every((v,k)=>v===-r.R[k]));if(!reverse||Math.abs(reverse.re-r.re)>1e-8||Math.abs(reverse.im+r.im)>1e-8)bad('HERMITICITY_FAILED');}
  if(expected.basisCentres.length!==nw||expected.siteOrder.length===0)bad('BASIS_BINDING_MISMATCH');
  return {schema:'wannier90-hr-review@1',sourceSHA256:await digest(text),wannierCount:nw,translationCount:nr,degeneracies:deg,translationConvention:expected.translationConvention,rows,cellRows:expected.cellRows,siteOrder:expected.siteOrder,basisCentres:expected.basisCentres,wsvec:'not supplied; mesh corrections unavailable',positionOperator:'not supplied',sourceVerified:false,rightsVerified:false,solverExecuted:false,bandFidelity:'not assessed',scope:'Parsed supplied hr.dat only; no interpolation or solving.'};
}
