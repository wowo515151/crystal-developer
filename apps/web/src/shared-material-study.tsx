import { useEffect, useMemo, useRef, useState } from 'react';
import type { JsonRecord } from '../../../packages/contracts/generated/dtos.js';
import type { SharedMaterialStudySelection } from '../../../packages/data/src/shared-material-study.ts';
import { initializeMgoCostWorksheetForm, mgoCostCategories, summarizeMgoCostWorksheet, type MgoCostCategory, type MgoCostWorksheetInput } from '../../../packages/data/src/mgo-process-reference.ts';
import type { WorkbenchSession, WorkbenchSnapshot } from '../../headless/src/workbench-session.ts';

type Choice = JsonRecord & { phaseId: string; structureId: string; formulaLabel: string; phaseLabel: string };
const pretty = (value: unknown) => JSON.stringify(value, null, 2);
const row = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const costLabels: Record<MgoCostCategory, string> = {
  'input-materials': 'Input materials', 'reagents-consumables': 'Reagents and consumables', energy: 'Energy', equipment: 'Equipment',
  labor: 'Labor', 'utilities-waste': 'Utilities and waste', 'quality-control': 'Quality control',
};
const blankMgoCostForm = () => initializeMgoCostWorksheetForm(undefined);

export function SharedMaterialStudy({ session, project, busy }: {
  session: WorkbenchSession; project: NonNullable<WorkbenchSnapshot['project']>; busy: boolean;
}) {
  const [choices, setChoices] = useState<readonly Choice[]>([]);
  const [selected, setSelected] = useState('');
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [linkStudy, setLinkStudy] = useState('');
  const [linkWorksheet, setLinkWorksheet] = useState('');
  const [costCurrency, setCostCurrency] = useState(blankMgoCostForm().currency);
  const [costPriceDate, setCostPriceDate] = useState(blankMgoCostForm().priceDate);
  const [costLocation, setCostLocation] = useState(blankMgoCostForm().location);
  const [costRationale, setCostRationale] = useState(blankMgoCostForm().rationale);
  const [costAssumptions, setCostAssumptions] = useState<Record<MgoCostCategory, string>>({ ...blankMgoCostForm().batchCostAssumptions });
  const activeFormProjectId = useRef(project.id);
  const hydratedMgoProjects = useRef(new Set<string>());
  const editedMgoProjects = useRef(new Set<string>());
  const values = useMemo(() => choices.map(value => ({ value: JSON.stringify([value.phaseId, value.structureId]), choice: value })), [choices]);
  useEffect(() => {
    let active = true;
    void session.listSharedMaterialStudyChoices().then(result => {
      if (active) { setChoices(result as readonly Choice[]); if (result.length) setSelected(JSON.stringify([result[0].phaseId, result[0].structureId])); }
    }).catch(failure => { if (active) setError(failure instanceof Error ? failure.message : String(failure)); });
    return () => { active = false; };
  }, [session, project.id]);
  useEffect(() => {
    const latest = project.mgoProcessCostWorksheets.at(-1);
    const form = blankMgoCostForm();
    if (activeFormProjectId.current !== project.id) {
      activeFormProjectId.current = project.id;
      if (latest) {
        const saved = initializeMgoCostWorksheetForm(latest);
        setCostCurrency(saved.currency); setCostPriceDate(saved.priceDate); setCostLocation(saved.location);
        setCostRationale(saved.rationale); setCostAssumptions({ ...saved.batchCostAssumptions });
        hydratedMgoProjects.current.add(project.id);
      } else {
        setCostCurrency(form.currency); setCostPriceDate(form.priceDate); setCostLocation(form.location);
        setCostRationale(form.rationale); setCostAssumptions({ ...form.batchCostAssumptions });
        hydratedMgoProjects.current.delete(project.id);
      }
      return;
    }
    if (!latest || hydratedMgoProjects.current.has(project.id)) return;
    if (!editedMgoProjects.current.has(project.id)) {
      const saved = initializeMgoCostWorksheetForm(latest);
      setCostCurrency(saved.currency); setCostPriceDate(saved.priceDate); setCostLocation(saved.location);
      setCostRationale(saved.rationale); setCostAssumptions({ ...saved.batchCostAssumptions });
    }
    hydratedMgoProjects.current.add(project.id);
  }, [project.id, project.mgoProcessCostWorksheets]);
  const markMgoFormEdited = () => { editedMgoProjects.current.add(project.id); };
  const save = async () => {
    const value = values.find(option => option.value === selected)?.choice;
    if (!value) return;
    setPending(true); setError(''); setMessage('');
    try {
      const selection: SharedMaterialStudySelection = { phaseId: value.phaseId, structureId: value.structureId };
      const result = await session.saveSharedMaterialStudy(selection);
      setMessage(`${result.created ? 'Source binding saved' : 'Existing source binding confirmed'} in project revision ${result.revision} (${result.durability}). Revision SHA-256: ${result.revisionHash}`);
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { setPending(false); }
  };
  const saveMgoRoute = async () => {
    setPending(true); setError(''); setMessage('');
    try {
      const batchCostAssumptions = Object.fromEntries(mgoCostCategories.map(category => [category, costAssumptions[category].trim() || null])) as MgoCostWorksheetInput['batchCostAssumptions'];
      const result = await session.saveMgoLiteratureRouteReference({ currency: costCurrency || null, priceDate: costPriceDate || null,
        location: costLocation.trim() || null, batchCostAssumptions }, costRationale);
      setMessage(`Literature route and separate user-input worksheet saved in project revision ${result.revision} (${result.durability}). No process or cost evaluation was run.`);
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { setPending(false); }
  };
  const saveReferenceLink = async () => {
    if (!linkStudy || !linkWorksheet) return;
    setPending(true); setError(''); setMessage('');
    try {
      const result = await session.saveStudyProcessReferenceLink(linkStudy, linkWorksheet);
      setMessage(`${result.created ? 'Documentary reference link saved' : 'Existing documentary reference link confirmed'} in project revision ${result.revision} (${result.durability}). Physical join remains not admitted.`);
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { setPending(false); }
  };
  return <section className="project-strip" aria-label="Shared known-material study" data-testid="shared-material-study">
    <div className="project-status"><strong>Shared known-material study</strong><span className="fineprint">Bind one exact material record from the project’s registered real pack. Saving adds an immutable project revision.</span></div>
    <div className="project-actions">
      <label htmlFor="shared-material-study-choice">Registered phase and structure</label>
      <select id="shared-material-study-choice" value={selected} onChange={event => setSelected(event.currentTarget.value)} disabled={pending || busy || !choices.length}>
        {values.map(option => {
          const originals = Array.isArray(option.choice.originalRecordIds) ? option.choice.originalRecordIds : [];
          return <option key={option.value} value={option.value}>{option.choice.formulaLabel} · {option.choice.phaseLabel} · {String(originals[0] ?? option.choice.structureId)}</option>;
        })}
      </select>
      <button onClick={() => void save()} disabled={pending || busy || !selected}>Save source binding</button>
    </div>
    {error && <p className="project-warning" role="alert">Source binding failed: {error}</p>}
    {message && <p className="project-message" role="status">{message}</p>}
    {!choices.length && !error && <p className="fineprint" role="status">No compatible phase/structure row is currently available in the registered real pack.</p>}
    {project.sharedMaterialStudyIssues.map((issue, index) => <p className="project-warning" role="alert" key={index}>A saved source binding could not be verified against the current registered source. Its stored bytes remain unchanged. <code>{String(issue.phaseId ?? '')} {String(issue.structureId ?? '')}</code></p>)}
    {project.sharedMaterialStudies.map((study, index) => {
      const material = row(study.material), pack = row(study.pack), associations = row(study.associations);
      return <details key={`${String(study.bindingSHA256)}-${index}`} data-testid="saved-shared-material-study">
        <summary>{String(material.formulaLabel ?? 'Material')} · {String(material.phaseId ?? '')} · source binding {String(study.bindingSHA256 ?? '').slice(0, 16)}</summary>
        <dl className="metadata">
          <div><dt>Registered pack</dt><dd>{String(pack.id ?? '')} / {String(pack.version ?? '')}</dd></div>
          <div><dt>Manifest SHA-256</dt><dd className="hash">{String(pack.manifestSHA256 ?? '')}</dd></div>
          <div><dt>External phase mapping</dt><dd>{String(material.externalPhaseMapping ?? 'unknown')}</dd></div>
          <div><dt>Measured specimen</dt><dd>{String(row(material.measuredSpecimen).status ?? 'unknown')}</dd></div>
          <div><dt>Physical product form</dt><dd>{String(row(material.physicalProductForm).status ?? 'unknown')}</dd></div>
        </dl>
        <p>Electronic transport, process route, cost, and device associations are all unknown until separately evidenced and admitted.</p>
        <p>Property scalars below are retained as exact source records. They are not transferred as specimen, product-form, or device values.</p>
        <details><summary>Exact source property records and conditions</summary><pre>{pretty(study.properties)}</pre></details>
        <details><summary>Saved source lineage and unknowns</summary><pre>{pretty({ material, result: study.result, associations })}</pre></details>
      </details>;
    })}
    <section aria-label="Saved documentary provenance link" data-testid="study-process-reference-link">
      <h3>Documentary provenance link</h3>
      <p>This saved link records documentary / nominal MgO relevance only. It does not join the study to a physical phase, specimen, product form, property, or manufacturing result; physical join is not admitted.</p>
      <fieldset disabled={pending || busy || !project.sharedMaterialStudies.length || !project.mgoProcessCostWorksheets.length}>
        <legend>Link currently validated project records</legend>
        <label htmlFor="study-process-link-study">Saved source study</label>
        <select id="study-process-link-study" value={linkStudy} onChange={event => setLinkStudy(event.currentTarget.value)}>
          <option value="">Choose a saved MgO source study</option>{project.sharedMaterialStudies.filter(study => row(study.material).formulaLabel === 'MgO').map(study => <option key={String(study.bindingSHA256)} value={String(study.bindingSHA256)}>MgO · {String(study.bindingSHA256).slice(0, 16)}</option>)}
        </select>
        <label htmlFor="study-process-link-worksheet">Saved cost worksheet</label>
        <select id="study-process-link-worksheet" value={linkWorksheet} onChange={event => setLinkWorksheet(event.currentTarget.value)}>
          <option value="">Choose a validated worksheet</option>{project.mgoProcessCostWorksheets.map(worksheet => <option key={String(worksheet.id)} value={String(worksheet.id)}>Worksheet v{String(worksheet.version)} · user assumptions</option>)}
        </select>
        <button type="button" onClick={() => void saveReferenceLink()} disabled={!linkStudy || !linkWorksheet}>Save documentary link</button>
      </fieldset>
      {project.studyProcessReferenceLinkIssues.map((issue, index) => <p className="project-warning" role="alert" key={index}>Saved link is inert because current same-project provenance did not validate. Original bytes remain unchanged. <code>{String(issue.reason ?? 'Validation issue')}</code></p>)}
      {project.studyProcessReferenceLinks.map((link, index) => {
        const linkWorksheet = row(link.worksheet);
        const worksheet = project.mgoProcessCostWorksheets.find(value => value.id === linkWorksheet.id && value.version === linkWorksheet.version);
        const subtotal = worksheet ? summarizeMgoCostWorksheet(worksheet) : undefined;
        return <details key={`${String(link.bindingSHA256)}-${index}`} data-testid="saved-study-process-reference-link">
          <summary>{String(link.label)} · saved provenance navigation</summary>
          <p>Physical join: not admitted. No specimen, phase, property, cost total, or device claim is transferred.</p>
          <p>Selected saved worksheet: {String(linkWorksheet.id ?? 'unknown')} · v{String(linkWorksheet.version ?? 'unknown')}.</p>
          {subtotal && <p>Derived {subtotal.label.replaceAll('-', ' ')}: {subtotal.subtotal !== null && subtotal.currency !== null
            ? `${subtotal.subtotal} ${subtotal.currency} per declared study batch`
            : 'unavailable until currency and at least one valid entered amount are present'}; category coverage {subtotal.coveredCategories.length} of {mgoCostCategories.length}. This remains a partial subtotal.</p>}
          <pre>{pretty(link)}</pre>
        </details>;
      })}
    </section>
    <section aria-label="MgO literature process and cost reference" data-testid="mgo-process-cost-reference">
      <h3>MgO literature process reference and cost worksheet</h3>
      <p>This is the paper’s Batch II fraction-II commercial-MgO purification route. Its periclase phase result is source-series evidence; it is not joined to the selected computed structure or a measured specimen. The route is retained as documentation and cannot be executed.</p>
      <p>The paper reports 165 g Mg(OH)₂ fraction II from 180 g commercial MgO, then a separate 5 g hydroxide calcination characterization charge. It does not report recovered or accepted MgO mass. Air-flow conditions conflict in the source, so no gas total or energy is derived. Product form, accepted grade and cost per accepted kg remain unknown.</p>
      <fieldset disabled={pending || busy}>
        <legend>User scenario assumptions · unreviewed</legend>
        <p>Optional values are assumptions per declared study batch, not supplier quotes. The worksheet records them without computing a total or making the scenario financially rankable.</p>
        <label htmlFor="mgo-cost-currency">Currency</label>
        <select id="mgo-cost-currency" value={costCurrency} onChange={event => { markMgoFormEdited(); setCostCurrency(event.currentTarget.value); }}>
          <option value="">Unknown / not entered</option>{['CAD', 'USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CNY', 'CHF'].map(value => <option key={value}>{value}</option>)}
        </select>
        <label htmlFor="mgo-cost-date">Price date</label><input id="mgo-cost-date" type="date" value={costPriceDate} onChange={event => { markMgoFormEdited(); setCostPriceDate(event.currentTarget.value); }} />
        <label htmlFor="mgo-cost-location">Location</label><input id="mgo-cost-location" value={costLocation} onChange={event => { markMgoFormEdited(); setCostLocation(event.currentTarget.value); }} placeholder="Unknown / not entered" />
        <div className="project-actions">{mgoCostCategories.map(category => <label key={category} htmlFor={`mgo-cost-${category}`}>{costLabels[category]} · assumed cost per batch
          <input id={`mgo-cost-${category}`} inputMode="decimal" value={costAssumptions[category]} onChange={event => { markMgoFormEdited(); const value = event.currentTarget.value; setCostAssumptions(previous => ({ ...previous, [category]: value })); }} placeholder="Unknown / not entered" />
        </label>)}</div>
        <label htmlFor="mgo-cost-rationale">Assumption basis / note</label><textarea id="mgo-cost-rationale" rows={2} value={costRationale} onChange={event => { markMgoFormEdited(); setCostRationale(event.currentTarget.value); }} placeholder="Optional user rationale; each amount remains unreviewed" />
        <button type="button" onClick={() => void saveMgoRoute()}>Save route and cost assumptions</button>
      </fieldset>
      {project.mgoProcessCostIssues.map((issue, index) => <p className="project-warning" role="alert" key={index}>Stored route/cost evidence needs review. <code>{String(issue.reason ?? 'Validation issue')}</code></p>)}
      {project.mgoProcessRouteReferences.map((reference, index) => <details key={`${String(reference.bindingSHA256)}-${index}`} data-testid="saved-mgo-route-reference">
        <summary>MgO route reference · source-bound record</summary><pre>{pretty(reference)}</pre>
      </details>)}
      {project.mgoProcessCostWorksheets.map((worksheet, index) => {
        const summary = summarizeMgoCostWorksheet(worksheet);
        return <details key={`${String(worksheet.id)}-${index}`} data-testid="saved-mgo-cost-worksheet">
          <summary>Cost worksheet v{String(worksheet.version)} · user input / unreviewed</summary>
          <p>Stored worksheet result: not evaluated · accepted MgO output remains unknown · financially rankable: false.</p>
          <section aria-label="Derived assumption subtotal" data-testid="mgo-assumption-subtotal">
            <h4>Sum of entered assumptions · partial subtotal</h4>
            <p>{summary.subtotal !== null && summary.currency !== null
              ? `${summary.subtotal} ${summary.currency} per declared study batch`
              : summary.status === 'currency-unknown' ? 'No monetary subtotal shown: enter an explicit currency.' : 'No monetary subtotal shown: no category amounts were entered.'}</p>
            <p>This is a read-only sum of this worksheet’s user assumptions, not full manufacturing cost, accepted-output cost, or a comparison between batches.</p>
            <dl className="metadata">
              <div><dt>Category coverage</dt><dd>{summary.coveredCategories.length} of {mgoCostCategories.length} categories entered</dd></div>
              <div><dt>Entered categories</dt><dd>{summary.coveredCategories.length ? summary.coveredCategories.join(', ') : 'None'}</dd></div>
              <div><dt>Unknown categories</dt><dd>{summary.missingCategories.length ? summary.missingCategories.join(', ') : 'None'}</dd></div>
              <div><dt>Missing date/location context</dt><dd>{summary.missingContext.length ? summary.missingContext.join(', ') : 'None'}</dd></div>
              <div><dt>Missing process basis</dt><dd>{summary.missingProcessBasis.length ? summary.missingProcessBasis.join(', ') : 'None'}</dd></div>
            </dl>
          </section>
          <pre>{pretty(worksheet)}</pre>
        </details>;
      })}
    </section>
  </section>;
}
