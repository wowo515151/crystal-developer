import React, { useEffect, useRef, useState } from 'react';
import type { Structure, Vec3 } from '../../../packages/contracts/generated/dtos.js';
import type { CrystalDisplay } from './crystal-display.ts';

const singleCell: Readonly<Vec3> = Object.freeze([1, 1, 1] as Vec3);
const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error);
const xyz = (point: Readonly<Vec3>) => ({ x: point[0], y: point[1], z: point[2] });

export function CrystalView({ structure, unitCell, repeat = singleCell }: { structure: Structure; unitCell: boolean; repeat?: Readonly<Vec3> }) {
  const host = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState('Loading 3D renderer…');
  const [failed, setFailed] = useState(false);
  const [display, setDisplay] = useState<CrystalDisplay>();
  const repeatKey = repeat.join(',');
  useEffect(() => {
    const container = host.current;
    if (!container) return;
    let cancelled = false;
    let cleanup: (() => void) | undefined;
    setStatus('Loading 3D renderer…'); setFailed(false); setDisplay(undefined);
    container.dataset.renderStatus = 'loading';
    for (const key of ['atomCount', 'webgl', 'geometryHash', 'markerBounds', 'displayId', 'originalId', 'repeat']) delete container.dataset[key];
    void (async () => {
      const [{ prepareCrystalDisplay }, contracts] = await Promise.all([
        import('./crystal-display.ts'), import('../../../packages/contracts/generated/validators.mjs'),
      ]);
      const projected = prepareCrystalDisplay(structure, repeat, 'display:' + crypto.randomUUID(), contracts);
      if (cancelled) return;
      setDisplay(projected);
      container.dataset.originalId = projected.originalId;
      container.dataset.displayId = projected.displayId;
      container.dataset.repeat = projected.repeat.join(',');
      const imported = await import('3dmol');
      if (cancelled) return;
      const fallback = Reflect.get(imported, 'default') as typeof imported | undefined;
      const mol = typeof imported.createViewer === 'function' ? imported : fallback;
      if (!mol || typeof mol.createViewer !== 'function') throw new Error('The 3D renderer could not initialize.');
      const viewer = mol.createViewer(container, { backgroundColor: '#f7faf8', antialias: true });
      const ownedContext = viewer.getRenderer().getContext();
      const contextLoss = ownedContext?.getExtension('WEBGL_lose_context');
      let observer: ResizeObserver | undefined;
      cleanup = () => {
        observer?.disconnect();
        try { viewer.clear(); }
        finally {
          if (ownedContext && !ownedContext.isContextLost()) contextLoss?.loseContext();
          container.replaceChildren();
        }
      };
      const markers = `${projected.points.length}\nDisplay-only site markers\n` + projected.points.map(point =>
        `${point.element} ${point.cartesian[0]} ${point.cartesian[1]} ${point.cartesian[2]}`).join('\n');
      viewer.addModel(markers, 'xyz'); viewer.setStyle({}, { sphere: { radius: 0.45 } });
      if (unitCell) for (let corner = 0; corner < 8; corner++) for (let axis = 0; axis < 3; axis++) {
        if (!(corner & (1 << axis))) viewer.addLine({ start: xyz(projected.corners[corner]), end: xyz(projected.corners[corner | (1 << axis)]), color: '#78958c', linewidth: 1 });
      }
      const atoms = viewer.selectedAtoms({});
      if (atoms.length !== projected.points.length) throw new Error('The renderer marker count differs from the native display projection.');
      const positions = atoms.map((atom, index) => {
        const observed = [atom.x, atom.y, atom.z].map(value => {
          if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('The renderer returned a nonfinite or missing marker coordinate.');
          return value;
        });
        if (observed.some((value, axis) => Math.abs(value - projected.points[index].cartesian[axis]) > 1e-9 * Math.max(1, Math.abs(projected.points[index].cartesian[axis])))) throw new Error('The renderer coordinates differ from the native display projection.');
        return observed;
      });
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(positions)));
      if (cancelled) return;
      container.dataset.geometryHash = [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, '0')).join('');
      container.dataset.markerBounds = JSON.stringify([0, 1, 2].map(axis => [Math.min(...positions.map(point => point[axis])), Math.max(...positions.map(point => point[axis]))]));
      viewer.zoomTo(); viewer.render();
      observer = new ResizeObserver(() => { viewer.resize(); viewer.render(); }); observer.observe(container);
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      if (cancelled) return;
      const gl = viewer.getRenderer().getContext();
      const live = Boolean(gl && !gl.isContextLost());
      container.dataset.webgl = String(live); container.dataset.atomCount = String(atoms.length);
      if (!live) throw new Error('A live WebGL context is unavailable. Exact structure data remain inspectable.');
      container.dataset.renderStatus = 'rendered';
      setStatus(`${atoms.length} site markers · drag to rotate · scroll to zoom`);
    })().catch(error => {
      if (!cancelled) { cleanup?.(); cleanup = undefined; container.dataset.renderStatus = 'failed'; setFailed(true); setStatus(messageOf(error)); }
    });
    return () => { cancelled = true; cleanup?.(); };
  }, [structure, unitCell, repeatKey]);
  return <div className="crystal-view">
    <div ref={host} className="crystal-canvas" data-testid="crystal-view" aria-label="Interactive crystal site positions"/>
    <div className={failed ? 'viewer-caption error-text' : 'viewer-caption'} role="status">{status}</div>
    {display && <p className="viewer-caption" data-testid="crystal-display-identity">Original structure {display.originalId} · repeat {display.repeat.join(' × ')} · {display.derived ? `display-only derived structure ${display.displayId}` : 'original cell representation'}</p>}
    <p className="fineprint">Markers show site positions, not measured atomic radii. Bonds are not displayed. A repeated display does not establish stability, property evidence or scientific eligibility.</p>
  </div>;
}
