import { lennardJonesPairEnergy } from '../../dataviewer/solvers/adapters/lammps-lj-contract.mjs';

// Fixed authored fixture. The reference is independent of the upstream GPU kernel.
export const input={schema:1,sourceId:'authored-periodic-4',units:'reduced-lj',model:'lj-cut-shifted',box:[12,12,12],
  particles:[{id:'a',type:0,position:[0.25,5,5]},{id:'b',type:0,position:[11,5,5]},
    {id:'c',type:0,position:[2.05,5.4,5.1]},{id:'d',type:0,position:[6,5,5]}],epsilon:1.2,sigma:0.9,cutoff:2.8};

export function evaluatedInput() {
  return {positions:input.particles.map(p=>({id:p.id,xyz:p.position.map(Math.fround)})),
    parameters:{epsilon:Math.fround(input.epsilon),sigma:Math.fround(input.sigma),
      cutoff:Math.fround(input.cutoff),box:input.box.map(Math.fround)}};
}

export function reference() {
  const {positions,parameters:{epsilon,sigma,cutoff,box}}=evaluatedInput();
  const forces=positions.map(p=>({id:p.id,xyz:[0,0,0]}));
  let energy=0,includedPairs=0,excludedPairs=0,periodicPairs=0;
  const shift=lennardJonesPairEnergy(cutoff,epsilon,sigma);
  for(let i=0;i<positions.length;i++) for(let j=0;j<i;j++) {
    let wrapped=false;
    const d=positions[i].xyz.map((x,k)=>{
      const delta=x-positions[j].xyz[k], image=Math.round(delta/box[k]);
      if(image!==0) wrapped=true;
      return delta-box[k]*image;
    });
    const r=Math.hypot(...d);
    if(r>=cutoff) {excludedPairs++;continue;}
    includedPairs++;if(wrapped) periodicPairs++;
    energy+=lennardJonesPairEnergy(r,epsilon,sigma)-shift;
    const q=(sigma/r)**6, factor=24*epsilon*(2*q*q-q)/(r*r);
    for(let k=0;k<3;k++) {const f=factor*d[k];forces[i].xyz[k]+=f;forces[j].xyz[k]-=f;}
  }
  return {energy,forces,includedPairs,excludedPairs,periodicPairs};
}
