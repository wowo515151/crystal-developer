// Opt-in, supplied-coordinate, orthorhombic single-species shifted LJ contract.
const keys = ['schema','sourceId','units','model','box','particles','epsilon','sigma','cutoff'];
const finite = (x, lo, hi) => typeof x === 'number' && Number.isFinite(x) && x >= lo && x <= hi;
export function validateWebgpuMdLJ(value) {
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
