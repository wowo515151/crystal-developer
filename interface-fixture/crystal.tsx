import React from 'react';
import { createRoot } from 'react-dom/client';
import { CrystalView } from '../apps/web/src/crystal-view.tsx';
import { crystalDisplayChecks } from '../apps/web/tests/crystal-display-cases.ts';
import { tutorialStructure } from '../apps/web/src/tutorial.ts';
import type { Vec3 } from '../packages/contracts/generated/dtos.js';
import '../apps/web/src/styles.css';

const root = createRoot(document.getElementById('display-root')!);
let serial = 0;
const probe = {
  nativeChecks: crystalDisplayChecks,
  show(kind: 'ordered' | 'disordered' | 'nonperiodic', repeat: Vec3) {
    if (!['ordered', 'disordered', 'nonperiodic'].includes(kind)) throw new Error('Unknown display fixture');
    const structure = JSON.parse(JSON.stringify(tutorialStructure)) as typeof tutorialStructure;
    if (kind === 'disordered') structure.sites[0].species[0].occupancy = 0.5;
    if (kind === 'nonperiodic') structure.periodic[2] = false;
    root.render(<main key={++serial}><h1>Native display-only geometry fixture</h1><p>Synthetic site positions. No scientific record, capability or eligibility is created.</p><CrystalView structure={structure} repeat={repeat} unitCell/></main>);
  },
  clear() { root.render(<p data-testid="crystal-unmounted">Display unmounted</p>); },
  close() { root.unmount(); },
};
declare global { interface Window { crystalDisplayProbe: typeof probe } }
window.crystalDisplayProbe = probe;
