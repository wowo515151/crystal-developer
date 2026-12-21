import { prepareGmshMesh, gmshRequestHash } from './gmsh-mesh-contract.mjs';

// Only fixed policy categories are retained. No blocked URL, source, or error text is reported.
let violation = '';
self.addEventListener('securitypolicyviolation', event => {
  const directive = event.effectiveDirective;
  const kind = event.blockedURI === 'eval' && directive === 'script-src' ? 'EVAL'
    : event.blockedURI === 'wasm-eval' ? 'WASM'
      : directive === 'worker-src' ? 'WORKER' : directive === 'connect-src' ? 'CONNECT' : 'OTHER';
  if (!violation || kind === 'EVAL') violation = kind;
});

self.addEventListener('message', async ({ data }) => {
  if (!Number.isSafeInteger(data?.id) || data.id < 1) return;
  let code = 'GMSH_BINDING', gmsh, initialized = false;
  try {
    const request = prepareGmshMesh(data.request), hash = await gmshRequestHash(request);
    if (hash !== data.hash || !crossOriginIsolated || typeof SharedArrayBuffer !== 'function'
      || !Number.isSafeInteger(navigator.hardwareConcurrency) || navigator.hardwareConcurrency > 8) throw Error();
    // Observe the runtime's allocations without changing its scheduling or memory arguments.
    let runtimeWorkers = 0, sharedMemory = false;
    const NativeWorker = globalThis.Worker, NativeMemory = WebAssembly.Memory;
    globalThis.Worker = new Proxy(NativeWorker, { construct(target, args, newTarget) {
      const worker = Reflect.construct(target, args, newTarget); runtimeWorkers++; return worker;
    } });
    WebAssembly.Memory = new Proxy(NativeMemory, { construct(target, args, newTarget) {
      const memory = Reflect.construct(target, args, newTarget);
      if (memory.buffer instanceof SharedArrayBuffer) sharedMemory = true;
      return memory;
    } });
    code = 'GMSH_IMPORT';
    const { default: initialize } = await import('../../../assets/solvers/gmsh-0.4.0/gmsh.mjs');
    code = 'GMSH_INIT';
    gmsh = await initialize(); gmsh.initialize(); initialized = true;
    code = 'GMSH_OPTIONS';
    gmsh.option.setNumber('General.Terminal', 0);
    gmsh.option.setNumber('General.NumThreads', request.threads);
    gmsh.option.setNumber('Mesh.MaxNumThreads3D', request.threads);
    gmsh.option.setNumber('Mesh.MeshSizeMin', request.size);
    gmsh.option.setNumber('Mesh.MeshSizeMax', request.size);
    gmsh.option.setNumber('Mesh.ElementOrder', 1);
    gmsh.option.setNumber('Mesh.Algorithm3D', 1);
    code = 'GMSH_GEOMETRY';
    gmsh.model.add('unit-cube');
    gmsh.model.occ.addBox(0, 0, 0, 1, 1, 1); gmsh.model.occ.synchronize();
    if (gmsh.option.getNumber('General.NumThreads') !== request.threads) throw Error();
    self.postMessage({ type: 'started', id: data.id });
    code = 'GMSH_MESH'; gmsh.model.mesh.generate(3);
    code = 'GMSH_RESULT';
    const { nodeTags, coord } = gmsh.model.mesh.getNodes();
    const { elementTypes, elementTags, nodeTags: connectivity } = gmsh.model.mesh.getElements(3);
    if (nodeTags.length < 4 || nodeTags.length > 200000 || coord.length !== 3 * nodeTags.length
      || elementTypes.length !== 1 || elementTypes[0] !== 4 || connectivity.length !== 1
      || elementTags[0].length < 1 || elementTags[0].length > 200000
      || connectivity[0].length !== 4 * elementTags[0].length) throw Error();
    const points = new Map();
    for (let i = 0; i < nodeTags.length; i++) {
      const p = [coord[3*i], coord[3*i+1], coord[3*i+2]];
      if (points.has(nodeTags[i]) || !p.every(v => Number.isFinite(v) && v >= -1e-9 && v <= 1 + 1e-9)) throw Error();
      points.set(nodeTags[i], p);
    }
    let volume = 0;
    for (let i = 0; i < connectivity[0].length; i += 4) {
      const p = Array.from(connectivity[0].slice(i, i + 4), tag => points.get(tag));
      if (p.some(v => !v)) throw Error();
      const [a,b,c] = [1,2,3].map(j => p[j].map((v,k) => v-p[0][k]));
      const v = Math.abs(a[0]*(b[1]*c[2]-b[2]*c[1])-a[1]*(b[0]*c[2]-b[2]*c[0])+a[2]*(b[0]*c[1]-b[1]*c[0])) / 6;
      if (!Number.isFinite(v) || v <= 0) throw Error(); volume += v;
    }
    const result = { hash, nodes: nodeTags.length, tetrahedra: elementTags[0].length, volume,
      runtimeWorkers, sharedMemory, isolated: crossOriginIsolated, threads: request.threads };
    gmsh.finalize(); initialized = false;
    self.postMessage({ type: 'result', id: data.id, result });
  } catch {
    // CSP violation events are queued separately from the rejected import or call.
    await new Promise(resolve => setTimeout(resolve, 50));
    if (violation && ['GMSH_IMPORT', 'GMSH_INIT', 'GMSH_OPTIONS', 'GMSH_GEOMETRY'].includes(code)) code += '_' + violation;
    self.postMessage({ type: 'error', id: data.id, code });
  }
  finally { if (initialized) try { gmsh.finalize(); } catch {} }
});
