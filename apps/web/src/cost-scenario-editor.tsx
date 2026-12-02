import React, { useEffect, useMemo, useState } from 'react';
import type { InputSnapshot, JsonRecord } from '../../../packages/contracts/generated/dtos.js';
import type { InPageAutomation } from '../../headless/src/automation.ts';
import type { WorkbenchSnapshot } from '../../headless/src/workbench-session.ts';
import './cost-scenario-editor.css';

type RecordValue = Record<string, unknown>;
type PathPart = string | number;
const categories = ['energy', 'equipment', 'labor', 'consumables', 'purification', 'growth', 'finishing', 'qualityControl',
  'wasteTreatment', 'overhead', 'utilities', 'packaging', 'shipping', 'maintenance'];
const currencies = ['CAD', 'USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CNY', 'CHF'];
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const record = (value: unknown): RecordValue | undefined => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : undefined;
const rows = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const text = (value: unknown): string => typeof value === 'string' ? value : '';
const lines = (value: unknown): string => rows(value).filter((item): item is string => typeof item === 'string').join('\n');
function setAtPath(root: RecordValue, path: readonly PathPart[], value: unknown): void {
  let current: RecordValue | unknown[] = root;
  for (const part of path.slice(0, -1)) {
    const next = Array.isArray(current) ? current[Number(part)] : current[String(part)];
    if (next === null || typeof next !== 'object') return;
    current = next as RecordValue | unknown[];
  }
  const last = path.at(-1);
  if (last !== undefined) {
    if (Array.isArray(current) && typeof last === 'number') current[last] = value;
    else if (!Array.isArray(current)) current[String(last)] = value;
  }
}
function readInputs(value: InputSnapshot): JsonRecord {
  return record(value.inputs) ? clone(value.inputs) : {};
}
function setMoneyStatus(value: unknown, status: string, currency: string): RecordValue {
  const old = record(value) ?? {};
  if (status === 'unknown') return { status, reasons: record(value)?.status === 'unknown' ? rows(old.reasons) : [] };
  const evidence = record(old.evidence) ?? { kind: 'user-assumption', reference: '', rationale: '' };
  return { status: 'known', value: text(old.value), currency: text(old.currency) || currency, evidence: clone(evidence),
    ...(typeof old.zeroRationale === 'string' ? { zeroRationale: old.zeroRationale } : {}),
    ...(record(old.range) ? { range: clone(old.range) } : {}) };
}
function updateEvidence(value: unknown, field: string, fieldValue: string): RecordValue {
  const source = record(value) ?? { kind: 'user-assumption', reference: '', rationale: '' };
  if (source.kind === 'source') return clone(source);
  return { ...source, [field]: fieldValue };
}
function apiCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const code = Object.getOwnPropertyDescriptor(error, 'code')?.value;
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(code) ? code : undefined;
}
function scenarioNames(inputs: unknown): string[] {
  const values = record(record(inputs)?.costScenarios);
  return values ? Object.keys(values) : [];
}

function EvidenceFields({ label, value, onChange }: { label: string; value: unknown; onChange: (value: RecordValue) => void }) {
  const evidence = record(value) ?? { kind: 'user-assumption', reference: '', rationale: '' };
  const source = evidence.kind === 'source';
  return <div className="cost-evidence">
    {source ? <>
      <p className="cost-source-evidence"><strong>Source-backed evidence</strong> · {text(evidence.reference) || 'reference missing'}
        {record(evidence.provenance)?.review ? ` · ${text(record(evidence.provenance)?.review)}` : ''}</p>
      <button type="button" onClick={() => onChange({ kind: 'user-assumption', reference: '', rationale: '' })}>Replace with my assumption</button>
      <p className="cost-help">The source record stays unchanged unless you explicitly replace this field with your own assumption.</p>
    </> : <>
      <p className="cost-evidence-label">Evidence type: user assumption</p>
      <label>{label} reference<input type="text" value={text(evidence.reference)} maxLength={2048} onChange={event => onChange(updateEvidence(evidence, 'reference', event.currentTarget.value))}/></label>
      <label>{label} rationale<textarea rows={2} value={text(evidence.rationale)} maxLength={2048} onChange={event => onChange(updateEvidence(evidence, 'rationale', event.currentTarget.value))}/></label>
      <p className="cost-help">User assumptions remain labeled as assumptions; a reference may identify your internal estimate or source note.</p>
    </>}
  </div>;
}

function MoneyFields({ label, value, currency, onChange }: { label: string; value: unknown; currency: string; onChange: (value: RecordValue) => void }) {
  const money = record(value);
  if (!money) return <div className="cost-money"><strong>{label}</strong><p>Not supplied.</p><button type="button" onClick={() => onChange({ status: 'unknown', reasons: [] })}>Add explicit unknown or quote</button></div>;
  const known = money.status === 'known';
  const sourceEvidence = record(money.evidence)?.kind === 'source';
  return <fieldset className="cost-money">
    <legend>{label}</legend>
    <label>{label} status<select value={known ? 'known' : 'unknown'} onChange={event => onChange(setMoneyStatus(money, event.currentTarget.value, currency))}>
      <option value="unknown">Unknown · provide a reason</option><option value="known">Known value · provide evidence</option>
    </select></label>
    {known ? <>
      {sourceEvidence && <p className="cost-source-lock" role="note">This quote is source-backed and read-only. Replace it with a user assumption to edit the quote.</p>}
      <div className="cost-grid-two">
        <label>{label} value · decimal text<input type="text" inputMode="decimal" autoComplete="off" spellCheck={false} value={text(money.value)} maxLength={128} disabled={sourceEvidence} onChange={event => onChange({ ...money, value: event.currentTarget.value })}/></label>
        <label>{label} currency<input type="text" autoComplete="off" spellCheck={false} value={text(money.currency) || currency} maxLength={3} disabled={sourceEvidence} onChange={event => onChange({ ...money, currency: event.currentTarget.value })}/></label>
      </div>
      <EvidenceFields label={label} value={money.evidence} onChange={evidence => onChange({ ...money, evidence })}/>
      <label>Zero-value rationale <span className="cost-help">Required by validation when the value is zero.</span>
        <textarea rows={2} value={text(money.zeroRationale)} maxLength={2048} disabled={sourceEvidence} onChange={event => onChange({ ...money, zeroRationale: event.currentTarget.value })}/></label>
      {record(money.range) && <div className="cost-grid-two">
        {(['low', 'high'] as const).map(bound => <label key={bound}>{label} range {bound} · decimal text<input type="text" inputMode="decimal" value={text(record(money.range)?.[bound])} maxLength={128} disabled={sourceEvidence} onChange={event => onChange({ ...money, range: { ...record(money.range), [bound]: event.currentTarget.value } })}/></label>)}
      </div>}
    </> : <label>{label} unknown reason(s) <span className="cost-help">Enter one reason per line. Unknown is not zero.</span>
      <textarea rows={2} value={lines(money.reasons)} maxLength={8192} onChange={event => onChange({ status: 'unknown', reasons: event.currentTarget.value.split(/\r?\n/).map(item => item.trim()).filter(Boolean) })}/></label>}
  </fieldset>;
}

function LocationFields({ value, onChange }: { value: unknown; onChange: (value: RecordValue) => void }) {
  const location = record(value) ?? { status: 'unknown', reasons: [] };
  return <fieldset className="cost-fieldset"><legend>Scenario location</legend>
    <label>Location status<select value={text(location.status)} onChange={event => onChange(event.currentTarget.value === 'known'
      ? { status: 'known', value: '' } : { status: 'unknown', reasons: [] })}>
      <option value="known">Known location</option><option value="unknown">Unknown · provide a reason</option>
    </select></label>
    {location.status === 'known' ? <label>Location label<input type="text" value={text(location.value)} maxLength={256} onChange={event => onChange({ status: 'known', value: event.currentTarget.value })}/></label>
      : <label>Unknown location reason(s)<textarea rows={2} value={lines(location.reasons)} maxLength={8192} onChange={event => onChange({ status: 'unknown', reasons: event.currentTarget.value.split(/\r?\n/).map(item => item.trim()).filter(Boolean) })}/></label>}
  </fieldset>;
}

function CategoryFields({ category, value, currency, update }: { category: string; value: unknown; currency: string; update: (value: RecordValue) => void }) {
  const item = record(value) ?? { category, status: 'unknown', reasons: [] };
  const status = text(item.status);
  const knownRates = status === 'rates' ? rows(item.rates) : [];
  const setStatus = (next: string) => {
    const original = record(value) ?? {};
    const evidence = status === next && record(original.evidence) ? clone(original.evidence) : { kind: 'user-assumption', reference: '', rationale: '' };
    if (next === 'unknown') update({ category, status: 'unknown', reasons: status === 'unknown' ? rows(original.reasons) : [] });
    else if (next === 'not-applicable') update({ category, status: next, evidence: clone(evidence) });
    else if (next === 'included') update({ category, status: next, rateIds: Array.isArray(original.rateIds) ? clone(original.rateIds) : [], evidence: clone(evidence) });
    else if (next === 'rates' && status === 'rates') update(clone(original));
  };
  return <fieldset className="cost-category" data-cost-category={category}>
    <legend>{category.replace(/[A-Z]/g, letter => ' ' + letter.toLowerCase())}</legend>
    <label>{category} status<select value={status} onChange={event => setStatus(event.currentTarget.value)}>
      <option value="unknown">Unknown · provide a reason</option><option value="not-applicable">Not applicable · provide evidence</option>
      <option value="included">Included in another rate · identify it</option>{status === 'rates' && <option value="rates">Priced rates</option>}
    </select></label>
    {status === 'unknown' && <label>{category} unknown reason(s)<textarea rows={2} value={lines(item.reasons)} maxLength={8192}
      onChange={event => update({ category, status, reasons: event.currentTarget.value.split(/\r?\n/).map(part => part.trim()).filter(Boolean) })}/></label>}
    {(status === 'not-applicable' || status === 'included') && <>
      {status === 'included' && <label>Included rate ID(s) · one per line<textarea rows={2} value={lines(item.rateIds)} maxLength={8192}
        onChange={event => update({ ...item, rateIds: event.currentTarget.value.split(/\r?\n/).map(part => part.trim()).filter(Boolean) })}/></label>}
      <EvidenceFields label={`${category} coverage`} value={item.evidence} onChange={evidence => update({ ...item, evidence })}/>
    </>}
    {status === 'rates' && <>
      {!knownRates.length && <p role="note" className="cost-help">This editor changes existing rates only. Add a new rate with the JSON command console; native validation still checks its driver and evidence.</p>}
      {knownRates.map((raw, index) => {
        const rate = record(raw) ?? {};
        return <div className="cost-rate" key={text(rate.id) || index}>
          <strong>Rate {text(rate.id) || index + 1}</strong><p>Operation {text(rate.operationId) || 'unresolved'} · scope {text(rate.scope) || 'required-operation'}</p>
          <p className="cost-help">Driver is preserved: {JSON.stringify(rate.driver ?? null)}. Existing operation and driver identities are not edited here.</p>
          <MoneyFields label={`${category} rate`} value={rate.quote} currency={currency} onChange={quote => {
            const next = clone(item); const nextRates = rows(next.rates).map(clone); const nextRate = { ...(record(nextRates[index]) ?? {}), quote }; nextRates[index] = nextRate;
            update({ ...next, rates: nextRates });
          }}/>
        </div>;
      })}
    </>}
  </fieldset>;
}

export default function CostScenarioEditor({ api, snapshot }: { api?: InPageAutomation; snapshot: WorkbenchSnapshot }) {
  const [base, setBase] = useState<InputSnapshot>();
  const [draft, setDraft] = useState<JsonRecord>();
  const [selected, setSelected] = useState('');
  const [pending, setPending] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [message, setMessage] = useState('');
  const [problem, setProblem] = useState(false);
  const names = useMemo(() => scenarioNames(draft), [draft]);
  const dirty = Boolean(base && draft && JSON.stringify(draft) !== JSON.stringify(base.inputs));
  const current = record(record(draft)?.costScenarios);
  const scenario = record(current?.[selected]);
  const reload = async (discardDraft: boolean) => {
    if (!api || pending) return;
    setPending(true); setProblem(false); setMessage(discardDraft ? 'Loading current inputs and discarding the draft…' : 'Loading current inputs…');
    try {
      const latest = await api.getInputs();
      const values = readInputs(latest);
      const options = scenarioNames(values);
      setBase(latest); setDraft(values); setSelected(old => options.includes(old) ? old : options[0] ?? '');
      setConflict(false); setMessage(`Loaded input revision ${latest.revision}. Saving changes will require an explicit Run study.`);
    } catch {
      setProblem(true); setMessage('Current inputs could not be read. Any existing draft was kept.');
    } finally { setPending(false); }
  };
  useEffect(() => {
    if (api && !base) void reload(false);
    // The initial snapshot/API are stable for this session; external input changes are handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, base]);
  useEffect(() => {
    if (!base || snapshot.inputRevision === undefined || snapshot.inputRevision <= base.revision) return;
    if (dirty) {
      setConflict(true); setMessage('Inputs changed in another edit. Your draft is preserved and cannot be saved over the newer revision.');
    } else if (api) void reload(false);
    // A newer revision is observed only from the host snapshot; equal/older state can be the save response arriving first.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot.inputRevision, snapshot.inputHash, dirty, base, api]);
  const updatePath = (path: readonly PathPart[], value: unknown) => {
    setDraft(previous => {
      if (!previous) return previous;
      const next = clone(previous) as RecordValue;
      const all = record(next.costScenarios), selectedValue = record(all?.[selected]);
      if (!all || !selectedValue) return previous;
      setAtPath(selectedValue, path, value); all[selected] = selectedValue;
      return next as JsonRecord;
    });
    setMessage('Unsaved draft. Native validation runs when you save.'); setProblem(false);
  };
  const updateStock = (index: number, field: string, value: unknown) => updatePath(['stockPrices', index, field], value);
  const save = async () => {
    if (!api || !base || !draft || !dirty || pending || snapshot.busy) return;
    if (snapshot.inputRevision !== undefined && (snapshot.inputRevision !== base.revision || snapshot.inputHash !== base.hash)) {
      setConflict(true); setProblem(true); setMessage('Inputs changed in another edit. Your draft is preserved; reload current inputs before continuing.'); return;
    }
    setPending(true); setProblem(false); setMessage('Validating and saving this scenario…');
    try {
      const saved = await api.setInputs({ expectedRevision: base.revision, inputs: clone(draft) });
      const values = readInputs(saved);
      setBase(saved); setDraft(values); setSelected(old => scenarioNames(values).includes(old) ? old : scenarioNames(values)[0] ?? '');
      setConflict(false); setMessage(`Saved input revision ${saved.revision}. Select Run study when you are ready to evaluate it.`);
    } catch (error) {
      const code = apiCode(error);
      if (code === 'REVISION_CONFLICT') {
        setConflict(true); setProblem(true); setMessage('A newer input revision exists. Your draft is preserved and was not saved over it.');
      } else {
        setProblem(true); setMessage(code === 'VALIDATION_FAILED'
          ? 'Native validation rejected this draft. Correct the marked scenario values; your draft is preserved.'
          : 'The scenario was not saved. Your draft is preserved; check the current input revision before retrying.');
      }
    } finally { setPending(false); }
  };
  const busy = pending || snapshot.busy || conflict;
  if (!api) return <section className="cost-editor-panel" aria-labelledby="cost-editor-heading"><div className="cost-editor-heading"><div><span className="eyebrow">R1 inputs</span><h2 id="cost-editor-heading">Cost scenarios</h2></div><span className="badge">Read only</span></div><p role="status">The same-session input service is not ready. No scenario can be edited yet.</p></section>;
  return <section className="cost-editor-panel" aria-labelledby="cost-editor-heading" data-testid="cost-scenario-editor">
    <div className="cost-editor-heading"><div><span className="eyebrow">R1 inputs · user supplied</span><h2 id="cost-editor-heading">Cost scenarios</h2></div>
      {base && <span className="badge" data-testid="cost-input-revision">Input revision {base.revision}</span>}</div>
    <p className="cost-editor-intro">Edit the assumptions used by a later run. Prices remain decimal text and every known value needs source or user-assumption evidence. Unknown values stay unknown; zero needs an explicit rationale. This editor never fetches prices or starts a run.</p>
    {!base || !draft ? <div className="cost-editor-load"><p role={problem ? 'alert' : 'status'}>{message || 'Loading the current input snapshot…'}</p>
      <button type="button" onClick={() => void reload(false)} disabled={pending || snapshot.busy}>Load current inputs</button></div> : <>
      <p className={problem || conflict ? 'cost-editor-error' : 'cost-editor-status'} role={problem || conflict ? 'alert' : 'status'} data-testid="cost-editor-message">
        {message || (dirty ? 'Unsaved scenario draft.' : `Input revision ${base.revision} is loaded.`)}</p>
      {conflict && <div className="cost-editor-conflict" role="alert"><strong>Input revision conflict</strong><p>Your draft is preserved. Saving is paused so it cannot overwrite newer inputs.</p>
        <button type="button" onClick={() => void reload(true)} disabled={pending || snapshot.busy}>Discard draft and load current inputs</button></div>}
      <details className="cost-editor-disclosure" data-testid="cost-editor-disclosure">
        <summary>Edit cost scenario · input revision {base.revision}</summary>
      {names.length === 0 ? <p className="cost-editor-error" role="alert">The current input snapshot has no named cost scenarios.</p> : <>
        <label className="cost-scenario-picker">Named scenario<select aria-label="Named cost scenario" value={selected} onChange={event => setSelected(event.currentTarget.value)} disabled={busy}>
          {names.map(name => <option key={name} value={name}>{name}</option>)}
        </select></label>
        {scenario && <fieldset className="cost-editor-fields" disabled={busy}>
          <legend>Scenario details · {selected}</legend>
          <div className="cost-grid-two">
            <label>Scenario identity <input value={text(scenario.id)} readOnly/></label>
            <label>Scenario version <input type="text" value={text(scenario.version)} maxLength={128} onChange={event => updatePath(['version'], event.currentTarget.value)}/></label>
            <label>Scenario label<select value={text(scenario.label)} onChange={event => updatePath(['label'], event.currentTarget.value)}>
              {['low', 'base', 'high', 'sensitivity'].map(label => <option key={label} value={label}>{label}</option>)}
            </select></label>
            <label>Scenario currency<select value={text(scenario.currency)} onChange={event => updatePath(['currency'], event.currentTarget.value)}>
              {currencies.map(currency => <option key={currency} value={currency}>{currency}</option>)}
            </select></label>
            <label>Price date · explicit<input type="date" value={text(scenario.priceDate)} onChange={event => updatePath(['priceDate'], event.currentTarget.value)}/></label>
            <label>Inventory valuation<select value={text(scenario.inventoryValuation) || 'replacement'} onChange={event => updatePath(['inventoryValuation'], event.currentTarget.value)}>
              <option value="replacement">Replacement value</option><option value="historical">Historical value</option><option value="assumed-zero">Assumed zero · rationale required</option>
            </select></label>
          </div>
          {scenario.inventoryValuation === 'assumed-zero' && <label>Zero inventory valuation rationale<textarea rows={2} value={text(scenario.zeroValuationRationale)} maxLength={2048} onChange={event => updatePath(['zeroValuationRationale'], event.currentTarget.value)}/></label>}
          <LocationFields value={scenario.location} onChange={location => updatePath(['location'], location)}/>
          <div className="cost-readonly"><strong>Accepted target IDs · retained from the scenario</strong><p>{lines(scenario.acceptedTargetIds) || 'No target IDs'}</p></div>
          <h3>Material valuation and price assumptions</h3>
          {rows(scenario.stockPrices).map((raw, index) => {
            const stock = record(raw) ?? {};
            return <article className="cost-stock" key={text(stock.stockId) || index}>
              <h4>{text(stock.stockId) || `Material ${index + 1}`}</h4>
              <p className="cost-readonly">{text(stock.speciesId)} · {text(stock.grade)} · {text(stock.unit)} · basis {text(stock.quantityBasis)}</p>
              <div className="cost-grid-two">
                <label>Package size · decimal text<input type="text" inputMode="decimal" value={text(stock.packageSize)} onChange={event => updateStock(index, 'packageSize', event.currentTarget.value)}/></label>
                <label>Minimum order · decimal text<input type="text" inputMode="decimal" value={text(stock.minimumOrder)} onChange={event => updateStock(index, 'minimumOrder', event.currentTarget.value)}/></label>
                <label>Unused stock policy<select value={text(stock.unusedPolicy)} onChange={event => updateStock(index, 'unusedPolicy', event.currentTarget.value)}><option value="carry-recoverable">Carry recoverable stock</option><option value="charge-study">Charge this study</option></select></label>
                <label>Unused stock rationale<input type="text" value={text(stock.unusedRationale)} maxLength={2048} onChange={event => updateStock(index, 'unusedRationale', event.currentTarget.value)}/></label>
              </div>
              {(['replacement', 'purchase', 'historical'] as const).map(kind => {
                const price = stock[kind];
                if (price === undefined && kind === 'historical') return <div className="cost-optional-price" key={kind}><span>Historical price: not supplied.</span>
                  <button type="button" onClick={() => updateStock(index, kind, { status: 'unknown', reasons: [] })}>Add historical status or value</button></div>;
                if (price === undefined) return null;
                return <MoneyFields key={kind} label={`${kind} material price`} value={price} currency={text(scenario.currency)} onChange={quote => updateStock(index, kind, quote)}/>;
              })}
              {stock.valuation !== undefined && <label>Stock valuation override<select value={text(stock.valuation)} onChange={event => updateStock(index, 'valuation', event.currentTarget.value)}>
                <option value="replacement">Replacement</option><option value="historical">Historical</option><option value="assumed-zero">Assumed zero · rationale required</option>
              </select></label>}
              {stock.valuation === 'assumed-zero' && <label>Stock zero valuation rationale<textarea rows={2} value={text(stock.zeroValuationRationale)} onChange={event => updateStock(index, 'zeroValuationRationale', event.currentTarget.value)}/></label>}
            </article>;
          })}
          <h3>Process category coverage</h3>
          <p className="cost-help">Each category remains priced, explicitly not applicable, included in a named equipment rate, or unknown. Changing a status replaces that category's current status; review the result before saving.</p>
          {categories.map(category => {
            const index = rows(scenario.categories).findIndex(value => record(value)?.category === category);
            if (index < 0) return <p className="cost-editor-error" key={category}>{category}: no category record in this scenario.</p>;
            return <CategoryFields key={category} category={category} value={rows(scenario.categories)[index]} currency={text(scenario.currency)} update={next => updatePath(['categories', index], next)}/>;
          })}
          <details className="cost-advanced"><summary>Other retained scenario inputs</summary><p>Currency conversions, credits, production scale, batch definitions and operating models remain unchanged by this form.</p>
            <pre>{JSON.stringify({ fx: scenario.fx, credits: scenario.credits, production: scenario.production, batches: scenario.batches, operatingModels: scenario.operatingModels }, null, 2)}</pre>
          </details>
        </fieldset>}
      </>}
      <div className="cost-editor-actions">
        <button type="button" onClick={() => void reload(true)} disabled={pending || snapshot.busy || !dirty}>Discard draft and reload</button>
        <button type="button" className="primary" onClick={() => void save()} disabled={!dirty || busy || !scenario}>Save input revision</button>
      </div>
      <p className="cost-help">Saving validates and replaces the input snapshot. It never runs the study. Select Run study separately to evaluate this saved revision. A previous result remains visible and is marked stale when inputs change.</p>
      </details>
    </>}
  </section>;
}
