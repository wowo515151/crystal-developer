import React, { useId } from 'react';
import { getSiliconBlochSourceLead, getSiliconSourceRecord, type SiliconSourceRecord } from './silicon-source-record.mjs';

/** Published table inspection only. This panel cannot import or run a model. */
export function SiliconSourcePreview() {
  const titleId = useId();
  const leadTitleId = useId();
  let record: SiliconSourceRecord;
  try {
    record = getSiliconSourceRecord();
  } catch {
    return <section aria-labelledby={titleId}><h3 id={titleId}>Crystalline silicon absorption reference</h3>
      <p role="alert">The retained source reference is unavailable. No data was imported or saved.</p></section>;
  }
  let blochLead;
  try {
    blochLead = getSiliconBlochSourceLead();
  } catch {
    blochLead = null;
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
    <section aria-labelledby={leadTitleId}>
      <h4 id={leadTitleId}>Silicon CBM Bloch coefficients · unadmitted source lead</h4>
      {blochLead ? <>
        <p><strong>Metadata only.</strong> No supplementary coefficient contents are loaded, displayed, or admitted.</p>
        <dl className="scientific-imports__identity">
          <div><dt>Publication</dt><dd>{blochLead.source.title} · {blochLead.source.journalCitation} · {blochLead.source.doi}</dd></div>
          <div><dt>Candidate file listing</dt><dd>{blochLead.source.ancillaryFileName} · arXiv lists {blochLead.source.ancillaryListingSize}. Exact byte count and SHA-256 have not been verified.</dd></div>
          <div><dt>Scientific scope</dt><dd>{blochLead.scientificScope.coefficientMeaning}. The lead concerns the six bulk silicon conduction-band valleys.</dd></div>
          <div><dt>File-to-method binding</dt><dd>{blochLead.scientificScope.fileToMethodBinding}</dd></div>
          <div><dt>Rights</dt><dd>{blochLead.source.ancillaryFileLicense}. The article’s arXiv distribution license does not clear the ancillary data for reuse.</dd></div>
          <div><dt>Admission</dt><dd>Numerical data, model input, and publication are all withheld pending file identity and rights evidence.</dd></div>
        </dl>
        <p><a href={blochLead.source.arxivUrl} rel="noreferrer">Official arXiv article record</a> · <a href={blochLead.source.ancillaryListingUrl} rel="noreferrer">Official ancillary file listing</a></p>
        <p>Bloch coefficients are complex amplitudes. The paper’s PAW plane-wave component is not an all-electron reconstruction.</p>
      </> : <p role="alert">Source-lead metadata is unavailable. No supplementary data was loaded or admitted.</p>}
    </section>
  </section>;
}
