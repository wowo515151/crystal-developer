import React, { useEffect, useId, useRef, useState } from 'react';
import { loadTeSourceRecord, type TeSourceRecord } from './te-source-record.mjs';

/** Read-only source inspection. This panel has no scientific or project mutation API. */
export function ThermoelectricSourcePreview() {
  const idPrefix = useId().replace(/:/g, '');
  const titleId = `${idPrefix}-te-source-preview-title`;
  const selectId = `${idPrefix}-te-source-record-select`;
  const [record, setRecord] = useState<Readonly<TeSourceRecord> | null>(null);
  const [sampleIndex, setSampleIndex] = useState<'13' | '16'>('16');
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
    const requestedIndex = sampleIndex;
    controller.current = next; setRecord(null); setState('loading');
    try {
      const result = await loadTeSourceRecord({ sampleIndex: requestedIndex, signal: next.signal });
      if (mounted.current && active === generation.current) { setRecord(result); setState('loaded'); }
    } catch (problem) {
      const code = problem && typeof problem === 'object' && 'code' in problem ? String((problem as { code: unknown }).code) : 'PREVIEW_UNAVAILABLE';
      if (mounted.current && active === generation.current) setState(code === 'ABORTED' ? 'cancelled' : 'error');
    } finally {
      if (active === generation.current) controller.current = null;
    }
  }

  function cancel() { controller.current?.abort(); }
  function chooseRecord(value: string) {
    if (value !== '13' && value !== '16') return;
    controller.current?.abort(); controller.current = null; generation.current++;
    setRecord(null); setState('idle'); setSampleIndex(value);
  }
  const selectedSheet = `#000${sampleIndex}`;
  const hasResistivity = record?.series.some(series => series.id === 'resistivity') ?? false;
  return <section aria-labelledby={titleId} aria-busy={state === 'loading'}>
    <h3 id={titleId}>Thermoelectric source curves</h3>
    <p><strong>Unqualified source preview.</strong> This indexed workbook record is not a physical-specimen match, a complete property pack, or an admitted result. It is never imported or saved to the project.</p>
    <label htmlFor={selectId}>Retained source record</label>{' '}
    <select id={selectId} value={sampleIndex} onChange={event => chooseRecord(event.currentTarget.value)}>
      <option value="16">teMatDb sheet #00016 · TP460-3</option>
      <option value="13">teMatDb sheet #00013 · source-local Figure 3 trace</option>
    </select>
    {state === 'idle' && <button type="button" onClick={() => { void load(); }}>Load teMatDb sheet {selectedSheet} preview</button>}
    {state === 'loading' && <><p role="status" aria-live="polite">Loading and checking the fixed source preview for sheet {selectedSheet}…</p><button type="button" onClick={cancel}>Cancel preview load</button></>}
    {state === 'cancelled' && <><p role="status" aria-live="polite">Preview load for sheet {selectedSheet} canceled. No data was imported or saved.</p><button type="button" onClick={() => { void load(); }}>Load sheet {selectedSheet} preview again</button></>}
    {state === 'error' && <><p role="alert">The pinned source preview for sheet {selectedSheet} could not be verified or loaded. No data was imported or saved.</p><button type="button" onClick={() => { void load(); }}>Retry sheet {selectedSheet} preview</button></>}
    {record && state === 'loaded' && <>
      <p role="status" aria-live="polite">Preview data verified against its pinned copy. Values below remain separate raw source curves; no conversion, interpolation, formula evaluation, or calculation was performed.</p>
      <dl className="scientific-imports__identity">
        <div><dt>Record identity</dt><dd>{record.recordId} · workbook sheet {record.identity.sheet} · source-local dataset index {record.identity.sampleIndex}</dd></div>
        <div><dt>Physical specimen</dt><dd>Not established by the indexed worksheet link.</dd></div>
        <div><dt>Source context</dt><dd>{record.sampleContext.label}{record.sampleContext.composition ? ` · ${record.sampleContext.composition}` : ''} · paper DOI {record.sampleContext.primaryPaperDOI}. {record.sampleContext.scope}</dd></div>
        <div><dt>Method / direction / carrier</dt><dd>Not supplied in the inspected worksheet cells.</dd></div>
        <div><dt>Uncertainty</dt><dd>Not supplied in the inspected worksheet cells.</dd></div>
        <div><dt>ρ (resistivity)</dt><dd>{hasResistivity ? 'Raw source resistivity is shown below in its original unit; no conductivity is inferred.' : 'Source columns are blank for this indexed sheet; no value is inferred.'}</dd></div>
        <div><dt>TC basis</dt><dd>Unspecified; not labeled total, lattice, or electronic thermal conductivity.</dd></div>
        <div><dt>Reported ZT</dt><dd>Not shown in this preview and not used as a calculation or result.</dd></div>
        <div><dt>Source workbook SHA-256</dt><dd><code>{record.source.workbookSHA256}</code></dd></div>
      </dl>
      {record.identity.sampleIndex === '13' && <p>Paper methods state 300–650 K; retained source curves include values above 650 K. Measurement applicability remains unresolved. The separate source curves keep their original temperature cells and unequal grids.</p>}
      {record.series.map(series => <section key={series.id} aria-labelledby={`${idPrefix}-te-source-${series.id}`}>
        <h4 id={`${idPrefix}-te-source-${series.id}`}>{series.quantityLabel} · source column {series.sourceLabel} {series.sourceHeaderUnit}</h4>
        <div className="scientific-imports__scroll" tabIndex={0} role="region" aria-label={'Scrollable raw source rows for ' + series.quantityLabel}>
          <table><caption>{record.identity.sheet}, source rows {series.points[0]?.sourceRow}–{series.points.at(-1)?.sourceRow} ({series.points.length} points); temperature source header {series.temperatureHeader}. Raw cell strings and row references are preserved independently for this series.</caption>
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
