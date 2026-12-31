const nonce = new URL(location.href).searchParams.get('nonce');
const report = { version: 1, secureContext: isSecureContext, api: !!navigator.gpu, adapter: false, info: null, features: [], limits: {}, device: false, compute: false, error: null };
const safe = value => typeof value === 'string' ? value.replace(/[^a-zA-Z0-9 ._+()/-]/g, '').slice(0, 96) : '';
let device;
try {
  if (navigator.gpu) {
    // Only the hosted software control may allocate a device on this page.
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'low-power' });
    if (adapter) {
      report.adapter = true;
      const info = adapter.info;
      report.info = { vendor: safe(info?.vendor), architecture: safe(info?.architecture), device: safe(info?.device), description: safe(info?.description), fallback: typeof info?.isFallbackAdapter === 'boolean' ? info.isFallbackAdapter : typeof adapter.isFallbackAdapter === 'boolean' ? adapter.isFallbackAdapter : null };
      report.features = [...adapter.features].filter(x => /^[a-z0-9-]{1,64}$/.test(x)).sort().slice(0, 128);
      for (const key of ['maxBufferSize','maxComputeWorkgroupSizeX','maxComputeInvocationsPerWorkgroup','maxStorageBufferBindingSize']) {
        const n = adapter.limits[key]; if (Number.isSafeInteger(n) && n >= 0) report.limits[key] = n;
      }
      if (report.info.fallback !== true || !/swiftshader/i.test(Object.values(report.info).join(' '))) throw Error();
      device = await adapter.requestDevice(); report.device = true;
      device.pushErrorScope('validation');
      const input = device.createBuffer({size: 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC});
      const output = device.createBuffer({size: 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ});
      const shader = 'struct Data { v: array<u32, 4>, } @group(0) @binding(0) var<storage, read_write> data: Data; @compute @workgroup_size(4) fn main(@builtin(global_invocation_id) id: vec3<u32>) { data.v[id.x] = id.x * 3u + 1u; }';
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(shader));
      report.shaderSHA256 = [...new Uint8Array(hash)].map(x => x.toString(16).padStart(2,'0')).join('');
      const module = device.createShaderModule({code: shader});
      const pipeline = await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'main'}});
      const bind = device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:input}}]});
      const encoder = device.createCommandEncoder(); const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline); pass.setBindGroup(0,bind); pass.dispatchWorkgroups(1); pass.end();
      encoder.copyBufferToBuffer(input,0,output,0,16); device.queue.submit([encoder.finish()]);
      await output.mapAsync(GPUMapMode.READ);
      const values = [...new Uint32Array(output.getMappedRange())]; output.unmap();
      const error = await device.popErrorScope();
      report.compute = !error && values.length === 4 && values.every((v,i) => v === i*3+1);
      input.destroy(); output.destroy();
      if (error) report.error = 'VALIDATION';
    } else report.error = 'NO_ADAPTER';
  } else report.error = 'NO_API';
} catch (e) {
  report.error = ['Error','TypeError','OperationError','GPUValidationError','AbortError','NotSupportedError'].includes(e?.name) ? e.name : 'UNCLASSIFIED';
} finally { device?.destroy(); }
await fetch('/result', {method:'POST', headers:{'content-type':'application/json','x-probe-nonce':nonce}, body:JSON.stringify(report)});
