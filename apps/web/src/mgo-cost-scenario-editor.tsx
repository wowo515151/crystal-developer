import { useId } from 'react';
import type { MgoCostCategory, MgoCostScenarioCaseInput, MgoCostScenarioVariant, MgoScenarioAnnualOutputDeclaration, MgoScenarioBasisDeclaration, MgoScenarioCostDeclaration } from '../../../packages/data/src/mgo-process-reference.ts';

const categories: readonly MgoCostCategory[] = ['input-materials', 'reagents-consumables', 'energy', 'equipment', 'labor', 'utilities-waste', 'quality-control'];
const categoryLabels: Record<MgoCostCategory, string> = {
  'input-materials': 'Input materials', 'reagents-consumables': 'Reagents and consumables', energy: 'Energy', equipment: 'Equipment',
  labor: 'Labor', 'utilities-waste': 'Utilities and waste', 'quality-control': 'Quality control',
};
const variants: readonly MgoCostScenarioVariant[] = ['low', 'base', 'high'];
const positiveDecimal = (value: string) => /^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(value) && value.replace('.', '').length <= 80 && !/^0(?:\.0+)?$/.test(value);
const nonnegativeDecimal = (value: string) => /^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(value) && value.replace('.', '').length <= 80;
type BasisKey = Exclude<keyof MgoCostScenarioCaseInput['basis'], 'annualOutput'>;
const basisFields: readonly { key: BasisKey; label: string; inputMode?: 'decimal' }[] = [
  { key: 'routeScope', label: 'Declared route / scope' }, { key: 'batchInputMaterial', label: 'Declared batch input material' },
  { key: 'batchInputQuantity', label: 'Declared batch input quantity', inputMode: 'decimal' }, { key: 'batchInputUnit', label: 'Batch input unit' },
  { key: 'productForm', label: 'Product form' }, { key: 'productGrade', label: 'Product grade' }, { key: 'qualityBasis', label: 'Quality / acceptance basis' },
  { key: 'scaleBasis', label: 'Scale basis' }, { key: 'utilizationBasis', label: 'Utilization basis' },
  { key: 'yieldBasis', label: 'Yield basis' }, { key: 'energyBasis', label: 'Energy basis' },
];
const setTextBasis = (value: MgoScenarioBasisDeclaration, text: string): MgoScenarioBasisDeclaration => value.status === 'user-assumption'
  ? { ...value, value: text } : { status: 'unknown', rationale: text };

function BasisControl({ id, label, value, inputMode, onChange }: { id: string; label: string; value: MgoScenarioBasisDeclaration; inputMode?: 'decimal'; onChange(value: MgoScenarioBasisDeclaration): void }) {
  const declared = value.status === 'user-assumption';
  const text = declared ? value.value : value.rationale;
  return <div className="project-field" data-testid="mgo-scenario-basis-field">
    <label htmlFor={`${id}-status`}>{label}</label>
    <select id={`${id}-status`} value={value.status} onChange={event => onChange(event.currentTarget.value === 'user-assumption'
      ? { status: 'user-assumption', value: '', rationale: '' } : { status: 'unknown', rationale: '' })}>
      <option value="unknown">Unknown</option><option value="user-assumption">User assumption</option>
    </select>
    <label htmlFor={id}>{declared ? 'Declared value' : 'Reason unknown (optional)'}</label>
    <input id={id} inputMode={inputMode ?? 'text'} value={text} aria-invalid={declared && (!value.value.trim() || !value.rationale.trim() || inputMode === 'decimal' && !positiveDecimal(value.value))}
      onChange={event => onChange(setTextBasis(value, event.currentTarget.value))} placeholder={declared ? 'Enter declared basis' : 'Optional reason unknown'} />
    {declared ? <>
      {!value.value.trim() && <small className="project-warning">Enter a declaration or choose Unknown.</small>}
      {inputMode === 'decimal' && value.value.trim() && !positiveDecimal(value.value) && <small className="project-warning">Enter a positive decimal quantity.</small>}
      <label htmlFor={`${id}-rationale`}>Basis rationale</label>
      <input id={`${id}-rationale`} value={value.rationale} aria-invalid={!value.rationale.trim()} onChange={event => onChange({ ...value, rationale: event.currentTarget.value })} placeholder="Why this is the stated assumption" />
      {!value.rationale.trim() && <small className="project-warning">A user-declared basis needs a rationale.</small>}
    </> : <small className="fineprint">Unknown remains explicit; comparisons requiring this basis abstain.</small>}
  </div>;
}

function AnnualOutputControl({ id, value, onChange }: { id: string; value: MgoScenarioAnnualOutputDeclaration; onChange(value: MgoScenarioAnnualOutputDeclaration): void }) {
  return <div className="project-field" data-testid="mgo-scenario-annual-output">
    <label htmlFor={`${id}-status`}>Annual output context</label>
    <select id={`${id}-status`} value={value.status} onChange={event => {
      const status = event.currentTarget.value;
      if (status === 'user-assumption') onChange({ status, quantity: '', unit: '', rationale: '' });
      else if (status === 'one-off' || status === 'not-applicable') onChange({ status, rationale: '' });
      else onChange({ status: 'unknown', rationale: '' });
    }}>
      <option value="unknown">Unknown</option><option value="one-off">Explicit one-off</option>
      <option value="not-applicable">Explicitly not applicable</option><option value="user-assumption">User-assumed annual quantity</option>
    </select>
    {value.status === 'user-assumption' ? <>
      <label htmlFor={`${id}-quantity`}>Annual output quantity</label><input id={`${id}-quantity`} inputMode="decimal" value={value.quantity} aria-invalid={!positiveDecimal(value.quantity)} onChange={event => onChange({ ...value, quantity: event.currentTarget.value })} placeholder="Positive amount" />
      {value.quantity.trim() && !positiveDecimal(value.quantity) && <small className="project-warning">Enter a positive decimal annual quantity.</small>}
      <label htmlFor={`${id}-unit`}>Annual output unit</label><input id={`${id}-unit`} value={value.unit} aria-invalid={!value.unit.trim()} onChange={event => onChange({ ...value, unit: event.currentTarget.value })} placeholder="User-declared unit" />
      <label htmlFor={`${id}-rationale`}>Annual basis rationale</label><input id={`${id}-rationale`} value={value.rationale} aria-invalid={!value.rationale.trim()} onChange={event => onChange({ ...value, rationale: event.currentTarget.value })} placeholder="Why this annual basis applies" />
    </> : <>
      {value.status !== 'unknown' && <><label htmlFor={`${id}-rationale`}>One-off / not-applicable rationale</label><input id={`${id}-rationale`} value={value.rationale} aria-invalid={!value.rationale.trim()} onChange={event => onChange({ ...value, rationale: event.currentTarget.value })} placeholder="Explain this explicit declaration" /></>}
      {value.status === 'unknown' && <><label htmlFor={`${id}-unknown-rationale`}>Why unknown (optional)</label><input id={`${id}-unknown-rationale`} value={value.rationale} onChange={event => onChange({ ...value, rationale: event.currentTarget.value })} /></>}
    </>}
    <small className="fineprint">No annual scale or one-off status is inferred.</small>
  </div>;
}

function AcceptedOutputControl({ id, value, onChange }: { id: string; value: MgoScenarioBasisDeclaration; onChange(value: MgoScenarioBasisDeclaration): void }) {
  return <div className="project-field" data-testid="mgo-scenario-assumed-output">
    <label htmlFor={`${id}-status`}>Accepted output kg for conditional normalization</label>
    <select id={`${id}-status`} value={value.status} onChange={event => onChange(event.currentTarget.value === 'user-assumption'
      ? { status: 'user-assumption', value: '', rationale: '' } : { status: 'unknown', rationale: '' })}>
      <option value="unknown">Unknown</option><option value="user-assumption">Positive user-assumed kg</option>
    </select>
    {value.status === 'user-assumption' ? <>
      <label htmlFor={`${id}-quantity`}>Positive user-assumed accepted kg</label>
      <input id={`${id}-quantity`} inputMode="decimal" value={value.value} aria-invalid={!positiveDecimal(value.value)} onChange={event => onChange({ ...value, value: event.currentTarget.value })} placeholder="Positive kg amount" />
      {value.value.trim() && !positiveDecimal(value.value) && <small className="project-warning">Enter a positive decimal kg assumption.</small>}
      <label htmlFor={`${id}-rationale`}>Output assumption rationale</label>
      <input id={`${id}-rationale`} value={value.rationale} aria-invalid={!value.rationale.trim()} onChange={event => onChange({ ...value, rationale: event.currentTarget.value })} placeholder="Why this assumed output is used" />
    </> : <small className="fineprint">Unknown accepted output remains unavailable; it is never inferred from the paper route.</small>}
  </div>;
}

function CostControl({ id, label, value, onChange }: { id: string; label: string; value: MgoScenarioCostDeclaration; onChange(value: MgoScenarioCostDeclaration): void }) {
  return <div className="project-field" data-testid="mgo-scenario-cost-field">
    <label htmlFor={`${id}-status`}>{label}</label>
    <select id={`${id}-status`} value={value.status} onChange={event => onChange(event.currentTarget.value === 'user-assumption'
      ? { status: 'user-assumption', value: '', rationale: '' } : { status: 'unknown', rationale: '' })}>
      <option value="unknown">Unknown</option><option value="user-assumption">User assumption</option>
    </select>
    {value.status === 'user-assumption' ? <>
      <label htmlFor={id}>Amount</label>
      <input id={id} inputMode="decimal" value={value.value} aria-invalid={!nonnegativeDecimal(value.value) || !value.rationale.trim()} onChange={event => onChange({ ...value, value: event.currentTarget.value })} placeholder="Nonnegative decimal" />
      {value.value.trim() && !nonnegativeDecimal(value.value) && <small className="project-warning">Use a bounded nonnegative decimal.</small>}
      <label htmlFor={`${id}-rationale`}>Amount rationale</label><input id={`${id}-rationale`} value={value.rationale} aria-invalid={!value.rationale.trim()} onChange={event => onChange({ ...value, rationale: event.currentTarget.value })} placeholder="Required for an entered amount" />
    </> : <>
      <small className="fineprint">Unknown is not zero and stays outside the subtotal.</small>
      <label htmlFor={`${id}-unknown-rationale`}>Why unknown (optional)</label><input id={`${id}-unknown-rationale`} value={value.rationale} onChange={event => onChange({ ...value, rationale: event.currentTarget.value })} />
    </>}
  </div>;
}

export function MgoCostScenarioEditor({ cases, onChange, disabled }: { cases: readonly [MgoCostScenarioCaseInput, MgoCostScenarioCaseInput]; onChange(cases: readonly [MgoCostScenarioCaseInput, MgoCostScenarioCaseInput]): void; disabled: boolean }) {
  const editorId = useId();
  const controlId = (id: string) => `${editorId}-${id}`;
  const updateCase = (index: 0 | 1, change: (value: MgoCostScenarioCaseInput) => MgoCostScenarioCaseInput) => {
    const next: [MgoCostScenarioCaseInput, MgoCostScenarioCaseInput] = [cases[0], cases[1]]; next[index] = change(cases[index]); onChange(next);
  };
  return <div aria-label="Structured two-case assumptions" data-testid="mgo-cost-scenario-editor">
    {cases.map((item, rawIndex) => {
      const index = rawIndex as 0 | 1;
      return <details key={item.id} open>
        <summary>{item.label || (index === 0 ? 'Case A' : 'Case B')} · {item.id}</summary>
        <label>Case label <input value={item.label} aria-invalid={!item.label.trim()} onChange={event => updateCase(index, current => ({ ...current, label: event.currentTarget.value }))} /></label>
        <label>Case assumption note <textarea rows={2} value={item.assumptionsNote} onChange={event => updateCase(index, current => ({ ...current, assumptionsNote: event.currentTarget.value }))} placeholder="Optional note; entered values remain user assumptions" /></label>
        <h5>Declared comparison basis</h5>
        <p>Each basis is either Unknown or a user assumption with a value and rationale. Unknown physical basis is retained and causes comparisons that need it to abstain.</p>
        {basisFields.map(field => <BasisControl key={field.key} id={controlId(`${item.id}-${field.key}`)} label={field.label} inputMode={field.inputMode} value={item.basis[field.key]}
          onChange={value => updateCase(index, current => ({ ...current, basis: { ...current.basis, [field.key]: value } }))} />)}
        <AnnualOutputControl id={controlId(`${item.id}-annual-output`)} value={item.basis.annualOutput} onChange={annualOutput => updateCase(index, current => ({ ...current, basis: { ...current.basis, annualOutput } }))} />
        <AcceptedOutputControl id={controlId(`${item.id}-accepted-output`)} value={item.assumedAcceptedOutputKg} onChange={assumedAcceptedOutputKg => updateCase(index, current => ({ ...current, assumedAcceptedOutputKg }))} />
        <h5>Category amounts by explicit assumption level</h5>
        <p>Low, base, and high are user-authored cases, not statistical intervals. Keep an unentered category Unknown; enter a rationale for every amount. For each category, every pair of entered amounts must follow low ≤ base ≤ high; the save validator rejects a different order.</p>
        {categories.map(category => <fieldset key={category} disabled={disabled}>
          <legend>{categoryLabels[category]}</legend>
          {variants.map(variant => <CostControl key={variant} id={controlId(`${item.id}-${category}-${variant}`)} label={`${variant} assumption`} value={item.costs[category][variant]}
            onChange={value => updateCase(index, current => ({ ...current, costs: { ...current.costs, [category]: { ...current.costs[category], [variant]: value } } }))} />)}
        </fieldset>)}
      </details>;
    })}
  </div>;
}
