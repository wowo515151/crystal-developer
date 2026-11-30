import type { Adapter } from './shared';

const mode = new URL(location.href).searchParams.get('mode') ?? 'monaco';
const api = {
  ready: false,
  compilerVersion: '',
  error: undefined as string | undefined,
  renderDiagnostics: undefined as unknown,
  compile: async (_source: string): Promise<any> => { throw new Error('Compiler not ready'); },
  quickjs,
  crystal
};
(globalThis as any).compatibilityProbe = api;
let adapter: Adapter;
let queue = Promise.resolve();
async function initialize() {
  if (mode !== 'monaco' && mode !== 'standalone') throw new Error('Unknown compiler adapter');
  const module = mode === 'monaco' ? await import('./monaco-adapter') : await import('./standalone-adapter');
  adapter = await module.createAdapter();
  api.compilerVersion = adapter.compilerVersion;
  api.compile = source => {
    if (typeof source !== 'string' || source.length > 100_000) return Promise.reject(new Error('Compile source exceeds fixture bounds'));
    const operation = queue.then(() => adapter.compile(source));
    queue = operation.then(() => undefined, () => undefined);
    return operation;
  };
  api.ready = true;
  document.querySelector('#status')!.textContent = mode + ': TypeScript ' + api.compilerVersion;
}
window.addEventListener('pagehide', () => adapter?.dispose(), { once: true });
initialize().catch(error => {
  api.error = error instanceof Error ? error.message : String(error);
  document.querySelector('#status')!.textContent = api.error;
  console.error(error);
});

async function quickjs(): Promise<{ value: number; variant: string }> {
  const module = await import('./quickjs-client');
  return module.quickjs();
}
let crystalPromise: Promise<{ atoms: number; webgl: boolean }> | undefined;
function crystal(): Promise<{ atoms: number; webgl: boolean }> {
  return crystalPromise ??= renderCrystal();
}
async function renderCrystal() {
  const imported = await import('3dmol');
  const mol = typeof imported.createViewer === 'function' ? imported : (imported as any).default;
  const container = document.querySelector('#crystal') as HTMLElement;
  const viewer = mol.createViewer(container, { backgroundColor: 'white', antialias: true });
  const syntheticCIF = `data_synthetic_two_site_fixture
_cell_length_a 5.64
_cell_length_b 5.64
_cell_length_c 5.64
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
_symmetry_space_group_name_H-M 'P 1'
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
Na1 Na 0 0 0
Cl1 Cl 0.5 0.5 0.5
`;
  viewer.addModel(syntheticCIF, 'cif', { doAssembly: false });
  viewer.setStyle({}, { sphere: { radius: 0.5 } });
  viewer.zoomTo();
  viewer.render();
  await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  const atoms = viewer.selectedAtoms({}).length;
  const canvases = [...container.querySelectorAll('canvas')];
  // Pinned 3dmol3 uses OffscreenCanvas WebGL plus a visible bitmaprenderer.
  // Use its public renderer accessor rather than probing the presentation canvas.
  const gl = viewer.getRenderer().getContext();
  const webgl = Boolean(gl && !gl.isContextLost() &&
    ((typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext) ||
     (typeof WebGLRenderingContext !== 'undefined' && gl instanceof WebGLRenderingContext)));
  api.renderDiagnostics = { atoms, webgl, canvasCount: canvases.length,
    contextVersion: webgl ? gl.getParameter(gl.VERSION) : null,
    offscreen: typeof OffscreenCanvas !== 'undefined' && gl?.canvas instanceof OffscreenCanvas,
    canvases: canvases.map(canvas => ({ width: canvas.width, height: canvas.height })) };
  if (atoms !== 2 || !webgl) throw new Error('Synthetic two-site CIF rendering mismatch: ' + JSON.stringify(api.renderDiagnostics));
  return { atoms, webgl };
}
