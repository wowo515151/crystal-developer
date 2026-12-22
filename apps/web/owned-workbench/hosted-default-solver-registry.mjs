let code = 'IMPORT';
try {
  const { getSolver, publicSolverList } = await import('../../../dataviewer/solvers/registry.mjs');
  code = 'DEFAULT';
  if (!publicSolverList().length || getSolver('gansu-lite-h2-rhf') || getSolver('gpujs-webgpu-matmul')) throw Error();
  code = 'OPT_IN';
  const options = { enableGansuRHF: true, enableGpuJsMatmul: true, enableHighsLP: true };
  for (const id of ['gansu-lite-h2-rhf', 'gpujs-webgpu-matmul', 'highs-js-bounded-lp']) {
    if (typeof getSolver(id, options)?.run !== 'function' || !publicSolverList(options).some(x => x.id === id)) throw Error();
  }
  code = 'PASS';
} catch { /* fixed phase only */ }
await fetch('/__registry_result', { method: 'POST', headers: { 'content-type': 'application/json',
  'x-probe-nonce': new URL(location.href).searchParams.get('nonce') }, body: JSON.stringify({ code }) });
