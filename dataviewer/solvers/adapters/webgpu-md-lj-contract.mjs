// Opt-in, supplied-coordinate, orthorhombic single-species shifted LJ contract.
const keys = ['schema','sourceId','units','model','box','particles','epsilon','sigma','cutoff'];
const finite = (x, lo, hi) => typeof x === 'number' && Number.isFinite(x) && x >= lo && x <= hi;

// Snapshot ordinary wire data through descriptors. Never call getters or toJSON.
function snapshotLJInput(input) {
  let nodes=0, characters=0;
  const active=new WeakSet();
  const invalid=()=>{throw new TypeError('Shifted-LJ requests must be ordinary JSON data.');};
  function copy(value,depth) {
    if(++nodes>512 || depth>6) throw new RangeError('Shifted-LJ request exceeds the input limit.');
    if(value===null || typeof value==='boolean') return value;
    if(typeof value==='number') {if(!Number.isFinite(value)) invalid();return value;}
    if(typeof value==='string') {
      characters+=value.length;
      if(characters>4096) throw new RangeError('Shifted-LJ request exceeds the input limit.');
      return value;
    }
    if(typeof value!=='object' || active.has(value)) return invalid();
    const array=Array.isArray(value), proto=Object.getPrototypeOf(value);
    if(array ? proto!==Array.prototype : proto!==Object.prototype && proto!==null) invalid();
    active.add(value);
    const own=Reflect.ownKeys(value);
    let result;
    if(array) {
      const length=Object.getOwnPropertyDescriptor(value,'length')?.value;
      if(!Number.isSafeInteger(length) || length<0 || length>32 || own.length!==length+1) invalid();
      result=new Array(length);
      Object.defineProperty(result,'toJSON',{value:undefined});
      for(let i=0;i<length;i++) {
        const d=Object.getOwnPropertyDescriptor(value,String(i));
        if(!d || !Object.hasOwn(d,'value') || !d.enumerable) invalid();
        result[i]=copy(d.value,depth+1);
      }
    } else {
      if(own.length>9) invalid();
      result=Object.create(null);
      for(const key of own) {
        if(typeof key!=='string' || ['__proto__','prototype','constructor','toJSON'].includes(key)) invalid();
        const d=Object.getOwnPropertyDescriptor(value,key);
        if(!d || !Object.hasOwn(d,'value') || !d.enumerable) invalid();
        characters+=key.length;
        if(characters>4096) throw new RangeError('Shifted-LJ request exceeds the input limit.');
        result[key]=copy(d.value,depth+1);
      }
    }
    active.delete(value);
    return result;
  }
  const snapshot=copy(input,0);
  if(new TextEncoder().encode(JSON.stringify(snapshot)).length>16384)
    throw new RangeError('Shifted-LJ request exceeds the input limit.');
  return snapshot;
}

export function validateWebgpuMdLJ(value) {
  value=snapshotLJInput(value);
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== keys.length ||
      keys.some(k => !Object.hasOwn(value,k))) throw new TypeError('Expected the closed shifted-LJ request.');
  if (value.schema !== 1 || value.units !== 'reduced-lj' || value.model !== 'lj-cut-shifted' ||
      typeof value.sourceId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value.sourceId)) throw new TypeError('Unsupported source, units or model.');
  const { box, particles, epsilon, sigma, cutoff } = value;
  if (!finite(epsilon,0.5,1.5) || !finite(sigma,0.75,1.25) || !finite(cutoff,2.5,3.5) ||
      !Array.isArray(box) || box.length !== 3 || box.some(x => !finite(x,3*(cutoff+0.3),24)) ||
      !Array.isArray(particles) || particles.length < 2 || particles.length > 32) throw new RangeError('Unsupported bounds or orthorhombic cell.');
  const ids = new Set();
  const copy = particles.map(p => {
    if (!p || typeof p !== 'object' || Array.isArray(p) || Object.keys(p).length !== 3 ||
        !Object.hasOwn(p,'id') || !Object.hasOwn(p,'type') || !Object.hasOwn(p,'position') ||
        typeof p.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/.test(p.id) || ids.has(p.id) || p.type !== 0 ||
        !Array.isArray(p.position) || p.position.length !== 3 || p.position.some((x,i) => !finite(x,0,box[i]) || x === box[i])) throw new TypeError('Unsupported particle identity, species or position.');
    ids.add(p.id); return { id:p.id, type:0, position:[...p.position] };
  });
  for (let i=0;i<copy.length;i++) for (let j=0;j<i;j++) {
    const d=copy[i].position.map((x,k) => { const v=x-copy[j].position[k]; return v-box[k]*Math.round(v/box[k]); });
    if (Math.hypot(...d) < 0.8*sigma) throw new RangeError('Overlapping or too-close particles are outside the bounded model.');
  }
  // N <= 32 bounds complete full neighbor lists and the upstream 64-atom cell capacity.
  return Object.freeze({schema:1,sourceId:value.sourceId,units:'reduced-lj',model:'lj-cut-shifted',
    box:Object.freeze([...box]),particles:Object.freeze(copy.map(p => Object.freeze({...p,position:Object.freeze(p.position)}))),epsilon,sigma,cutoff});
}
export async function webgpuMdInputIdentity(request) {
  const bytes = new TextEncoder().encode(JSON.stringify(validateWebgpuMdLJ(request)));
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');
}
