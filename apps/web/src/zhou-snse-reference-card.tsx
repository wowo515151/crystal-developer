import { useLayoutEffect, useRef, useState } from 'react';
import type { WorkbenchSession, WorkbenchSnapshot } from '../../headless/src/workbench-session.ts';
import { zhouSnSeElectricalCurveInputs } from '../../../packages/data/src/te-zhou-snse-reference.mjs';
import { calculateZhouSnSeElectricalReference } from '../../../packages/thermoelectric/src/zhou-snse-reference.ts';
import { SnSeProjectReferenceControls } from './snse-project-reference-controls.tsx';

type Reference = Awaited<ReturnType<typeof calculateZhouSnSeElectricalReference>>;

/** Source-local reference with an explicit project selection. */
export function ZhouSnSeReferenceCard({ session, project, busy }: {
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
      const result = await calculateZhouSnSeElectricalReference();
      if (generation.current === request) { setReference(result); setState('complete'); }
    } catch {
      if (generation.current === request) { setReference(undefined); setState('error'); }
    }
  };

  return <section className="project-strip" aria-label="Purified SnSe electrical source reference"
    data-testid="te-zhou-snse-source-reference" aria-busy={state === 'calculating'}>
    <div className="project-status"><strong>Purified SnSe · electrical source reference</strong>
      <span className="fineprint">Nominal Na0.03Sn0.965Se polycrystalline class, parallel to SPS pressing. This is not a unique physical specimen or a project material.</span></div>
    <details><summary>Methods and limits</summary>
      <p>The authors report simultaneous Seebeck and electrical conductivity measurements. The 22 exact source temperatures support conditional native power-factor arithmetic. Carrier concentration and derived uncertainty are unknown.</p>
      <p>The separate Figure 4f SNU-1 thermal series has no established matching specimen or electrical boundary and is not used for ZT. Figure 4e’s workbook contains heat capacity despite the caption’s thermal-conductivity label. No interpolation or device or scientific admission is implied.</p>
      <p>Figure 5c contains the authors’ calculated power factor. It is not an independent measured validation.</p>
    </details>
    <p>Zhou et al., <em>Nature Materials</em> 20, 1378–1384 (2021). <a href="https://doi.org/10.1038/s41563-021-01064-6" target="_blank" rel="noreferrer">Article</a> · <a href="https://pmc.ncbi.nlm.nih.gov/articles/PMC8463294/" target="_blank" rel="noreferrer">NLM PMC published version</a> · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>. Selected source cells are normalized for this reference; no author or NLM endorsement.</p>
    <button type="button" onClick={() => void calculate()} disabled={busy || state === 'calculating'}>Calculate conditional PF at source temperatures</button>
    {state === 'calculating' && <p role="status" aria-live="polite">Calculating the pinned electrical reference…</p>}
    {state === 'error' && <p role="alert">The pinned source reference could not be verified or calculated. No result is displayed.</p>}
    {state === 'complete' && reference && <section aria-label="Conditional electrical results">
      <p role="status" aria-live="polite">Conditional native PF at the exact source temperatures. ZT is unknown without compatible thermal input.</p>
      <div className="table-scroll" tabIndex={0} role="region" aria-label="Source electrical knots and conditional power factor">
        <table><caption>Source S and σ with conditional native PF</caption>
          <thead><tr><th scope="col">T (K)</th><th scope="col">S (µV/K)</th><th scope="col">σ (S/cm)</th><th scope="col">PF (W/(m·K²))</th><th scope="col">ZT</th></tr></thead>
          <tbody>{reference.results.map(({ temperatureK, calculation }, index) => <tr key={temperatureK}>
            <th scope="row">{temperatureK}</th>
            <td>{zhouSnSeElectricalCurveInputs[0]?.samples[index]?.value ?? 'Unknown'}</td>
            <td>{zhouSnSeElectricalCurveInputs[1]?.samples[index]?.value ?? 'Unknown'}</td>
            <td>{calculation.powerFactor.status === 'known' ? `≈ ${calculation.powerFactor.value.toPrecision(5)}` : calculation.powerFactor.reason}</td>
            <td>{calculation.zt.status === 'unknown' ? `Unknown · ${calculation.zt.reason}` : 'Not shown'}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <p>Source-class arithmetic, not measured PF or a validated material result. Project selections retain source inputs only.</p>
    </section>}
    <SnSeProjectReferenceControls session={session} project={project} busy={busy} reference="zhou" />
  </section>;
}
