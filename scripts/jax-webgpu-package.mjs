// Fixed hosted-only package staging. No install, lifecycle hooks, or local writes.
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';

export const jaxIntegrity = 'sha512-j9RwRBCNbZvjoDBPorOYzR+sVKfNlHCOTeyCTgCeG7uw5o6khlsgQuHHP5oJxrPu8UyzfeVEeORHHdaKS4bHtQ==';
const check = (value, code) => { if (!value) throw Error(code); };
export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export async function readJaxPackage() {
  const response = await fetch('https://registry.npmjs.org/@jax-js/jax/-/jax-0.1.30.tgz', {
    redirect:'error', signal:AbortSignal.timeout(30000) });
  check(response.ok && response.body, 'HTTP');
  const reader=response.body.getReader(), chunks=[]; let length=0;
  try { for (;;) { const {value,done}=await reader.read(); if(done) break;
    length+=value.length; check(length<=5000000,'SIZE'); chunks.push(Buffer.from(value)); } }
  finally { await reader.cancel().catch(()=>{}); }
  const packed=Buffer.concat(chunks);
  check('sha512-'+createHash('sha512').update(packed).digest('base64')===jaxIntegrity,'INTEGRITY');
  const tar=gunzipSync(packed,{maxOutputLength:4000000}), files=new Map();
  for(let offset=0;offset+512<=tar.length;) {
    const header=tar.subarray(offset,offset+512); offset+=512;
    if(header.every(b=>b===0)) break;
    const field=(a,b)=>header.subarray(a,b).toString('utf8').replace(/\0.*$/s,'');
    const path=field(0,100), prefix=field(345,500), type=field(156,157), octal=field(124,136).trim();
    check(!prefix && /^package\/[A-Za-z0-9_./-]+$/.test(path) && !path.split('/').includes('..')
      && /^[0-7]+$/.test(octal) && (type==='' || type==='0' || type==='5'), 'TAR_PATH');
    const size=parseInt(octal,8); check(size<=3000000 && offset+size<=tar.length,'TAR_SIZE');
    if(type!=='5') { const name=path.slice(8); check(name && !files.has(name) && files.size<32,'TAR_COUNT');
      files.set(name,tar.subarray(offset,offset+size)); }
    offset+=Math.ceil(size/512)*512;
  }
  const p=JSON.parse(files.get('package.json')?.toString('utf8')??'null');
  check(p?.name==='@jax-js/jax' && p.version==='0.1.30' && p.license==='MIT'
    && p.exports?.['.']?.import==='./dist/index.js' && !Object.keys(p.dependencies??{}).length
    && !Object.keys(p.optionalDependencies??{}).length && files.has('dist/index.js'),'PACKAGE');
  return files;
}
