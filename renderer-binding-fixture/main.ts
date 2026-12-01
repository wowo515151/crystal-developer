import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CrystalView } from '../apps/web/src/crystal-view.tsx';
import type { Structure } from '../packages/contracts/generated/dtos.js';
type GL = WebGLRenderingContext | WebGL2RenderingContext;
type Viewer = ReturnType<typeof import('3dmol')['createViewer']>;
type ContextClass = 'WebGLRenderingContext' | 'WebGL2RenderingContext' | 'other' | 'none';
const contextClass = (value: unknown): ContextClass => {
  if (!value || typeof value !== 'object') return 'none';
  const name = (value as { constructor?: { name?: unknown } }).constructor?.name;
  return name === 'WebGLRenderingContext' || name === 'WebGL2RenderingContext' ? name : 'other';
};
const nativeContext = (value: unknown): value is GL =>
  typeof WebGL2RenderingContext !== 'undefined' && value instanceof WebGL2RenderingContext
  || typeof WebGLRenderingContext !== 'undefined' && value instanceof WebGLRenderingContext;
const dimension = (value: number) => Number.isSafeInteger(value) && value >= 0 && value <= 65536 ? value : null;
const rawHost = document.getElementById('raw-host')!, reactHost = document.getElementById('react-host')!;
const rawProbeBridgeKey = '__rendererBindingRawOwnedContext';
const receipt: Record<string, unknown> = { schema: 1, sampleKind: 'synthetic-two-markers', sampleCount: 2, stages: {} };
const stages = receipt.stages as Record<string, unknown>;
let viewer: Viewer | undefined, ownedGL: GL | undefined, reactRoot: Root | undefined;
let rawStarted = false, rawRendered = false, reactStarted = false;
let reactCanvases: HTMLCanvasElement[] = [];
function save() { document.getElementById('receipt')!.textContent = JSON.stringify(receipt); }
function requireValue(value: unknown, code: string): asserts value { if (!value) throw Object.assign(new Error(), { code }); }
function binding(value: unknown) {
  const gl = nativeContext(value) ? value : undefined, canvas = gl?.canvas;
  const htmlCanvas = canvas instanceof HTMLCanvasElement ? canvas : undefined;
  const domCanvases = [...rawHost.querySelectorAll('canvas')];
  return { contextPresent: Boolean(value), contextConstructor: contextClass(value), nativeWebGLInstance: Boolean(gl),
    contextType: gl ? typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext ? 'webgl2' : 'webgl1' : 'unavailable',
    contextLost: gl ? gl.isContextLost() : null, contextLive: gl ? !gl.isContextLost() : false,
    contextCanvasType: htmlCanvas ? 'html-canvas' : typeof OffscreenCanvas !== 'undefined' && canvas instanceof OffscreenCanvas ? 'offscreen-canvas' : canvas ? 'other' : 'none',
    ownedCanvasConnected: htmlCanvas?.isConnected ?? false, hostContainsOwnedCanvas: htmlCanvas ? rawHost.contains(htmlCanvas) : false,
    domCanvasCount: domCanvases.length, domCanvasEqualsOwned: domCanvases.map(item => item === canvas),
    domCanvasConnected: domCanvases.map(item => item.isConnected),
    ownedWidth: canvas ? dimension(canvas.width) : null, ownedHeight: canvas ? dimension(canvas.height) : null,
    domDimensions: domCanvases.map(item => ({ width: dimension(item.width), height: dimension(item.height) })) };
}
const frames = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
function control(id: string, action: () => Promise<void> | void) {
  document.getElementById(id)!.addEventListener('click', () => {
    void Promise.resolve().then(action).catch((error: unknown) => {
      const code = (error as { code?: unknown })?.code;
      receipt.failure = { code: typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(code) ? code : 'FIXTURE_OPERATION_FAILED' };
    }).finally(save);
  });
}
control('raw-start', async () => {
  requireValue(!rawStarted, 'RAW_ALREADY_STARTED'); rawStarted = true;
  const imported = await import('3dmol'), fallback = Reflect.get(imported, 'default') as typeof imported | undefined;
  const library = typeof imported.createViewer === 'function' ? imported : fallback; requireValue(library?.createViewer, 'RAW_RENDERER_UNAVAILABLE');
  viewer = library.createViewer(rawHost, { backgroundColor: '#f7faf8', antialias: true });
  const actual = viewer.getRenderer().getContext(); ownedGL = nativeContext(actual) ? actual : undefined;
  // Explicit synthetic-probe-only bridge for an owned driver JSHandle; the
  // checker removes it immediately. Never used by the production component.
  Object.defineProperty(rawHost, rawProbeBridgeKey, { configurable: true, enumerable: false, value: actual });
  stages.rawInitialized = binding(actual);
});
control('raw-render', async () => {
  requireValue(viewer && !rawRendered, 'RAW_NOT_READY'); rawRendered = true;
  viewer.addModel('2\nSynthetic diagnostic markers only\nNa 0 0 0\nCl 1 1 1\n', 'xyz'); viewer.setStyle({}, { sphere: { radius: 0.45 } });
  viewer.zoomTo(); viewer.render(); await frames();
  const actual = viewer.getRenderer().getContext();
  stages.rawRendered = { ...binding(actual), selectedMarkerCount: viewer.selectedAtoms({}).length,
    contextIdentityPreserved: actual === ownedGL };
});
control('raw-cleanup', async () => {
  requireValue(viewer, 'RAW_NOT_READY'); const gl = ownedGL, extension = gl?.getExtension('WEBGL_lose_context');
  viewer.clear(); extension?.loseContext(); rawHost.replaceChildren();
  if (gl && extension) for (let step = 0; step < 80 && !gl.isContextLost(); step++) await new Promise(resolve => setTimeout(resolve, 25));
  const owned = gl?.canvas; if (owned instanceof HTMLCanvasElement) owned.remove();
  stages.rawCleanup = { lossSupported: Boolean(extension), lossObserved: gl ? gl.isContextLost() : false,
    ownedCanvasDisconnected: owned instanceof HTMLCanvasElement ? !owned.isConnected : owned ? null : true,
    hostChildren: rawHost.childElementCount, domCanvasCount: rawHost.querySelectorAll('canvas').length };
  Reflect.deleteProperty(rawHost, rawProbeBridgeKey);
  viewer = undefined; ownedGL = undefined;
});
const synthetic: Structure = { id: 'structure:synthetic-binding-fixture', kind: 'structure', phaseId: 'phase:synthetic-binding-fixture',
  lattice: { convention: 'row_vectors', unit: 'angstrom', vectors: [[3, 0, 0], [0, 3, 0], [0, 0, 3]] }, periodic: [true, true, true],
  sites: [{ id: 'site:one', fractional: [0, 0, 0], species: [{ element: 'Na', occupancy: 1 }] },
    { id: 'site:two', fractional: [1 / 3, 1 / 3, 1 / 3], species: [{ element: 'Cl', occupancy: 1 }] }], symmetry: {},
  provenance: { origin: 'synthetic_fixture', extraction: 'direct_record', review: 'unreviewed', phaseMatch: 'unresolved', sources: [],
    methodId: 'fixture:renderer-binding', methodVersion: '1', inputIds: [], limitations: ['Synthetic markers only; no scientific identity or material-property evidence.'] } };
control('react-start', () => {
  requireValue(!reactStarted, 'REACT_ALREADY_STARTED'); reactStarted = true; reactRoot = createRoot(reactHost);
  reactRoot.render(createElement(CrystalView, { structure: synthetic, unitCell: true, repeat: [1, 1, 1] })); stages.reactMounted = { requested: true };
});
control('react-inspect', () => {
  const host = reactHost.querySelector<HTMLElement>('[data-testid="crystal-view"]'); requireValue(host, 'REACT_HOST_MISSING');
  reactCanvases = [...host.querySelectorAll('canvas')];
  const status = host.dataset.renderStatus, geometry = host.dataset.geometryHash, count = Number(host.dataset.atomCount);
  stages.reactRendered = { status: status === 'rendered' || status === 'failed' || status === 'loading' ? status : 'unavailable',
    nativeWebGLMarker: host.dataset.webgl === 'true', originalFixtureIdentityMatches: host.dataset.originalId === synthetic.id,
    displayedMarkers: Number.isSafeInteger(count) && count >= 0 && count <= 8 ? count : null,
    geometrySHA256: geometry && /^[a-f0-9]{64}$/.test(geometry) ? geometry : null,
    domCanvasCount: reactCanvases.length, domCanvasConnected: reactCanvases.map(canvas => canvas.isConnected),
    domDimensions: reactCanvases.map(canvas => ({ width: dimension(canvas.width), height: dimension(canvas.height) })),
    privateOwnedContextBinding: 'not-exposed-by-component; not-inferred-from-DOM' };
});
control('react-cleanup', async () => {
  requireValue(reactRoot, 'REACT_NOT_READY'); reactRoot.unmount(); reactRoot = undefined; await frames();
  stages.reactCleanup = { hostChildren: reactHost.childElementCount, domCanvasCount: reactHost.querySelectorAll('canvas').length,
    heldDomCanvasesDisconnected: reactCanvases.every(canvas => !canvas.isConnected),
    privateContextLoss: 'not-directly-observed; component-owned-cleanup-only' };
});
save();
