import assert from 'node:assert/strict';
import test from 'node:test';
import { installCanvasBindingObserver } from './r1-canvas-binding.mjs';
const bridgeKey = '__cd_canvas_binding_' + 'a'.repeat(32);
/** First-party behavioral stubs only; these tests cannot prove browser graphics. */
function fixture({ transfer = true, offscreen = true } = {}) {
  const originalCalls = [], nativeFailure = Object.assign(new Error('First-party stub failure'), { code: 'STUB_NATIVE_FAILURE' });
  class GL1 {
    constructor(canvas) { this.canvas = canvas; this.lost = false; }
    isContextLost() { return this.lost; }
    getExtension(name) { return name === 'WEBGL_lose_context' ? { loseContext: () => { this.lost = true; } } : null; }
  }
  class GL2 extends GL1 {}
  class Offscreen {
    constructor() { this.width = 800; this.height = 500; }
    getContext(...args) {
      originalCalls.push({ receiver: this, method: 'offscreen', args });
      if (args[0] === 'throw') throw nativeFailure;
      if (args[0] === '2d') return { canvas: this, kind: '2d' };
      if (args[0] !== 'webgl' && args[0] !== 'webgl2') return null;
      return this.context ??= new (args[0] === 'webgl2' ? GL2 : GL1)(this);
    }
  }
  class HTML {
    constructor() { this.width = 800; this.height = 500; this.isConnected = true; }
    getContext(...args) {
      originalCalls.push({ receiver: this, method: 'html', args });
      if (args[0] === 'throw') throw nativeFailure;
      if (this.offscreen) return null;
      if (args[0] === '2d') return { canvas: this, kind: '2d' };
      if (args[0] !== 'webgl' && args[0] !== 'webgl2') return null;
      return this.context ??= new (args[0] === 'webgl2' ? GL2 : GL1)(this);
    }
    transferControlToOffscreen(...args) {
      originalCalls.push({ receiver: this, method: 'transfer', args });
      if (this.context || this.offscreen) throw nativeFailure;
      return this.offscreen = new Offscreen();
    }
  }
  if (!transfer) delete HTML.prototype.transferControlToOffscreen;
  const realm = { HTMLCanvasElement: HTML, ...(offscreen ? { OffscreenCanvas: Offscreen } : {}), WebGLRenderingContext: GL1, WebGL2RenderingContext: GL2 };
  return { realm, HTML, Offscreen, GL1, GL2, originalCalls, nativeFailure };
}

test('observer preserves original receiver arguments return identity and thrown error without creating contexts in lookup', () => {
  const f = fixture(), descriptors = Object.fromEntries(['getContext', 'transferControlToOffscreen'].map(name => [name, Object.getOwnPropertyDescriptor(f.HTML.prototype, name)]));
  const controller = installCanvasBindingObserver({ bridgeKey, realm: f.realm }), html = new f.HTML(), attributes = { antialias: true };
  const context = html.getContext('webgl2', attributes);
  assert.equal(controller.contextFor(html), context); assert.equal(f.originalCalls.length, 1);
  assert.equal(f.originalCalls[0].receiver, html); assert.equal(f.originalCalls[0].args[1], attributes);
  assert.equal(controller.inspect(html).route, 'direct-html'); assert.equal(controller.inspect(html).contextCanvasMatchesBinding, true);
  assert.equal(f.originalCalls.length, 1); // inspect/contextFor did not call getContext.
  assert.throws(() => html.getContext('throw'), error => error === f.nativeFailure);
  for (const name of Object.keys(descriptors)) {
    const wrapped = Object.getOwnPropertyDescriptor(f.HTML.prototype, name), original = descriptors[name];
    assert.equal(wrapped.enumerable, original.enumerable); assert.equal(wrapped.configurable, original.configurable); assert.equal(wrapped.writable, original.writable);
    assert.equal(wrapped.value.name, original.value.name); assert.equal(wrapped.value.length, original.value.length);
  }
});

test('actual successful transfer/offscreen returns form an exact chain distinct from HTML canvas', () => {
  const f = fixture(), controller = installCanvasBindingObserver({ bridgeKey, realm: f.realm }), html = new f.HTML();
  const offscreen = html.transferControlToOffscreen(), attributes = { alpha: false }, gl = offscreen.getContext('webgl2', attributes);
  assert.notEqual(gl.canvas, html); assert.equal(gl.canvas, offscreen); assert.equal(controller.contextFor(html), gl);
  assert.equal(controller.matches(html, gl), true); assert.equal(controller.matches(html, new f.GL2(new f.Offscreen())), false);
  const metadata = controller.inspect(html); assert.equal(metadata.route, 'transferred-offscreen'); assert.equal(metadata.actualCanvasType, 'offscreen-canvas');
  assert.equal(metadata.nativeWebGLInstance, true); assert.equal(metadata.live, true); assert.equal(metadata.contextCanvasMatchesBinding, true);
  assert.equal(f.originalCalls.length, 2); assert.equal(f.originalCalls[1].receiver, offscreen); assert.equal(f.originalCalls[1].args[1], attributes);
  assert.throws(() => html.transferControlToOffscreen(), error => error === f.nativeFailure); assert.equal(controller.contextFor(html), gl);
  gl.getExtension('WEBGL_lose_context').loseContext(); assert.equal(controller.inspect(html).contextLost, true); assert.equal(controller.inspect(html).live, false);
});

test('cross-canvas, unrecorded, null and 2D calls cannot manufacture a binding', () => {
  const f = fixture(), controller = installCanvasBindingObserver({ bridgeKey, realm: f.realm }), a = new f.HTML(), b = new f.HTML(), c = new f.HTML();
  const oa = a.transferControlToOffscreen(), ob = b.transferControlToOffscreen();
  const ga = oa.getContext('webgl'), gb = ob.getContext('webgl');
  assert.equal(controller.contextFor(a), ga); assert.equal(controller.contextFor(b), gb); assert.notEqual(ga, gb);
  assert.equal(controller.matches(a, gb), false); assert.equal(controller.matches(b, ga), false);
  assert.equal(controller.contextFor(c), null); assert.equal(controller.contextFor({ ...a }), null);
  assert.equal(c.getContext('unsupported'), null); c.getContext('2d'); assert.equal(controller.contextFor(c), null);
  const d = new f.HTML(), od = d.transferControlToOffscreen(); od.getContext('2d'); assert.equal(controller.contextFor(d), null);
  const calls = f.originalCalls.length; controller.contextFor(c); controller.inspect(d); assert.equal(f.originalCalls.length, calls);
});

test('a returned GL with another canvas is rejected rather than guessed from type', () => {
  const f = fixture(), foreign = new f.Offscreen();
  f.Offscreen.prototype.getContext = function () { return new f.GL2(foreign); };
  const controller = installCanvasBindingObserver({ bridgeKey, realm: f.realm }), html = new f.HTML();
  html.transferControlToOffscreen().getContext('webgl2');
  assert.equal(controller.status().recordingError, true); assert.equal(controller.contextFor(html), null); assert.equal(controller.inspect(html).contextObserved, false);
});

test('temporary bridge is nonenumerable and removal leaves only the owned controller reference', () => {
  const f = fixture(), controller = installCanvasBindingObserver({ bridgeKey, realm: f.realm });
  assert.equal(f.realm[bridgeKey], controller); assert.equal(Object.keys(f.realm).includes(bridgeKey), false);
  assert.equal(Object.isFrozen(controller), true); assert.equal(Reflect.deleteProperty(f.realm, bridgeKey), true);
  const html = new f.HTML(), gl = html.getContext('webgl'); assert.equal(controller.contextFor(html), gl);
  const disposed = controller.dispose(); assert.equal(disposed.restored, 3); assert.equal(disposed.conflicts, 0); assert.equal(disposed.bridgeRemoved, false);
  assert.equal(controller.contextFor(html), null); assert.equal(controller.status().disposed, true);
});

test('cleanup restores exact originals only when owned wrappers remain and never overwrites foreign changes', () => {
  const f = fixture(), originalHTML = Object.getOwnPropertyDescriptor(f.HTML.prototype, 'getContext');
  const originalOffscreen = Object.getOwnPropertyDescriptor(f.Offscreen.prototype, 'getContext');
  const controller = installCanvasBindingObserver({ bridgeKey, realm: f.realm }), html = new f.HTML(); html.getContext('webgl');
  const foreign = function foreignContext() { return null; };
  Object.defineProperty(f.Offscreen.prototype, 'getContext', { ...originalOffscreen, value: foreign });
  assert.equal(controller.status().methodsIntact, false); assert.equal(controller.contextFor(html), null);
  const result = controller.dispose(); assert.equal(result.conflicts, 1); assert.equal(result.restored, 2); assert.equal(result.bridgeRemoved, true);
  assert.deepEqual(Object.getOwnPropertyDescriptor(f.HTML.prototype, 'getContext'), originalHTML);
  assert.equal(f.Offscreen.prototype.getContext, foreign); assert.equal(controller.dispose().alreadyDisposed, true);
});

test('direct-only browser API profile remains observable without inventing transfer support', () => {
  const f = fixture({ transfer: false, offscreen: false }), controller = installCanvasBindingObserver({ bridgeKey, realm: f.realm }), html = new f.HTML();
  const gl = html.getContext('webgl'); assert.equal(controller.contextFor(html), gl); assert.equal(controller.inspect(html).route, 'direct-html');
  assert.deepEqual(controller.status().APIs, { htmlGetContext: true, transfer: false, offscreenGetContext: false }); assert.equal(controller.dispose().restored, 1);
});

test('foreign descriptor flag changes remain untouched even when the wrapper function is unchanged', () => {
  const f = fixture(), controller = installCanvasBindingObserver({ bridgeKey, realm: f.realm });
  const owned = Object.getOwnPropertyDescriptor(f.HTML.prototype, 'getContext');
  Object.defineProperty(f.HTML.prototype, 'getContext', { ...owned, enumerable: !owned.enumerable });
  assert.equal(controller.status().methodsIntact, false);
  const cleanup = controller.dispose(); assert.equal(cleanup.conflicts, 1); assert.equal(cleanup.restored, 2);
  assert.equal(f.HTML.prototype.getContext, owned.value); assert.equal(Object.getOwnPropertyDescriptor(f.HTML.prototype, 'getContext').enumerable, !owned.enumerable);
});

test('invalid and colliding bridge keys fail before changing standard methods', () => {
  const f = fixture(), original = f.HTML.prototype.getContext;
  assert.throws(() => installCanvasBindingObserver({ bridgeKey: 'arbitrary-key', realm: f.realm }), error => error.code === 'R1_CANVAS_OBSERVER_KEY_INVALID');
  f.realm[bridgeKey] = 'existing';
  assert.throws(() => installCanvasBindingObserver({ bridgeKey, realm: f.realm }), error => error.code === 'R1_CANVAS_OBSERVER_BRIDGE_CONFLICT');
  assert.equal(f.HTML.prototype.getContext, original); assert.equal(f.realm[bridgeKey], 'existing');
  const frozen = fixture(); Object.preventExtensions(frozen.realm);
  assert.throws(() => installCanvasBindingObserver({ bridgeKey, realm: frozen.realm }), error => error.code === 'R1_CANVAS_OBSERVER_BRIDGE_UNAVAILABLE');
});

test('bridge setup failure restores every owned method before propagating its error', () => {
  const f = fixture(), html = Object.getOwnPropertyDescriptor(f.HTML.prototype, 'getContext'), offscreen = Object.getOwnPropertyDescriptor(f.Offscreen.prototype, 'getContext');
  const failure = new Error('First-party bridge failure');
  const realm = new Proxy(f.realm, { defineProperty(target, key, descriptor) { if (key === bridgeKey) throw failure; return Reflect.defineProperty(target, key, descriptor); } });
  assert.throws(() => installCanvasBindingObserver({ bridgeKey, realm }), error => error === failure);
  assert.deepEqual(Object.getOwnPropertyDescriptor(f.HTML.prototype, 'getContext'), html);
  assert.deepEqual(Object.getOwnPropertyDescriptor(f.Offscreen.prototype, 'getContext'), offscreen);
  assert.equal(Object.hasOwn(f.realm, bridgeKey), false);
});
