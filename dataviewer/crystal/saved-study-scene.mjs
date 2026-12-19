import { fractionalToCartesian, validateCell } from './lattice.mjs';

// Owned display for an exact, revalidated study. Coordinates remain in angstroms.
export function createSavedStudyScene(host, expectedStructureId) {
  let canvas, context, atoms = [], edges = [], center, radius, observer;
  let yaw = 0.65, pitch = -0.45, scale = 1, drag;
  const colors = { Mg: '#73c9d7', O: '#ef715d' };
  function clear() {
    observer?.disconnect(); observer = undefined;
    host.replaceChildren(); canvas = context = undefined;
    atoms = []; edges = []; center = undefined; drag = undefined;
  }
  function draw() {
    if (!canvas || !context || !center) return;
    const width = Math.max(1, host.clientWidth), height = 320;
    const dpr = Math.min(globalThis.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.fillStyle = '#111d2c'; context.fillRect(0, 0, width, height);
    const project = point => {
      const [x, y, z] = point.map((n, i) => n - center[i]);
      const a = x * Math.cos(yaw) + z * Math.sin(yaw);
      const b = -x * Math.sin(yaw) + z * Math.cos(yaw);
      const c = y * Math.cos(pitch) - b * Math.sin(pitch);
      const depth = y * Math.sin(pitch) + b * Math.cos(pitch);
      const perspective = 4 * radius / (4 * radius - depth);
      const unit = Math.min(width, height) * 0.38 / radius * scale;
      return [width / 2 + a * unit * perspective, height / 2 - c * unit * perspective, depth, unit * perspective];
    };
    for (const [start, end] of edges) {
      const a = project(start), b = project(end);
      context.beginPath(); context.moveTo(a[0], a[1]); context.lineTo(b[0], b[1]);
      context.strokeStyle = '#7c9caa'; context.lineWidth = 1.5; context.stroke();
    }
    const projected = atoms.map(atom => ({ element: atom.element, p: project(atom.position) })).sort((a, b) => a.p[2] - b.p[2]);
    for (const { element, p } of projected) {
      const r = Math.max(3, p[3] * 0.24);
      const gradient = context.createRadialGradient(p[0] - r * 0.3, p[1] - r * 0.3, 0, p[0], p[1], r);
      gradient.addColorStop(0, '#ffffff'); gradient.addColorStop(0.32, colors[element] ?? '#aebbc9');
      gradient.addColorStop(1, '#364451');
      context.beginPath(); context.arc(p[0], p[1], r, 0, 2 * Math.PI);
      context.fillStyle = gradient; context.fill();
    }
  }
  function reset() { yaw = 0.65; pitch = -0.45; scale = 1; draw(); }
  function zoom(factor) { scale = Math.max(0.5, Math.min(3, scale * factor)); draw(); }
  function show(structure) {
    clear();
    try {
      if (structure?.id !== expectedStructureId || structure.lattice?.unit !== 'angstrom'
        || structure.lattice?.convention !== 'row_vectors' || !Array.isArray(structure.sites)
        || !structure.sites.length || structure.sites.length > 25000
        || !Array.isArray(structure.periodic) || structure.periodic.length !== 3 || !structure.periodic.every(v => v === true)) {
        throw new Error('The exact saved periodic structure is unavailable or invalid.');
      }
      const vectors = validateCell(structure.lattice.vectors).vectors;
      atoms = structure.sites.map(site => {
        if (site.species?.length !== 1 || site.species[0].occupancy !== 1
          || !/^[A-Z][a-z]?$/.test(site.species[0].element)) throw new Error('Unsupported site species or occupancy.');
        return { element: site.species[0].element, position: fractionalToCartesian(vectors, site.fractional) };
      });
      const corners = Array.from({ length: 8 }, (_, mask) => [0, 1, 2].map(axis =>
        vectors.reduce((sum, vector, index) => sum + ((mask >> index) & 1) * vector[axis], 0)));
      for (let corner = 0; corner < 8; corner++) for (let axis = 0; axis < 3; axis++) {
        if (!(corner & (1 << axis))) edges.push([corners[corner], corners[corner | (1 << axis)]]);
      }
      center = corners[7].map(n => n / 2);
      radius = Math.max(...corners.map(p => Math.hypot(...p.map((n, i) => n - center[i]))),
        ...atoms.map(a => Math.hypot(...a.position.map((n, i) => n - center[i]))), 1);
      canvas = document.createElement('canvas'); canvas.tabIndex = 0;
      canvas.setAttribute('aria-label', 'Crystal scene. Arrow keys rotate, plus and minus zoom, Home resets.');
      context = canvas.getContext('2d');
      if (!context) throw new Error('Canvas rendering is unavailable.');
      host.append(canvas);
      canvas.addEventListener('keydown', event => {
        const actions = { ArrowLeft: () => yaw -= 0.15, ArrowRight: () => yaw += 0.15,
          ArrowUp: () => pitch -= 0.15, ArrowDown: () => pitch += 0.15,
          '+': () => zoom(1.2), '=': () => zoom(1.2), '-': () => zoom(0.8), Home: reset };
        if (actions[event.key]) { event.preventDefault(); actions[event.key](); draw(); }
      });
      canvas.addEventListener('pointerdown', event => {
        drag = [event.clientX, event.clientY]; canvas.setPointerCapture(event.pointerId);
      });
      canvas.addEventListener('pointermove', event => {
        if (!drag) return;
        yaw += (event.clientX - drag[0]) * 0.01; pitch += (event.clientY - drag[1]) * 0.01;
        drag = [event.clientX, event.clientY]; draw();
      });
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(type, () => { drag = undefined; });
      if (typeof ResizeObserver !== 'undefined') { observer = new ResizeObserver(draw); observer.observe(host); }
      reset();
      return { atoms: atoms.length, units: 'angstrom',
        transformation: 'Owned perspective display converts fractional row-vector coordinates to Cartesian. Sphere sizes are illustrative. Drag or use arrow keys to rotate.' };
    } catch (error) { clear(); throw error; }
  }
  return { show, clear, reset, zoom };
}
