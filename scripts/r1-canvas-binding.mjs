/** External verifier init script, deliberately self-contained for addInitScript.
 * This observes original standard API returns; lookup never creates a context.
 * A temporary bridge is removed when the driver acquires its owned JSHandle.
 */
export function installCanvasBindingObserver({ bridgeKey, realm = globalThis } = {}) {
  const fail = code => { throw Object.assign(new Error(), { code }); };
  if (typeof bridgeKey !== 'string' || !/^__cd_canvas_binding_[a-f0-9]{32}$/.test(bridgeKey)) fail('R1_CANVAS_OBSERVER_KEY_INVALID');
  if (Object.hasOwn(realm, bridgeKey)) fail('R1_CANVAS_OBSERVER_BRIDGE_CONFLICT');
  if (!Object.isExtensible(realm)) fail('R1_CANVAS_OBSERVER_BRIDGE_UNAVAILABLE');
  const HTML = realm.HTMLCanvasElement, Offscreen = realm.OffscreenCanvas, GL1 = realm.WebGLRenderingContext, GL2 = realm.WebGL2RenderingContext;
  if (typeof HTML !== 'function') fail('R1_CANVAS_OBSERVER_HTML_UNAVAILABLE');
  let transfers = new WeakMap(), directContexts = new WeakMap(), offscreenContexts = new WeakMap();
  let disposed = false, recordingError = false;
  const patches = [], calls = { htmlGetContext: 0, transfer: 0, offscreenGetContext: 0 };
  const nativeGL = value => Boolean(value && (typeof GL2 === 'function' && value instanceof GL2 || typeof GL1 === 'function' && value instanceof GL1));
  const count = field => { if (calls[field] < 1000000) calls[field]++; else recordingError = true; };
  function stillOwned(entry) {
    const current = Object.getOwnPropertyDescriptor(entry.prototype, entry.name);
    return current?.value === entry.wrapped && current.writable === entry.descriptor.writable
      && current.enumerable === entry.descriptor.enumerable && current.configurable === entry.descriptor.configurable;
  }
  function patch(prototype, name, field, record, required = false) {
    const descriptor = prototype && Object.getOwnPropertyDescriptor(prototype, name);
    if (!descriptor || typeof descriptor.value !== 'function') { if (required) fail('R1_CANVAS_OBSERVER_API_UNAVAILABLE'); return false; }
    const original = descriptor.value;
    // Concise methods, like the browser methods, are not constructors. Preserve
    // descriptor flags/name/length; function identity/toString are instrumented.
    const wrapped = { [name](...args) {
      const result = Reflect.apply(original, this, args); // Native throws propagate unchanged.
      try { if (!disposed) { count(field); record(this, result); } } catch { recordingError = true; }
      return result;
    } }[name];
    Object.defineProperty(wrapped, 'length', { value: original.length, configurable: true });
    Object.defineProperty(wrapped, 'name', { value: original.name, configurable: true });
    Object.defineProperty(prototype, name, { ...descriptor, value: wrapped });
    patches.push({ prototype, name, descriptor, wrapped }); return true;
  }
  let htmlGetContext = false, transfer = false, offscreenGetContext = false;
  try {
    htmlGetContext = patch(HTML.prototype, 'getContext', 'htmlGetContext', (canvas, context) => {
      if (nativeGL(context)) { if (!(canvas instanceof HTML) || context.canvas !== canvas) { recordingError = true; return; } directContexts.set(canvas, context); }
    }, true);
    transfer = patch(HTML.prototype, 'transferControlToOffscreen', 'transfer', (canvas, offscreen) => {
      if (!(canvas instanceof HTML) || typeof Offscreen !== 'function' || !(offscreen instanceof Offscreen)) { recordingError = true; return; }
      transfers.set(canvas, offscreen);
    });
    offscreenGetContext = patch(Offscreen?.prototype, 'getContext', 'offscreenGetContext', (canvas, context) => {
      if (nativeGL(context)) { if (!(canvas instanceof Offscreen) || context.canvas !== canvas) { recordingError = true; return; } offscreenContexts.set(canvas, context); }
    });
  } catch (error) {
    for (const entry of patches.reverse()) if (stillOwned(entry)) Object.defineProperty(entry.prototype, entry.name, entry.descriptor);
    throw error;
  }
  const integrity = () => !disposed && !recordingError && patches.every(stillOwned);
  function lookup(html) {
    if (disposed || !(html instanceof HTML)) return { route: 'unrecorded', context: null, expectedCanvas: null };
    const offscreen = transfers.get(html), expectedCanvas = offscreen ?? html;
    const context = offscreen ? offscreenContexts.get(offscreen) : directContexts.get(html);
    return { route: offscreen ? 'transferred-offscreen' : context ? 'direct-html' : 'unrecorded', expectedCanvas,
      context: nativeGL(context) && context.canvas === expectedCanvas ? context : null };
  }
  const dimension = value => Number.isSafeInteger(value) && value >= 0 && value <= 1000000 ? value : null;
  const controller = Object.freeze({ schema: 1, kind: 'external-standard-canvas-observer',
    status() { return { disposed, recordingError, methodsIntact: integrity(), APIs: { htmlGetContext, transfer, offscreenGetContext }, calls: { ...calls } }; },
    contextFor(html) { return integrity() ? lookup(html).context : null; },
    matches(html, context) { const binding = lookup(html); return Boolean(integrity() && nativeGL(context) && binding.context === context && context.canvas === binding.expectedCanvas); },
    inspect(html) {
      const actualHTML = html instanceof HTML, binding = lookup(html), context = binding.context;
      return { schema: 1, route: binding.route, methodsIntact: integrity(), recordingError, actualHTML,
        htmlConnected: actualHTML ? html.isConnected === true : false, contextObserved: Boolean(context), nativeWebGLInstance: nativeGL(context),
        contextCanvasMatchesBinding: Boolean(context && context.canvas === binding.expectedCanvas),
        contextType: context ? typeof GL2 === 'function' && context instanceof GL2 ? 'webgl2' : 'webgl1' : 'absent',
        actualCanvasType: binding.expectedCanvas instanceof HTML ? 'html-canvas'
          : typeof Offscreen === 'function' && binding.expectedCanvas instanceof Offscreen ? 'offscreen-canvas' : 'none',
        contextLost: context ? context.isContextLost() : null, live: context ? !context.isContextLost() : false,
        lossSupported: context ? Boolean(context.getExtension('WEBGL_lose_context')) : false,
        width: binding.expectedCanvas ? dimension(binding.expectedCanvas.width) : null, height: binding.expectedCanvas ? dimension(binding.expectedCanvas.height) : null,
        htmlWidth: actualHTML ? dimension(html.width) : null, htmlHeight: actualHTML ? dimension(html.height) : null };
    },
    dispose() {
      if (disposed) return { alreadyDisposed: true, restored: 0, conflicts: 0, bridgeRemoved: false };
      let restored = 0, conflicts = 0;
      for (const entry of [...patches].reverse()) {
        if (stillOwned(entry)) { Object.defineProperty(entry.prototype, entry.name, entry.descriptor); restored++; }
        else conflicts++; // Never overwrite a foreign change.
      }
      let bridgeRemoved = false;
      const bridge = Object.getOwnPropertyDescriptor(realm, bridgeKey);
      if (bridge?.value === controller) { bridgeRemoved = Reflect.deleteProperty(realm, bridgeKey); if (!bridgeRemoved) conflicts++; }
      else if (bridge) conflicts++;
      disposed = true; transfers = new WeakMap(); directContexts = new WeakMap(); offscreenContexts = new WeakMap();
      return { alreadyDisposed: false, restored, conflicts, bridgeRemoved };
    },
  });
  try { Object.defineProperty(realm, bridgeKey, { configurable: true, enumerable: false, writable: false, value: controller }); }
  catch (error) {
    for (const entry of [...patches].reverse()) if (stillOwned(entry)) Object.defineProperty(entry.prototype, entry.name, entry.descriptor);
    disposed = true; throw error;
  }
  return controller;
}
