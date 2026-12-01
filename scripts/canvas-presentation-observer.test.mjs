import assert from 'node:assert/strict';
import test from 'node:test';
import { installCanvasPresentationObserver } from './canvas-presentation-observer.mjs';
const bridgeKey = '__cd_canvas_presentation_' + 'b'.repeat(32);
/** Behavioral stubs only. No browser, graphics, pixels or scientific accuracy is proved here. */
function fixture(options = {}) {
  const calls = [], failure = new Error('First-party native stub failure'), invalid = {};
  const mutationObservers = new Set();
  class MutationObserver {
    constructor(callback) { this.callback = callback; this.nodes = new Map(); this.records = []; this.disconnected = false; mutationObservers.add(this); }
    observe(target, settings) { this.nodes.set(target, settings); this.disconnected = false; }
    takeRecords() { return this.records.splice(0); }
    disconnect() { this.nodes.clear(); this.records = []; this.disconnected = true; }
    deliver() { const records = this.takeRecords(); if (records.length) this.callback(records, this); }
  }
  function attributeMutation(target, name, namespace = null) {
    for (const observer of mutationObservers) {
      const settings = observer.nodes.get(target);
      if (!settings?.attributes) continue;
      // Standard attributeFilter excludes namespaced attributes.
      if (settings.attributeFilter && (namespace !== null || !settings.attributeFilter.includes(name))) continue;
      observer.records.push({ type: 'attributes', target, attributeName: name, attributeNamespace: namespace });
    }
  }
  class GL1 { constructor(canvas) { this.canvas = canvas; this.lost = false; } isContextLost() { return this.lost; } getExtension() { return { loseContext: () => { this.lost = true; } }; } }
  class GL2 extends GL1 {}
  class Bitmap { constructor() { this.width = 300; this.height = 150; this.consumed = false; } }
  class TwoD {
    constructor(canvas) { this.canvas = canvas; }
    drawImage(...args) { calls.push({ method: 'drawImage', receiver: this, args }); if (args[0] === invalid) throw failure; }
    clearRect(...args) { calls.push({ method: 'clearRect', receiver: this, args }); if (args[0] === invalid) throw failure; }
    fillRect() {} strokeRect() {} putImageData() {} fill() {} stroke() {} fillText() {} strokeText() {} reset() {}
    drawFocusIfNeeded(...args) { calls.push({ method: 'drawFocusIfNeeded', receiver: this, args }); if (args[0] === invalid) throw failure; }
  }
  class Offscreen2D extends TwoD {}
  class BitmapContext {
    constructor(canvas) { this.canvas = canvas; }
    transferFromImageBitmap(...args) {
      calls.push({ method: 'bitmapTransfer', receiver: this, args }); if (args[0] === invalid || args[0]?.consumed) throw failure;
      if (args[0] instanceof Bitmap) args[0].consumed = true;
    }
  }
  function context(canvas, kind, isOffscreen = false) {
    if (kind === 'throw') throw failure;
    if (kind === 'webgl2') return canvas.gl ??= new GL2(canvas);
    if (kind === 'webgl') return canvas.gl ??= new GL1(canvas);
    if (kind === '2d') return canvas.twoD ??= new (isOffscreen ? Offscreen2D : TwoD)(canvas);
    if (kind === 'bitmaprenderer') return canvas.bitmap ??= new BitmapContext(canvas);
    return null;
  }
  class Offscreen {
    constructor() { this.width = 300; this.height = 150; }
    getContext(...args) { calls.push({ method: 'offscreenGetContext', receiver: this, args }); return context(this, args[0], true); }
    transferToImageBitmap(...args) { calls.push({ method: 'bitmapCreate', receiver: this, args }); return new Bitmap(); }
  }
  class HTML {
    constructor() { this._width = 300; this._height = 150; this.isConnected = true; this.attributes = new Map(); }
    get width() { return this._width; } set width(value) { if (value === invalid) throw failure; this.setAttribute('width', String(value)); }
    get height() { return this._height; } set height(value) { this.setAttribute('height', String(value)); }
    setAttribute(name, value) { this.setAttributeNS(null, name.toLowerCase(), value); }
    setAttributeNS(namespace, qualifiedName, value) {
      const name = qualifiedName.split(':').at(-1), key = String(namespace) + ':' + name;
      this.attributes.set(key, String(value));
      if (namespace === null && name === 'width') this._width = Number(value);
      if (namespace === null && name === 'height') this._height = Number(value);
      attributeMutation(this, name, namespace);
    }
    removeAttribute(name) { this.removeAttributeNS(null, name.toLowerCase()); }
    removeAttributeNS(namespace, name) {
      if (!this.attributes.delete(String(namespace) + ':' + name)) return;
      if (namespace === null && name === 'width') this._width = 300;
      if (namespace === null && name === 'height') this._height = 150;
      attributeMutation(this, name, namespace);
    }
    getContext(...args) { calls.push({ method: 'htmlGetContext', receiver: this, args }); return context(this, args[0]); }
    transferControlToOffscreen(...args) { calls.push({ method: 'transferControl', receiver: this, args }); return this.offscreen = new Offscreen(); }
  }
  const realm = { HTMLCanvasElement: HTML, OffscreenCanvas: Offscreen, ImageBitmap: Bitmap, WebGLRenderingContext: GL1, WebGL2RenderingContext: GL2,
    CanvasRenderingContext2D: TwoD, OffscreenCanvasRenderingContext2D: Offscreen2D, ImageBitmapRenderingContext: BitmapContext,
    MutationObserver: options.noMutationObserver ? undefined : MutationObserver };
  const controller = installCanvasPresentationObserver({ bridgeKey, realm });
  return { realm, controller, calls, failure, invalid, HTML, Offscreen, Bitmap, GL1, GL2, TwoD, mutationObservers,
    deliverMutations() { for (const observer of mutationObservers) observer.deliver(); } };
}
function source(f) { const canvas = new f.Offscreen(), gl = canvas.getContext('webgl2'); return { canvas, gl }; }

test('native receiver/arguments/return identities and thrown errors remain unchanged', () => {
  const f = fixture(), html = new f.HTML(), attributes = { alpha: false }, ctx = html.getContext('2d', attributes), s = source(f);
  const result = ctx.drawImage(s.canvas, 0, 0); assert.equal(result, undefined);
  const call = f.calls.find(item => item.method === 'drawImage'); assert.equal(call.receiver, ctx); assert.equal(call.args[0], s.canvas);
  assert.equal(f.calls[0].args[1], attributes); assert.throws(() => html.getContext('throw'), error => error === f.failure);
  const sequence = f.controller.inspect(html).latestWriteSequence;
  assert.throws(() => ctx.drawImage(f.invalid), error => error === f.failure); assert.equal(f.controller.inspect(html).latestWriteSequence, sequence);
  assert.throws(() => { html.width = f.invalid; }, error => error === f.failure); assert.equal(f.controller.inspect(html).latestWriteSequence, sequence);
});

test('actual Offscreen source and actual returned 2D receiver form an exact observed drawImage chain', () => {
  const f = fixture(), html = new f.HTML(), twoD = html.getContext('2d'), s = source(f); twoD.drawImage(s.canvas, 0, 0);
  assert.equal(f.controller.contextFor(html), s.gl); assert.equal(f.controller.matches(html, s.gl), true);
  const view = f.controller.inspect(html); assert.equal(view.route, 'draw-image-offscreen'); assert.equal(view.receiverContextRecorded, true);
  assert.equal(view.sourceCanvasType, 'offscreen-canvas'); assert.equal(view.nativeWebGLInstance, true); assert.equal(view.exactSourceCanvasIdentity, true);
  assert.equal(view.statistics.getContextReturns.html.canvas2d, 1); assert.equal(view.statistics.getContextReturns.offscreen.webgl2, 1);
  assert.equal(view.statistics.presentationReceivers.connectedHTML, 1);
  const count = f.calls.length; f.controller.inspect(html); f.controller.contextFor(html); assert.equal(f.calls.length, count);
});

test('latest successful bitmap presentation wins and older bitmap cannot prove another canvas', () => {
  const f = fixture(), html = new f.HTML(), ctx = html.getContext('2d'), a = source(f), b = source(f);
  const ba = a.canvas.transferToImageBitmap(), bb = b.canvas.transferToImageBitmap();
  ctx.drawImage(ba, 0, 0); const first = f.controller.inspect(html), captured = f.controller.capture(html); assert.equal(f.controller.matches(html, a.gl), true); assert.equal(captured.isCurrent(), true);
  ctx.drawImage(bb, 0, 0); const last = f.controller.inspect(html);
  assert.equal(last.route, 'draw-image-imageBitmap'); assert.ok(last.latestWriteSequence > first.latestWriteSequence);
  assert.ok(last.bitmapCreationSequence < last.latestWriteSequence); assert.equal(f.controller.matches(html, b.gl), true); assert.equal(f.controller.matches(html, a.gl), false);
  assert.equal(captured.context, a.gl); assert.equal(captured.isCurrent(), false); assert.equal(f.controller.capture(html).context, b.gl);
  const sameContextOldBitmap = f.controller.capture(html); ctx.drawImage(b.canvas.transferToImageBitmap(), 0, 0);
  assert.equal(f.controller.contextFor(html), b.gl); assert.equal(sameContextOldBitmap.isCurrent(), false);
  assert.equal(f.controller.contextFor(new f.HTML()), null);
});

test('bitmaprenderer tracks exact returned bitmap identity while null and unknown bitmaps invalidate prior source', () => {
  const f = fixture(), html = new f.HTML(), ctx = html.getContext('bitmaprenderer'), s = source(f), bitmap = s.canvas.transferToImageBitmap();
  ctx.transferFromImageBitmap(bitmap); assert.equal(f.controller.inspect(html).route, 'bitmap-transfer-imageBitmap'); assert.equal(f.controller.matches(html, s.gl), true);
  ctx.transferFromImageBitmap(null); assert.equal(f.controller.contextFor(html), null); assert.equal(f.controller.inspect(html).latestSourceKind, 'null');
  ctx.transferFromImageBitmap(new f.Bitmap()); assert.equal(f.controller.contextFor(html), null);
  assert.equal(f.controller.inspect(html).statistics.getContextReturns.html.bitmaprenderer, 1);
});

test('later context observation cannot retroactively bless an earlier bitmap or unobserved presentation receiver', () => {
  const f = fixture(), offscreen = new f.Offscreen(), early = offscreen.transferToImageBitmap(), gl = offscreen.getContext('webgl2');
  const html = new f.HTML(), ctx = html.getContext('2d'); ctx.drawImage(early, 0, 0); assert.equal(f.controller.contextFor(html), null); assert.equal(f.controller.inspect(html).observedSourceCanvasType, 'offscreen-canvas');
  ctx.drawImage(offscreen.transferToImageBitmap(), 0, 0); assert.equal(f.controller.contextFor(html), gl);
  const other = new f.HTML(), unobserved = new f.TwoD(other); unobserved.drawImage(offscreen, 0, 0);
  other.twoD = unobserved; other.getContext('2d'); assert.equal(f.controller.contextFor(other), null); assert.equal(f.controller.inspect(other).receiverContextRecorded, false);
});

test('clears, other writes, resizing and unrecognized later draw sources invalidate the old presentation', () => {
  const f = fixture(), html = new f.HTML(), ctx = html.getContext('2d'), s = source(f);
  for (const method of ['clearRect', 'fillRect', 'strokeRect', 'putImageData', 'fill', 'stroke', 'fillText', 'strokeText', 'drawFocusIfNeeded', 'reset']) {
    ctx.drawImage(s.canvas, 0, 0); assert.equal(f.controller.matches(html, s.gl), true); ctx[method]();
    assert.equal(f.controller.contextFor(html), null); assert.equal(f.controller.inspect(html).latestWriteKind, method);
  }
  ctx.drawImage(s.canvas, 0, 0); html.width = html.width; assert.equal(f.controller.contextFor(html), null); assert.equal(f.controller.inspect(html).latestWriteKind, 'width-reset');
  ctx.drawImage(s.canvas, 0, 0); html.height = 200; assert.equal(f.controller.contextFor(html), null);
  ctx.drawImage(s.canvas, 0, 0); ctx.drawImage({}, 0, 0); assert.equal(f.controller.contextFor(html), null); assert.equal(f.controller.inspect(html).latestSourceKind, 'other');
});

test('queued attribute reset before a new copy is drained without erasing the newer presentation', () => {
  const f = fixture(), html = new f.HTML(), ctx = html.getContext('2d'), s = source(f);
  ctx.drawImage(s.canvas, 0, 0); const old = f.controller.capture(html);
  html.setAttribute('width', String(html.width));
  ctx.drawImage(s.canvas, 0, 0);
  const fresh = f.controller.capture(html);
  assert.equal(f.controller.matches(html, s.gl), true); assert.equal(old.isCurrent(), false); assert.equal(fresh.isCurrent(), true);
  assert.equal(f.controller.status().dimensionAttributeResets.width, 1);
  f.deliverMutations();
  assert.equal(f.controller.matches(html, s.gl), true); assert.equal(fresh.isCurrent(), true);
});

test('post-copy same-value attribute reset is synchronously drained by capture currentness and lookup', () => {
  const f = fixture(), html = new f.HTML(), ctx = html.getContext('2d'), s = source(f);
  ctx.drawImage(s.canvas, 0, 0); const held = f.controller.capture(html);
  html.setAttribute('width', String(html.width));
  assert.equal(held.isCurrent(), false);
  assert.equal(f.controller.contextFor(html), null); assert.equal(f.controller.inspect(html).latestWriteKind, 'width-attribute-reset');
  ctx.drawImage(s.canvas, 0, 0); html.setAttribute('height', String(html.height));
  const after = f.controller.capture(html);
  assert.equal(after.context, null); assert.equal(after.metadata.latestWriteKind, 'height-attribute-reset');
  f.deliverMutations(); assert.equal(f.controller.contextFor(html), null);
});

test('detached targets, null namespace dimension writes and removals are observed without generic attribute capture', () => {
  const f = fixture(), html = new f.HTML(), ctx = html.getContext('2d'), s = source(f);
  html.isConnected = false;
  for (const change of [() => html.setAttributeNS(null, 'width', '300'), () => html.removeAttributeNS(null, 'width'),
                       () => html.setAttribute('height', '150'), () => html.removeAttribute('height')]) {
    ctx.drawImage(s.canvas, 0, 0); const held = f.controller.capture(html); change();
    assert.equal(held.isCurrent(), false); assert.equal(f.controller.contextFor(html), null);
  }
  ctx.drawImage(s.canvas, 0, 0); const held = f.controller.capture(html);
  html.setAttribute('data-private', 'unreported source text');
  html.setAttributeNS('urn:fixture', 'x:width', '999');
  assert.equal(html.width, 300); assert.equal(held.isCurrent(), true);
  f.deliverMutations(); assert.equal(held.isCurrent(), true);
  assert.equal(JSON.stringify(f.controller.status()).includes('unreported'), false);
});

test('delivered reset callbacks invalidate old copies while successful later draws remain current', () => {
  const f = fixture(), html = new f.HTML(), ctx = html.getContext('2d'), s = source(f);
  ctx.drawImage(s.canvas, 0, 0); const old = f.controller.capture(html);
  html.setAttribute('width', '300'); f.deliverMutations();
  assert.equal(old.isCurrent(), false); assert.equal(f.controller.contextFor(html), null);
  ctx.drawImage(s.canvas, 0, 0); const next = f.controller.capture(html);
  f.deliverMutations(); assert.equal(next.isCurrent(), true);
});

test('bitmap presentation drains earlier resets and transferred HTML placeholders are observed', () => {
  const f = fixture(), html = new f.HTML(), receiver = html.getContext('bitmaprenderer'), s = source(f);
  html.setAttribute('width', '300');
  receiver.transferFromImageBitmap(s.canvas.transferToImageBitmap());
  const fresh = f.controller.capture(html);
  f.deliverMutations(); assert.equal(fresh.isCurrent(), true); assert.equal(fresh.context, s.gl);
  html.setAttributeNS(null, 'height', '150'); assert.equal(fresh.isCurrent(), false);
  const placeholder = new f.HTML(), offscreen = placeholder.transferControlToOffscreen(), gl = offscreen.getContext('webgl2');
  const transferred = f.controller.capture(placeholder); assert.equal(transferred.context, gl);
  placeholder.setAttribute('width', '300'); assert.equal(transferred.isCurrent(), false);
  assert.equal(f.controller.contextFor(placeholder), null);
});

test('focus-ring wrapper invalidates currentness and preserves native throws', () => {
  const f = fixture(), html = new f.HTML(), ctx = html.getContext('2d'), s = source(f);
  ctx.drawImage(s.canvas, 0, 0); const held = f.controller.capture(html), element = {};
  ctx.drawFocusIfNeeded(element);
  assert.equal(f.calls.at(-1).args[0], element); assert.equal(f.calls.at(-1).receiver, ctx);
  assert.equal(held.isCurrent(), false); assert.equal(f.controller.contextFor(html), null);
  assert.equal(f.controller.inspect(html).latestWriteKind, 'drawFocusIfNeeded');
  ctx.drawImage(s.canvas, 0, 0); const fresh = f.controller.capture(html);
  assert.throws(() => ctx.drawFocusIfNeeded(f.invalid), error => error === f.failure);
  assert.equal(fresh.isCurrent(), true);
});

test('missing observer and observed-canvas or queued-reset overflow refuse diagnostic binding', () => {
  const absent = fixture({ noMutationObserver: true }), html = new absent.HTML(); html.getContext('webgl2');
  assert.equal(absent.controller.status().recordingError, true); assert.equal(absent.controller.contextFor(html), null);
  const many = fixture();
  for (let index = 0; index < 129; index++) new many.HTML().getContext('2d');
  assert.equal(many.controller.status().observedCanvasCount, 128); assert.equal(many.controller.status().recordingError, true);
  const queued = fixture(), target = new queued.HTML(), ctx = target.getContext('2d'), s = source(queued);
  ctx.drawImage(s.canvas, 0, 0); const held = queued.controller.capture(target);
  for (let index = 0; index < 4097; index++) target.setAttribute('width', '300');
  assert.equal(held.isCurrent(), false); assert.equal(queued.controller.status().recordingError, true);
  assert.equal(queued.controller.contextFor(target), null);
});

test('dispose disconnects the observer and drops queued target records and references', () => {
  const f = fixture(), html = new f.HTML(); html.getContext('2d'); html.setAttribute('width', '300');
  const [observer] = f.mutationObservers; assert.equal(observer.nodes.size, 1); assert.equal(observer.records.length, 1);
  const cleanup = f.controller.dispose();
  assert.equal(cleanup.conflicts, 0); assert.equal(observer.disconnected, true);
  assert.equal(observer.nodes.size, 0); assert.equal(observer.records.length, 0);
  assert.equal(f.controller.status().observedCanvasCount, 0); assert.equal(f.controller.status().attributeObserverAvailable, false);
  html.setAttribute('width', '301'); f.deliverMutations(); assert.equal(observer.records.length, 0);
  assert.equal(f.controller.contextFor(html), null); assert.equal(f.controller.status().observedCanvasCount, 0);
  assert.equal(f.controller.status().recordingError, false);
});

test('missing chains still expose fixed counters and return categories without creating a context', () => {
  const f = fixture(), html = new f.HTML(); html.getContext('2d'); html.getContext('unsupported');
  const s = source(f); s.canvas.getContext('unsupported');
  const count = f.calls.length, view = f.controller.inspect(html);
  assert.equal(view.route, 'unrecorded'); assert.equal(view.nativeWebGLInstance, false); assert.equal(f.calls.length, count);
  assert.equal(view.statistics.successfulCalls.htmlGetContext, 2); assert.equal(view.statistics.getContextReturns.html.null, 1);
  assert.equal(view.statistics.getContextReturns.offscreen.webgl2, 1); assert.equal(view.statistics.getContextReturns.offscreen.null, 1);
});

test('direct and actual transferControl ownership paths remain distinct from presentation copies', () => {
  const f = fixture(), direct = new f.HTML(), directGL = direct.getContext('webgl');
  assert.equal(f.controller.matches(direct, directGL), true); assert.equal(f.controller.inspect(direct).route, 'direct-html-webgl');
  const transferred = new f.HTML(), offscreen = transferred.transferControlToOffscreen(), gl = offscreen.getContext('webgl2');
  assert.equal(f.controller.matches(transferred, gl), true); assert.equal(f.controller.inspect(transferred).route, 'transferred-offscreen');
  assert.equal(f.controller.matches(transferred, directGL), false); assert.equal(f.controller.contextFor({ ...transferred }), null);
});

test('owned descriptors restore exactly, while a foreign method or setter change stays untouched', () => {
  const f = fixture(), count = f.controller.status().patchedDescriptors, wrapper = Object.getOwnPropertyDescriptor(f.HTML.prototype, 'width');
  const foreignSetter = function (value) { this._width = value; };
  Object.defineProperty(f.HTML.prototype, 'width', { ...wrapper, set: foreignSetter });
  assert.equal(f.controller.status().methodsIntact, false); assert.equal(f.controller.contextFor(new f.HTML()), null);
  const cleanup = f.controller.dispose(); assert.equal(cleanup.conflicts, 1); assert.equal(cleanup.restored, count - 1);
  assert.equal(Object.getOwnPropertyDescriptor(f.HTML.prototype, 'width').set, foreignSetter); assert.equal(Object.hasOwn(f.realm, bridgeKey), false);
});

test('normal cleanup releases private scope and bridge without serializing held objects', () => {
  const f = fixture(), html = new f.HTML(), ctx = html.getContext('2d'), s = source(f); ctx.drawImage(s.canvas, 0, 0);
  assert.equal(Object.keys(f.realm).includes(bridgeKey), false); assert.equal(Object.isFrozen(f.controller), true);
  const metadata = JSON.stringify(f.controller.inspect(html)); assert.equal(metadata.includes('"canvas":'), false); assert.equal(metadata.includes('First-party'), false);
  const count = f.controller.status().patchedDescriptors; Reflect.deleteProperty(f.realm, bridgeKey);
  const cleanup = f.controller.dispose(); assert.equal(cleanup.conflicts, 0); assert.equal(cleanup.restored, count); assert.equal(f.controller.contextFor(html), null);
  assert.equal(f.controller.dispose().alreadyDisposed, true);
});
