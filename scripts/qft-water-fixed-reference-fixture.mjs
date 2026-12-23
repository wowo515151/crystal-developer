import {runQftRHFSTO3G} from '../dataviewer/solvers/adapters/qft-rhf-sto3g-adapter.mjs';
const nonce=new URL(location.href).searchParams.get('nonce');
let report;
try {
 const input={xyzText:'3\nH2O initial Gaussian 09 geometry\nO 0.000000 0.000000 0.000000\nH 0.000000 0.000000 1.000000\nH 0.000000 1.000000 0.000000',charge:0,multiplicity:1,basis:'STO-3G'};
 const result=await runQftRHFSTO3G(input);
 const metric=label=>result.metrics.find(m=>m.label===label)?.value;
 report={ok:true,totalEh:metric('RHF total energy (electronic + nuclear)'),electronicEh:metric('Electronic energy'),nuclearEh:metric('Nuclear repulsion energy'),converged:metric('RHF convergence'),electrons:metric('Electron count'),basisFunctions:metric('Basis functions'),structure:result.structure,provenance:result.provenance};
} catch(error){report={ok:false,reason:String(error?.message||error).slice(0,160)};}
await fetch('/result',{method:'POST',headers:{'content-type':'application/json','x-fixture-nonce':nonce},body:JSON.stringify(report)});
