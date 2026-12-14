import React, { useEffect, useState } from 'react';
import type { Structure, Vec3 } from '../../../packages/contracts/generated/dtos.js';
import type { CrystalDisplay } from './crystal-display.ts';
import { CrystalScene } from './crystal-scene.tsx';

const singleCell: Readonly<Vec3> = Object.freeze([1, 1, 1] as Vec3);
const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error);

/** Canonical catalogue/artifact path. It retains strict Structure validation in prepareCrystalDisplay. */
export function CrystalView({ structure, unitCell, repeat = singleCell }: { structure: Structure; unitCell: boolean; repeat?: Readonly<Vec3> }) {
  const [display, setDisplay] = useState<CrystalDisplay>();
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    setDisplay(undefined); setError('');
    void Promise.all([import('./crystal-display.ts'), import('../../../packages/contracts/generated/validators.mjs')])
      .then(([{ prepareCrystalDisplay }, contracts]) => {
        const prepared = prepareCrystalDisplay(structure, repeat, 'display:' + crypto.randomUUID(), contracts);
        if (!cancelled) setDisplay(prepared);
      }).catch(failure => { if (!cancelled) setError(messageOf(failure)); });
    return () => { cancelled = true; };
  }, [structure, repeat.join(',')]);
  return <CrystalScene display={display} displayError={error} unitCell={unitCell} identityLabel="Original structure" cellLabel="original cell representation"/>;
}
