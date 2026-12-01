/** Self-contained external diagnostic init script. Native return objects are
 * recorded privately; inspection never calls getContext or reads pixels. */
export function installCanvasPresentationObserver({ bridgeKey, realm = globalThis } = {}) {
  const fail = code => { throw Object.assign(new Error(), { code }); };
  if (typeof bridgeKey !== 'string' || !/^__cd_canvas_presentation_[a-f0-9]{32}$/.test(bridgeKey)) fail('PRESENTATION_OBSERVER_KEY_INVALID');
  if (Object.hasOwn(realm, bridgeKey) || !Object.isExtensible(realm)) fail('PRESENTATION_OBSERVER_BRIDGE_UNAVAILABLE');
  const HTML = realm.HTMLCanvasElement, Offscreen = realm.OffscreenCanvas, Bitmap = realm.ImageBitmap;
  const GL1 = realm.WebGLRenderingContext, GL2 = realm.WebGL2RenderingContext;
  const TwoD = realm.CanvasRenderingContext2D, Offscreen2D = realm.OffscreenCanvasRenderingContext2D, BitmapContext = realm.ImageBitmapRenderingContext;
  const NativeMutationObserver = realm.MutationObserver;
  const mutationMethods = Object.fromEntries(['observe', 'takeRecords', 'disconnect'].map(name => [name, NativeMutationObserver?.prototype?.[name]]));
  if (typeof HTML !== 'function') fail('PRESENTATION_OBSERVER_HTML_UNAVAILABLE');
  const is = (value, Type) => typeof Type === 'function' && value instanceof Type;
  const nativeGL = value => is(value, GL2) || is(value, GL1);
  const category = value => value === null ? 'null' : is(value, GL2) ? 'webgl2' : is(value, GL1) ? 'webgl1'
    : is(value, Offscreen2D) ? 'offscreen2d' : is(value, TwoD) ? 'canvas2d' : is(value, BitmapContext) ? 'bitmaprenderer' : 'other';
  const categories = () => ({ null: 0, webgl1: 0, webgl2: 0, canvas2d: 0, offscreen2d: 0, bitmaprenderer: 0, other: 0 });
  const calls = { htmlGetContext: 0, offscreenGetContext: 0, transferControl: 0, transferToImageBitmap: 0, drawImage: 0, transferFromImageBitmap: 0,
    clearRect: 0, fillRect: 0, strokeRect: 0, putImageData: 0, fill: 0, stroke: 0, fillText: 0, strokeText: 0, drawFocusIfNeeded: 0,
    reset: 0, widthSet: 0, heightSet: 0 };
  const dimensionAttributeResets = { width: 0, height: 0 };
  const returns = { htmlGetContext: categories(), offscreenGetContext: categories() };
  const sources = { offscreen: 0, imageBitmap: 0, htmlCanvas: 0, null: 0, other: 0 };
  const targets = { connectedHTML: 0, detachedHTML: 0, offscreen: 0, other: 0 };
  let transfers = new WeakMap(), htmlGL = new WeakMap(), offscreenGL = new WeakMap(), bitmaps = new WeakMap(), latest = new WeakMap(), receivers = new WeakMap(), canvasReturns = new WeakMap();
  let sequence = 0, recordingError = false, disposed = false;
  let mutationObserver = null;
  const observedCanvases = new Set(), maxObservedCanvases = 128, maxQueuedResets = 4096;
  const patches = [];
  const increment = (object, key) => { if (object[key] < 1000000) object[key]++; else recordingError = true; };
  const next = () => { if (sequence < 1000000) sequence++; else recordingError = true; return sequence; };
  const dimension = value => Number.isSafeInteger(value) && value >= 0 && value <= 1000000 ? value : null;
  function sameDescriptor(entry) {
    const current = Object.getOwnPropertyDescriptor(entry.prototype, entry.name);
    return current && current.enumerable === entry.original.enumerable && current.configurable === entry.original.configurable
      && (entry.kind === 'method' ? current.value === entry.wrapped && current.writable === entry.original.writable
        : current.set === entry.wrapped && current.get === entry.original.get);
  }
  function patch(prototype, name, field, record, kind = 'method', before) {
    const original = prototype && Object.getOwnPropertyDescriptor(prototype, name), callable = kind === 'method' ? original?.value : original?.set;
    if (typeof callable !== 'function') return false;
    const wrapped = { [name](...args) {
      try { if (!disposed && before) before(this); } catch { recordingError = true; }
      const result = Reflect.apply(callable, this, args); // Preserve native exceptions.
      try { if (!disposed) { drainResets(); increment(calls, field); record(this, args, result, next()); } } catch { recordingError = true; }
      return result;
    } }[name];
    Object.defineProperty(wrapped, 'length', { value: callable.length, configurable: true }); Object.defineProperty(wrapped, 'name', { value: callable.name, configurable: true });
    Object.defineProperty(prototype, name, { ...original, ...(kind === 'method' ? { value: wrapped } : { set: wrapped }) });
    patches.push({ prototype, name, original, wrapped, kind }); return true;
  }
  function restore() {
    let restored = 0, conflicts = 0;
    for (const entry of [...patches].reverse()) {
      if (sameDescriptor(entry)) { Object.defineProperty(entry.prototype, entry.name, entry.original); restored++; } else conflicts++;
    }
    return { restored, conflicts };
  }
  function invalidate(canvas, kind, at) {
    if (is(canvas, HTML)) latest.set(canvas, { kind, at, sourceKind: 'none', source: null, context: null, sourceCanvas: null, bitmapAt: null });
  }
  function processResets(records) {
    if (disposed) return;
    if (!Array.isArray(records) || records.length > maxQueuedResets) { recordingError = true; return; }
    for (const record of records) {
      if (record.type !== 'attributes' || !observedCanvases.has(record.target)) { recordingError = true; continue; }
      // Only null-namespace HTML dimension attributes control the bitmap.
      // Standard attributeFilter excludes non-null namespaces as well.
      if (record.attributeNamespace != null || !['width', 'height'].includes(record.attributeName)) continue;
      increment(dimensionAttributeResets, record.attributeName);
      invalidate(record.target, record.attributeName + '-attribute-reset', next());
    }
  }
  function drainResets() {
    if (disposed || !mutationObserver) return;
    try { processResets(Reflect.apply(mutationMethods.takeRecords, mutationObserver, [])); } catch { recordingError = true; }
  }
  function disconnectResets() {
    if (mutationObserver) Reflect.apply(mutationMethods.disconnect, mutationObserver, []);
  }
  function observeCanvas(canvas) {
    if (disposed || !is(canvas, HTML) || observedCanvases.has(canvas)) return;
    if (!mutationObserver || observedCanvases.size >= maxObservedCanvases) { recordingError = true; return; }
    try {
      Reflect.apply(mutationMethods.observe, mutationObserver, [canvas, { attributes: true, attributeFilter: ['width', 'height'] }]);
      observedCanvases.add(canvas);
    } catch { recordingError = true; }
  }
  function beforeCanvas(canvas) { observeCanvas(canvas); drainResets(); }
  function beforeReceiver(receiver) { beforeCanvas(receiver.canvas); }
  function sourceFor(value) {
    if (is(value, Offscreen)) return { sourceKind: 'offscreen', source: value, sourceCanvas: value, context: offscreenGL.get(value) ?? null, bitmapAt: null };
    if (is(value, Bitmap)) {
      const origin = bitmaps.get(value);
      return { sourceKind: 'imageBitmap', source: value, sourceCanvas: origin?.canvas ?? null, context: origin?.context ?? null, bitmapAt: origin?.at ?? null };
    }
    if (is(value, HTML)) return { sourceKind: 'htmlCanvas', source: value, sourceCanvas: value, context: htmlGL.get(value) ?? null, bitmapAt: null };
    return { sourceKind: value === null ? 'null' : 'other', source: null, sourceCanvas: null, context: null, bitmapAt: null };
  }
  function present(receiver, value, kind, at) {
    // Drain resets that predate this completed draw before installing its
    // presentation. A later callback must not erase a newer presentation.
    beforeCanvas(receiver.canvas);
    const source = sourceFor(value); increment(sources, source.sourceKind);
    const canvas = receiver.canvas;
    increment(targets, is(canvas, HTML) ? canvas.isConnected === true ? 'connectedHTML' : 'detachedHTML' : is(canvas, Offscreen) ? 'offscreen' : 'other');
    // A later successful presentation always replaces the previous source,
    // including a null/unrecognized source. No stale prior bitmap fallback.
    if (is(canvas, HTML)) latest.set(canvas, { kind, at, ...source, receiverObserved: receivers.get(receiver) === canvas });
  }
  try {
    if (typeof NativeMutationObserver !== 'function' || Object.values(mutationMethods).some(value => typeof value !== 'function')) recordingError = true;
    else {
      try { mutationObserver = new NativeMutationObserver(records => { try { processResets(records); } catch { recordingError = true; } }); }
      catch { recordingError = true; }
    }
    patch(HTML.prototype, 'getContext', 'htmlGetContext', (canvas, _args, context, at) => {
      const type = category(context); increment(returns.htmlGetContext, type); canvasReturns.set(canvas, { type, at });
      if (type !== 'null' && type !== 'other') { if (context.canvas !== canvas) { recordingError = true; return; } receivers.set(context, canvas); }
      if (nativeGL(context)) { if (context.canvas !== canvas) { recordingError = true; return; } htmlGL.set(canvas, context); }
    }, 'method', beforeCanvas);
    patch(Offscreen?.prototype, 'getContext', 'offscreenGetContext', (canvas, _args, context, at) => {
      const type = category(context); increment(returns.offscreenGetContext, type); canvasReturns.set(canvas, { type, at });
      if (type !== 'null' && type !== 'other') { if (context.canvas !== canvas) { recordingError = true; return; } receivers.set(context, canvas); }
      if (nativeGL(context)) { if (context.canvas !== canvas) { recordingError = true; return; } offscreenGL.set(canvas, context); }
    });
    patch(HTML.prototype, 'transferControlToOffscreen', 'transferControl', (canvas, _args, offscreen) => {
      if (!is(offscreen, Offscreen)) { recordingError = true; return; } transfers.set(canvas, offscreen);
    }, 'method', beforeCanvas);
    patch(Offscreen?.prototype, 'transferToImageBitmap', 'transferToImageBitmap', (canvas, _args, bitmap, at) => {
      if (!is(bitmap, Bitmap)) { recordingError = true; return; }
      // Capture the actual source context at bitmap creation. A context first
      // observed later cannot retroactively authorize an earlier bitmap.
      bitmaps.set(bitmap, { canvas, context: offscreenGL.get(canvas) ?? null, at });
    });
    patch(TwoD?.prototype, 'drawImage', 'drawImage', (receiver, args, _result, at) => present(receiver, args[0], 'draw-image', at), 'method', beforeReceiver);
    patch(BitmapContext?.prototype, 'transferFromImageBitmap', 'transferFromImageBitmap', (receiver, args, _result, at) => present(receiver, args[0], 'bitmap-transfer', at), 'method', beforeReceiver);
    for (const name of ['clearRect', 'fillRect', 'strokeRect', 'putImageData', 'fill', 'stroke', 'fillText', 'strokeText', 'drawFocusIfNeeded', 'reset']) {
      patch(TwoD?.prototype, name, name, (receiver, _args, _result, at) => invalidate(receiver.canvas, name, at), 'method', beforeReceiver);
    }
    for (const name of ['width', 'height']) patch(HTML.prototype, name, name + 'Set', (canvas, _args, _result, at) => invalidate(canvas, name + '-reset', at), 'setter', beforeCanvas);
  } catch (error) { disconnectResets(); observedCanvases.clear(); restore(); throw error; }
  const intact = () => !disposed && !recordingError && patches.every(sameDescriptor);
  function lookup(html) {
    beforeCanvas(html);
    if (!is(html, HTML) || !intact()) return { route: 'unrecorded', entry: null, context: null };
    const entry = latest.get(html);
    if (entry) {
      const actual = entry.receiverObserved === true && nativeGL(entry.context) && entry.context.canvas === entry.sourceCanvas;
      const route = actual && entry.kind === 'draw-image' ? 'draw-image-' + entry.sourceKind
        : actual && entry.kind === 'bitmap-transfer' && entry.sourceKind === 'imageBitmap' ? 'bitmap-transfer-imageBitmap' : 'unresolved-latest-write';
      return { route, entry, context: actual && route !== 'unresolved-latest-write' ? entry.context : null };
    }
    const offscreen = transfers.get(html), context = offscreen ? offscreenGL.get(offscreen) : htmlGL.get(html), expected = offscreen ?? html;
    return { route: nativeGL(context) && context.canvas === expected ? offscreen ? 'transferred-offscreen' : 'direct-html-webgl' : 'unrecorded', entry: null,
      context: nativeGL(context) && context.canvas === expected ? context : null };
  }
  const controller = Object.freeze({ schema: 1, kind: 'external-canvas-presentation-observer',
    status() { return { sequence, recordingError, disposed, methodsIntact: intact(), patchedDescriptors: patches.length,
      attributeObserverAvailable: mutationObserver !== null, observedCanvasCount: observedCanvases.size, maxObservedCanvases,
      dimensionAttributeResets: { ...dimensionAttributeResets },
      successfulCalls: { ...calls }, getContextReturns: { html: { ...returns.htmlGetContext }, offscreen: { ...returns.offscreenGetContext } }, presentationSources: { ...sources }, presentationReceivers: { ...targets } }; },
    contextFor(html) { return lookup(html).context; },
    matches(html, context) { return Boolean(intact() && nativeGL(context) && lookup(html).context === context); },
    capture(html) {
      const binding = lookup(html), context = intact() ? binding.context : null;
      return Object.freeze({ metadata: controller.inspect(html), context,
        isCurrent() { const now = lookup(html); return intact() && now.entry === binding.entry && now.context === context; } });
    },
    inspect(html) {
      const result = lookup(html), context = result.context, entry = result.entry;
      return { schema: 1, route: result.route, actualHTML: is(html, HTML), htmlConnected: is(html, HTML) ? html.isConnected === true : false,
        latestWriteKind: entry?.kind ?? 'none', latestWriteSequence: entry?.at ?? null, bitmapCreationSequence: entry?.bitmapAt ?? null,
        latestSourceKind: entry?.sourceKind ?? 'none', sourceObjectRecorded: Boolean(entry?.source),
        observedSourceCanvasType: entry?.sourceCanvas ? is(entry.sourceCanvas, Offscreen) ? 'offscreen-canvas' : is(entry.sourceCanvas, HTML) ? 'html-canvas' : 'other' : 'none',
        receiverContextRecorded: entry ? entry.receiverObserved === true : null,
        htmlGetContextReturnCategory: canvasReturns.get(html)?.type ?? 'unobserved', htmlGetContextReturnSequence: canvasReturns.get(html)?.at ?? null,
        nativeWebGLInstance: nativeGL(context), exactSourceCanvasIdentity: Boolean(context && (!entry || context.canvas === entry.sourceCanvas)),
        sourceCanvasType: context ? is(context.canvas, Offscreen) ? 'offscreen-canvas' : is(context.canvas, HTML) ? 'html-canvas' : 'other' : 'none',
        contextType: context ? is(context, GL2) ? 'webgl2' : 'webgl1' : 'absent', live: context ? !context.isContextLost() : false,
        contextLost: context ? context.isContextLost() : null, lossSupported: context ? Boolean(context.getExtension('WEBGL_lose_context')) : false,
        sourceWidth: context ? dimension(context.canvas.width) : null, sourceHeight: context ? dimension(context.canvas.height) : null,
        htmlWidth: is(html, HTML) ? dimension(html.width) : null, htmlHeight: is(html, HTML) ? dimension(html.height) : null,
        statistics: controller.status() };
    },
    dispose() {
      if (disposed) return { alreadyDisposed: true, restored: 0, conflicts: 0, bridgeRemoved: false };
      const result = restore(); let bridgeRemoved = false;
      try { disconnectResets(); } catch { result.conflicts++; }
      mutationObserver = null; observedCanvases.clear();
      const bridge = Object.getOwnPropertyDescriptor(realm, bridgeKey);
      if (bridge?.value === controller) { bridgeRemoved = Reflect.deleteProperty(realm, bridgeKey); if (!bridgeRemoved) result.conflicts++; }
      else if (bridge) result.conflicts++;
      disposed = true; transfers = new WeakMap(); htmlGL = new WeakMap(); offscreenGL = new WeakMap(); bitmaps = new WeakMap(); latest = new WeakMap(); receivers = new WeakMap(); canvasReturns = new WeakMap();
      return { alreadyDisposed: false, ...result, bridgeRemoved };
    },
  });
  try { Object.defineProperty(realm, bridgeKey, { configurable: true, enumerable: false, writable: false, value: controller }); }
  catch (error) { disconnectResets(); observedCanvases.clear(); restore(); disposed = true; throw error; }
  return controller;
}
