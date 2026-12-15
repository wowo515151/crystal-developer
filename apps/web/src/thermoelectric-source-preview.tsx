import React, { useEffect, useRef, useState } from 'react';
import { loadTeSourceRecord, type TeSourceRecord } from './te-source-record.mjs';

/** Read-only source inspection. This panel has no scientific or project mutation API. */
export function ThermoelectricSourcePreview() {
  const [record, setRecord] = useState<Readonly<TeSourceRecord> | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'loaded' | 'error' | 'cancelled'>('idle');
  const controller = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; generation.current++; controller.current?.abort(); };
  }, []);

  async function load() {
    if (controller.current) controller.current.abort();
    const active = ++generation.current, next = new AbortController();
    controller.current = next; setRecord(null); setState('loading');
    try {
      const result = await loadTeSourceRecord({ signal: next.signal });
      if (mounted.current && active === generation.current) { setRecord(result); setState('loaded'); }
    } catch (problem) {
      const code = problem && typeof problem === 'object' && 'code' in problem ? String((problem as { code: unknown }).code) : 'PREVIEW_UNAVAILABLE';
      if (mounted.current && active === generation.current) setState(code === 'ABORTED' ? 'cancelled' : 'error');
    } finally {
      if (active === generation.current) controller.current = null;
    }
  }

  function cancel() { controller.current?.abort(); }
  return <section aria-labelledby="te-source-preview-title" aria-busy={state === 'loading'}>
    <h3 id="te-source-preview-title">Thermoelectric source curves</h3>
    <p><strong>Unqualified source preview.</strong> This indexed workbook record is not a physical-specimen match, a complete property pack, or an admitted result. It is never imported or saved to the project.</p>
    {state === 'idle' && <button type="button" onClick={() => { void load(); }}>Load teMatDb sheet #00016 preview</button>}
    {state === 'loading' && <><p role="status" aria-live="polite">Loading and checking the fixed source preview…</p><button type="button" onClick={cancel}>Cancel preview load</button></>}
    {state === 'cancelled' && <><p role="status" aria-live="polite">Preview load canceled. No data was imported or saved.</p><button type="button" onClick={() => { void load(); }}>Load fixed preview again</button></>}
    {state === 'error' && <><p role="alert">The pinned source preview could not be verified or loaded. No data was imported or saved.</p><button type="button" onClick={() => { void load(); }}>Retry fixed preview</button></>}
    {record && state === 'loaded' && <>
      <p role="status" aria-live="polite">Preview data verified against its pinned copy. Values below remain separate raw source curves; no conversion, interpolation, formula evaluation, or calculation was performed.</p>
      <dl className="scientific-imports__identity">
        <div><dt>Record identity</dt><dd>{record.recordId} · workbook sheet {record.identity.sheet} · dataset index {record.identity.sampleIndex}</dd></div>
        <div><dt>Physical specimen</dt><dd>Not established by the indexed worksheet link.</dd></div>
        <div><dt>Compilation context</dt><dd>{record.sampleContext.label} · {record.sampleContext.composition} · paper DOI {record.sampleContext.primaryPaperDOI}</dd></div>
        <div><dt>Method / direction / carrier</dt><dd>Not supplied in the inspected worksheet cells.</dd></div>
        <div><dt>Uncertainty</dt><dd>Not supplied in the inspected worksheet cells.</dd></div>
        <div><dt>ρ (resistivity)</dt><dd>Source columns are blank for this indexed sheet; no value is inferred.</dd></div>
        <div><dt>TC basis</dt><dd>Unspecified; not labeled total, lattice, or electronic thermal conductivity.</dd></div>
        <div><dt>Reported ZT</dt><dd>Not shown in this preview and not used as a calculation or result.</dd></div>
        <div><dt>Source workbook SHA-256</dt><dd><code>{record.source.workbookSHA256}</code></dd></div>
      </dl>
      {record.series.map(series => <section key={series.id} aria-labelledby={'te-source-' + series.id}>
        <h4 id={'te-source-' + series.id}>{series.quantityLabel} · source column {series.sourceLabel} {series.sourceHeaderUnit}</h4>
        <div className="scientific-imports__scroll" tabIndex={0} role="region" aria-label={'Scrollable raw source rows for ' + series.quantityLabel}>
          <table><caption>{record.identity.sheet}, rows 9–19; temperature source header {series.temperatureHeader}. Raw cell strings and row references are preserved.</caption>
            <thead><tr><th scope="col">Source row</th><th scope="col">Temperature cell · T [K]</th><th scope="col">Value cell · {series.sourceHeaderUnit}</th></tr></thead>
            <tbody>{series.points.map(point => <tr key={point.sourceRow}>
              <th scope="row">{point.sourceRow}</th><td><code>{point.temperatureCell}</code> · <code>{point.temperatureRaw}</code></td><td><code>{point.valueCell}</code> · <code>{point.valueRaw}</code></td>
            </tr>)}</tbody>
          </table>
        </div>
      </section>)}
      <p>Source: {record.source.attribution} <a href="https://creativecommons.org/licenses/by/4.0/" rel="noreferrer">CC BY 4.0 license</a>. <a href={record.source.versionedFileURL} rel="noreferrer">Versioned workbook record</a>.</p>
    </>}
  </section>;
}

export default ThermoelectricSourcePreview;
