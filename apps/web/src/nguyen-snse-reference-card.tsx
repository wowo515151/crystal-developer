import { useLayoutEffect, useRef, useState } from 'react';
import type { WorkbenchSession, WorkbenchSnapshot } from '../../headless/src/workbench-session.ts';
import { nguyenSnSeCurveInputs } from '../../../packages/data/src/te-nguyen-snse-reference.mjs';
import { calculateNguyenSnSeReference } from '../../../packages/thermoelectric/src/nguyen-snse-reference.ts';
import { SnSeProjectReferenceControls } from './snse-project-reference-controls.tsx';

type Reference = Awaited<ReturnType<typeof calculateNguyenSnSeReference>>;

/** Source-class reference with an explicit project selection. */
export function NguyenSnSeReferenceCard({ session, project, busy }: {
  session: WorkbenchSession; project: NonNullable<WorkbenchSnapshot['project']>; busy: boolean;
}) {
  const [state, setState] = useState<'idle' | 'calculating' | 'complete' | 'error'>('idle');
  const [reference, setReference] = useState<Reference>();
  const generation = useRef(0);
  useLayoutEffect(() => {
    generation.current++;
    setReference(undefined);
    setState('idle');
    return () => { generation.current++; };
  }, [session, project.id, project.revision]);

  const calculate = async () => {
    const request = ++generation.current;
    setReference(undefined);
    setState('calculating');
    try {
      const result = await calculateNguyenSnSeReference();
      if (generation.current === request) { setReference(result); setState('complete'); }
    } catch {
      if (generation.current === request) { setReference(undefined); setState('error'); }
    }
  };

  return <section className="project-strip" aria-label="Bi-doped SnSe source-class reference" aria-busy={state === 'calculating'}>
    <div className="project-status"><strong>Bi-doped SnSe · source-class reference</strong>
      <span className="fineprint">Nominal Bi 6% hot-pressed polycrystalline class, parallel to pressing. No unique shared physical coupon or project material is established.</span></div>
    <details><summary>Methods and limits</summary>
      <p>The authors collected Seebeck and electrical conductivity simultaneously on transport bars. They calculated total thermal conductivity from diffusivity, density and literature heat capacity; the latter was extrapolated. Thermal specimens had different geometry.</p>
      <p>The authors discuss bipolar transport and identify a Bi secondary phase. Carrier concentration, pointwise uncertainty and thermal electrical boundary are unknown. The native calculation therefore cannot establish ZT. No scientific or device qualification is implied.</p>
    </details>
    <p>Nguyen et al., <em>Nanoscale Research Letters</em> 13, 200 (2018). <a href="https://doi.org/10.1186/s11671-018-2500-y" target="_blank" rel="noreferrer">Article</a> · <a href="https://pmc.ncbi.nlm.nih.gov/articles/PMC6035122/" target="_blank" rel="noreferrer">NLM PMC</a> · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>. Selected source cells are normalized for this reference; no author or NLM endorsement.</p>
    <button type="button" onClick={() => void calculate()} disabled={busy || state === 'calculating'}>Calculate conditional reference at source temperatures</button>
    {state === 'calculating' && <p role="status" aria-live="polite">Verifying the pinned source reference…</p>}
    {state === 'error' && <p role="alert">The pinned source reference could not be verified or calculated. No result is displayed.</p>}
    {state === 'complete' && reference && <section aria-label="Conditional source-class results">
      <p role="status" aria-live="polite">Exact source temperatures, conditional native power factor and unknown ZT.</p>
      <div className="table-scroll" tabIndex={0} role="region" aria-label="Source transport values and conditional power factor">
        <table><caption>Source-class transport reference</caption>
          <thead><tr><th scope="col">T (K)</th><th scope="col">S (µV/K)</th><th scope="col">σ (S/cm)</th><th scope="col">κ (W/(m·K))</th><th scope="col">PF (W/(m·K²))</th><th scope="col">ZT</th></tr></thead>
          <tbody>{reference.results.map(({ temperatureK, calculation }, index) => <tr key={temperatureK}>
            <th scope="row">{temperatureK}</th>
            <td>{nguyenSnSeCurveInputs[0]?.samples[index]?.value ?? 'Unknown'}</td>
            <td>{nguyenSnSeCurveInputs[1]?.samples[index]?.value ?? 'Unknown'}</td>
            <td>{nguyenSnSeCurveInputs[2]?.samples[index]?.value ?? 'Unknown'}</td>
            <td>{calculation.powerFactor.status === 'known' ? `≈ ${calculation.powerFactor.value.toPrecision(5)}` : calculation.powerFactor.reason}</td>
            <td>{calculation.zt.status === 'unknown' ? `Unknown · ${calculation.zt.reason}` : 'Not shown'}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <p>Thermal values are author-derived, not directly measured conductivity. Source-class association does not establish an identical physical specimen.</p>
    </section>}
    <SnSeProjectReferenceControls session={session} project={project} busy={busy} reference="nguyen" />
  </section>;
}
