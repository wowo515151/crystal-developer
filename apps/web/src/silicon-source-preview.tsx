import React, { useId } from 'react';
import { getSiliconSourceRecord, type SiliconSourceRecord } from './silicon-source-record.mjs';

/** Published table inspection only. This panel cannot import or run a model. */
export function SiliconSourcePreview() {
  const titleId = useId();
  let record: SiliconSourceRecord;
  try {
    record = getSiliconSourceRecord();
  } catch {
    return <section aria-labelledby={titleId}><h3 id={titleId}>Crystalline silicon absorption reference</h3>
      <p role="alert">The retained source reference is unavailable. No data was imported or saved.</p></section>;
  }
  return <section aria-labelledby={titleId}>
    <h3 id={titleId}>Crystalline silicon absorption reference</h3>
    <p><strong>Read-only source reference.</strong> Published band-to-band absorption at {record.context.temperatureK} K. This table has no model admission and is never imported or saved to the project.</p>
    <dl className="scientific-imports__identity">
      <div><dt>Source</dt><dd>{record.source.title} · {record.source.citation} · {record.source.location}</dd></div>
      <div><dt>Response</dt><dd>{record.context.response} · {record.context.direction}</dd></div>
      <div><dt>Measurement</dt><dd>{record.context.measurement}</dd></div>
      <div><dt>Uncertainty</dt><dd>{record.context.uncertaintyMeaning}. Covariance is unknown. No independent-error assumption is supplied.</dd></div>
      <div><dt>Unqualified context</dt><dd>Single-specimen thickness and doping, fundamental gap and direct-allowed gap are not established.</dd></div>
    </dl>
    <details>
      <summary>Inspect all {record.samples.length} published Table I rows</summary>
      <div className="scientific-imports__scroll" tabIndex={0} role="region" aria-label="Scrollable silicon Table I source rows">
        <table>
          <caption>Schinke et al., Table I. Published values and relative expanded uncertainties are shown as transcribed, without interpolation or unit conversion.</caption>
          <thead><tr><th scope="col">Wavelength [nm]</th><th scope="col">Band-to-band α [cm⁻¹]</th><th scope="col">Relative expanded U [%], k=2</th></tr></thead>
          <tbody>{record.samples.map(sample => <tr key={sample.wavelengthNm}>
            <th scope="row">{sample.wavelengthNm}</th><td>{sample.alphaCmInverse}</td><td>{sample.relativeExpandedUncertaintyPercent}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </details>
    <p>Table I values are retained where illustrative uncertainty figures elsewhere in the paper differ. No temperature conversion or uncertainty propagation is supplied.</p>
    <p>{record.source.authors.join(', ')} · {record.source.copyright}. <a href="https://doi.org/10.1063/1.4923379" rel="noreferrer">DOI {record.source.doi}</a> · <a href="https://creativecommons.org/licenses/by/3.0/" rel="noreferrer">{record.source.license}</a>.</p>
    <p>{record.source.changes}</p>
  </section>;
}
