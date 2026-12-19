import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { JsonRecord, Structure } from '../../../packages/contracts/generated/dtos.js';
import type { SharedMaterialStudySelection } from '../../../packages/data/src/shared-material-study.ts';
import { validatePropertyConditions } from '../../../packages/core/src/properties.ts';
import { mgoCalcinationObservation } from '../../../packages/data/src/mgo-calcination-observation.mjs';
import { teBi2Te3SourceSnapshot } from '../../../packages/data/src/te-bi2te3-reference.mjs';
import { createBlankMgoCostScenarioCases, initializeMgoCostWorksheetForm, mgoCostCategories, mgoDolomiteRouteReferenceId, mgoEiaIndustrialPriceReferenceId, mgoEiaMassachusettsPriceReferenceId, mgoSupplierCataloguePriceReferenceId, mgoRouteReferenceId, summarizeMgoCostWorksheet, type MgoCostCategory, type MgoCostScenarioCaseInput, type MgoCostWorksheetFormValues, type MgoCostWorksheetInput, type MgoEnergyBenchmarkUse, type MgoMaterialPackBenchmarkUse, type MgoScenarioBasisDeclaration, type MgoRouteCostScenarioComparisonInput } from '../../../packages/data/src/mgo-process-reference.ts';
import { mgoProcessFlowLimitBytes, validateMgoProcessFlowDraft, type MgoProcessFlowDraft, type MgoProcessFlowSummary } from '../../../packages/data/src/mgo-process-flow-reference.ts';
import type { WorkbenchSession, WorkbenchSnapshot } from '../../headless/src/workbench-session.ts';
import { MgoCostScenarioEditor } from './mgo-cost-scenario-editor.tsx';
import { ZhouSnSeReferenceCard } from './zhou-snse-reference-card.tsx';
import { NguyenSnSeReferenceCard } from './nguyen-snse-reference-card.tsx';
import { currentFlowSelection, type FlowSelection } from './shared-material-study-selection.ts';
import { buildTeBi2Te3SourceReferenceCapture, calculateTeBi2Te3OutOfPlaneReference, TeBi2Te3CardActionGuard,
  type TeBi2Te3CaptureReadback, type TeBi2Te3SourceReferenceResult } from '../../../packages/thermoelectric/src/source-reference.ts';

type Choice = JsonRecord & { phaseId: string; structureId?: string; specimenId?: string; formulaLabel: string; phaseLabel: string };
const choiceKey = (choice: Choice) => JSON.stringify([choice.phaseId, choice.structureId ?? null, choice.specimenId ?? null]);
const pretty = (value: unknown) => JSON.stringify(value, null, 2);
const row = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const costLabels: Record<MgoCostCategory, string> = {
  'input-materials': 'Input materials', 'reagents-consumables': 'Reagents and consumables', energy: 'Energy', equipment: 'Equipment',
  labor: 'Labor', 'utilities-waste': 'Utilities and waste', 'quality-control': 'Quality control',
};
const blankMgoCostForm = () => initializeMgoCostWorksheetForm(undefined);
const blankScenarioCases = () => createBlankMgoCostScenarioCases();
const savedMgoForm = (project: NonNullable<WorkbenchSnapshot['project']>, latest: JsonRecord): MgoCostWorksheetFormValues => {
  const readback = project.mgoProcessCostWorksheetForms.find(item => item.worksheetId === latest.id);
  if (readback && readback.form && typeof readback.form === 'object' && !Array.isArray(readback.form)) return readback.form as unknown as MgoCostWorksheetFormValues;
  return Object.hasOwn(latest, 'scenarioCases') ? blankMgoCostForm() : initializeMgoCostWorksheetForm(latest);
};
const processFlowSummary = (value: JsonRecord): MgoProcessFlowSummary | undefined => {
  try { return validateMgoProcessFlowDraft({ scenario: value.scenario, context: value.context }).summary; }
  catch { return undefined; }
};
function ProcessFlowDeclarationReview({ declarations, label }: { declarations: MgoProcessFlowSummary['declarations']; label: string }) {
  return <section className="metadata" aria-label={label} data-testid="mgo-process-flow-declaration-review">
    <h5>{label}</h5>
    <dl>{declarations.map((item, index) => <div key={`${item.path}-${index}`}><dt><code>{item.path}</code></dt><dd>{item.value}</dd></div>)}</dl>
  </section>;
}

function Bi2Te3OutOfPlaneReferenceCard({ session, project, busy }: {
  session: WorkbenchSession; project: NonNullable<WorkbenchSnapshot['project']>; busy: boolean;
}) {
  const [state, setState] = useState<'idle' | 'calculating' | 'complete' | 'error'>('idle');
  const [result, setResult] = useState<TeBi2Te3SourceReferenceResult>();
  const [requestError, setRequestError] = useState('');
  const [savedCapture, setSavedCapture] = useState<TeBi2Te3CaptureReadback>();
  const [captureAction, setCaptureAction] = useState<'idle' | 'inspecting' | 'saving'>('idle');
  const [captureMessage, setCaptureMessage] = useState('');
  const [receiptComparison, setReceiptComparison] = useState<'matches' | 'differs' | 'unavailable'>('unavailable');
  const guard = useRef(new TeBi2Te3CardActionGuard());
  const savedCaptureRef = useRef<TeBi2Te3CaptureReadback | undefined>(undefined);
  const showSaved = (value: TeBi2Te3CaptureReadback | undefined) => {
    savedCaptureRef.current = value; setSavedCapture(value);
  };
  useLayoutEffect(() => {
    if (guard.current.update(project.id, project.revision)) {
      showSaved(undefined); setResult(undefined); setState('idle'); setRequestError('');
      setCaptureAction('idle'); setReceiptComparison('unavailable'); setCaptureMessage('');
    }
  }, [project.id, project.revision]);
  useLayoutEffect(() => () => guard.current.invalidate(), []);
  const calculate = async () => {
    const request = guard.current.begin('calculate');
    if (request === undefined) return;
    setResult(undefined); setRequestError(''); setReceiptComparison('unavailable'); setState('calculating');
    try {
      const calculated = await calculateTeBi2Te3OutOfPlaneReference();
      const capture = await buildTeBi2Te3SourceReferenceCapture(calculated);
      if (guard.current.current(request)) {
        setResult(calculated);
        const inspected = savedCaptureRef.current;
        setReceiptComparison(inspected?.status === 'current-inputs-result-unverified'
          ? inspected.resultSHA256 === capture.resultSHA256 ? 'matches' : 'differs'
          : 'unavailable');
        setState('complete');
      }
    } catch {
      if (guard.current.current(request)) { setResult(undefined); setRequestError('The pinned source reference could not be verified or calculated. No result is displayed.'); setState('error'); }
    } finally { guard.current.finish(request); }
  };
  const inspectSaved = async () => {
    const request = guard.current.begin('inspect');
    if (request === undefined) return;
    setCaptureAction('inspecting'); setCaptureMessage('');
    try {
      const readback = await session.inspectTeBi2Te3SourceReferenceCapture(project.id, project.revision);
      if (guard.current.current(request)) { showSaved(readback); setReceiptComparison('unavailable'); setCaptureMessage(readback.reason ?? (readback.status === 'absent' ? 'No saved source-reference capture is present.' : 'Saved capture status updated.')); }
    } catch (error) {
      if (guard.current.current(request)) setCaptureMessage(error instanceof Error ? error.message : 'The saved source-reference capture could not be inspected.');
    } finally { if (guard.current.current(request)) setCaptureAction('idle'); guard.current.finish(request); }
  };
  const saveCapture = async () => {
    if (!result) return;
    const request = guard.current.begin('save');
    if (request === undefined) return;
    setCaptureAction('saving'); setCaptureMessage('');
    try {
      const saved = await session.saveTeBi2Te3SourceReferenceCapture(result, project.id, project.revision);
      if (guard.current.acceptSave(request, saved.revision)) {
        showSaved(saved.readback); setReceiptComparison('unavailable');
        setCaptureMessage(saved.created
          ? saved.accepted === 'durable' ? 'Source reference saved to this project.' : 'Source reference added to this project’s in-memory copy; export the project before closing.'
          : 'An identical source-reference capture is already saved. No duplicate was added.');
      }
    } catch (error) {
      if (guard.current.atOriginalRevision(request)) setCaptureMessage(error instanceof Error ? error.message : 'The source reference could not be saved.');
      else if (guard.current.current(request)) {
        showSaved(undefined); setResult(undefined); setState('idle'); setReceiptComparison('unavailable');
        setCaptureMessage('The project changed during saving. Inspect the saved project before retrying.');
      }
    } finally { if (guard.current.current(request)) setCaptureAction('idle'); guard.current.finish(request); }
  };
  const calculation = result?.calculation;
  const pf = calculation?.powerFactor;
  const zt = calculation?.zt;
  return <section className="project-strip" aria-label="Bi2Te3 out-of-plane thermoelectric source reference" data-testid="te-bi2te3-source-reference" aria-busy={state === 'calculating'}>
    <div className="project-status"><strong>Bi₂Te₃ film source reference · out-of-plane · 300 K</strong><span className="fineprint">A source-local measured profile with conditional nominal arithmetic. This is one temperature point, not an operating range or device model.</span></div>
    <dl className="metadata">
      <div><dt>Source-reported Seebeck</dt><dd>{teBi2Te3SourceSnapshot.point.seebeck.literal}</dd></div>
      <div><dt>Source-reported conductivity</dt><dd>{teBi2Te3SourceSnapshot.point.conductivity.literal}</dd></div>
      <div><dt>Photoacoustic thermal conductivity</dt><dd>{teBi2Te3SourceSnapshot.point.thermal.literal}</dd></div>
      <div><dt>Source direction and film</dt><dd>{teBi2Te3SourceSnapshot.point.direction}; {teBi2Te3SourceSnapshot.point.material}</dd></div>
    </dl>
    <details>
      <summary>Methods and limits</summary>
      <p>The separate TDTR value is 2.4 ± 0.2 W/m·K; it is corroboration and is not averaged with the photoacoustic value. The latter is the source’s experimental effective thermal conductivity used for its reported out-of-plane ZT; the article does not split electronic and lattice terms.</p>
      <p>Conductivity uses a four-probe out-of-plane measurement corrected by a 3D finite-element model for contact resistance and current spreading. The Seebeck microprobe gives a directional estimate and the authors note possible mixed-direction transport. PA uses optical heating, acoustic detection and a multilayer model; interpreting it as zero-applied-current/open-circuit is conditional and is not the authors’ circuit label. The authors describe approximately 10% PA uncertainty related to assumed film properties, thickness and repeat measurements.</p>
      <p>The source reports ZT {teBi2Te3SourceSnapshot.point.reportedZT.literal}; that is the authors’ calculated result, not a measurement of ZT. Its {teBi2Te3SourceSnapshot.point.reportedPF.literal} power factor is room-temperature context, not an independent 300 K validation. Per-input uncertainties are retained; derived uncertainty is unknown and not propagated. Carrier concentration and doping model are unknown. Film-class association does not assert one physical specimen.</p>
    </details>
    <p><strong>{teBi2Te3SourceSnapshot.source.authors}</strong>, “{teBi2Te3SourceSnapshot.source.title},” <em>{teBi2Te3SourceSnapshot.source.journal}</em> {teBi2Te3SourceSnapshot.source.volume}, {teBi2Te3SourceSnapshot.source.articleNumber} ({teBi2Te3SourceSnapshot.source.year}), DOI <a href={`https://doi.org/${teBi2Te3SourceSnapshot.source.doi}`} target="_blank" rel="noreferrer">{teBi2Te3SourceSnapshot.source.doi}</a>. <a href={teBi2Te3SourceSnapshot.source.url} target="_blank" rel="noreferrer">Publisher article</a> · <a href="https://engineering.purdue.edu/NanoLab/publications/PDF/2016-srep19129.pdf" target="_blank" rel="noreferrer">Author-hosted article PDF</a> · <a href={teBi2Te3SourceSnapshot.source.licenseURL} target="_blank" rel="noreferrer">CC BY 4.0</a>.</p>
    <p>{teBi2Te3SourceSnapshot.source.copyrightNotice}. {teBi2Te3SourceSnapshot.source.attributionNotice} Original application code and article-derived facts have separate licenses.</p>
    <button type="button" onClick={() => void calculate()} disabled={busy || state === 'calculating' || captureAction !== 'idle'}>Recompute conditional nominal PF and ZT at 300 K</button>
    {state === 'calculating' && <p role="status" aria-live="polite">Calculating from the source reference…</p>}
    {state === 'error' && <p role="alert">{requestError}</p>}
    {state === 'complete' && calculation && <section aria-label="Conditional native calculation result" data-testid="te-bi2te3-calculation-result">
      {pf?.status === 'known' && zt?.status === 'known'
        ? <><p role="status" aria-live="polite">Conditional nominal result at the source’s 300 K reference temperature:</p><ul>
          <li>Conditional nominal power factor ≈ {pf.value.toPrecision(3)} W/(m·K²)</li>
          <li>Conditional nominal ZT ≈ {zt.value.toPrecision(3)}</li>
        </ul></>
        : <p role="status" aria-live="polite">Calculation unavailable: PF {pf?.status === 'unknown' ? pf.reason : 'unavailable'}; ZT {zt?.status === 'unknown' ? zt.reason : 'unavailable'}.</p>}
      <p>Input uncertainty remains reported and unpropagated; derived uncertainty is unknown. This is not a measured-derived property, material/scientific admission, physical specimen join, or thermoelectric device result. Saving below retains a source-reference record only.</p>
      {receiptComparison !== 'unavailable' && <p role="status">The recomputed result bytes {receiptComparison === 'matches' ? 'match' : 'differ from'} the inspected saved receipt. This byte comparison does not verify the mathematics or qualify the source point.</p>}
    </section>}
    <div className="project-actions" aria-label="Saved source-reference actions">
      <button type="button" onClick={() => void inspectSaved()} disabled={busy || state === 'calculating' || captureAction !== 'idle'}>Inspect saved reference</button>
      <button type="button" onClick={() => void saveCapture()} disabled={busy || state === 'calculating' || captureAction !== 'idle' || state !== 'complete' || !result}>Save this source reference</button>
    </div>
    {captureAction !== 'idle' && <p role="status" aria-live="polite">{captureAction === 'saving' ? 'Saving source reference…' : 'Inspecting saved source reference…'}</p>}
    {savedCapture && <section aria-label="Saved source-reference status" data-testid="te-bi2te3-capture-status">
      {savedCapture.status === 'absent' ? <p>No saved source-reference capture is present.</p>
        : savedCapture.status === 'current-inputs-result-unverified' ? <p>Saved capture from {savedCapture.capturedAtUTC}: source and input bytes match the current code-owned reference. Its result receipt checksum matches, but the stored arithmetic remains unverified until you recompute.</p>
          : <p>Saved capture status: {savedCapture.status}. {savedCapture.reason ?? 'The record is retained but is not used as an approved input.'}</p>}
    </section>}
    {captureMessage && <p role="status" aria-live="polite">{captureMessage}</p>}
  </section>;
}

export function SharedMaterialStudy({ session, project, busy, renderStructure }: {
  session: WorkbenchSession; project: NonNullable<WorkbenchSnapshot['project']>; busy: boolean; renderStructure: (structure: Structure) => ReactNode;
}) {
  const [choices, setChoices] = useState<readonly Choice[]>([]);
  const [selected, setSelected] = useState('');
  const [conditionText, setConditionText] = useState('{}');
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
  const [scenarioEnabled, setScenarioEnabled] = useState(false);
  const [scenarioCases, setScenarioCases] = useState<readonly [MgoCostScenarioCaseInput, MgoCostScenarioCaseInput]>(blankScenarioCases());
  const [selectedMgoRouteId, setSelectedMgoRouteId] = useState<string>(mgoRouteReferenceId);
  const [processFlowDraft, setProcessFlowDraft] = useState<MgoProcessFlowDraft>();
  const [processFlowDraftSummary, setProcessFlowDraftSummary] = useState<MgoProcessFlowSummary>();
  const [selectedProcessFlowInput, setSelectedProcessFlowInput] = useState<FlowSelection>();
  const [processFlowAssessment, setProcessFlowAssessment] = useState<{ inputId: string; projectId: string; revision: number; routeId: string; routeBindingSHA256: string; result: JsonRecord }>();
  const processFlowImportRequest = useRef(0);
  const processFlowAssessmentRequest = useRef(0);
  const processFlowOwnerProject = useRef(project.id);
  const [routeCostMode, setRouteCostMode] = useState<'worksheet' | 'comparison'>('worksheet');
  const [routeCostCurrency, setRouteCostCurrency] = useState('');
  const [routeCostDate, setRouteCostDate] = useState('');
  const [routeCostLocation, setRouteCostLocation] = useState('');
  const [routeCostRationale, setRouteCostRationale] = useState('');
  const [routeCostCases, setRouteCostCases] = useState<readonly [MgoCostScenarioCaseInput, MgoCostScenarioCaseInput]>(blankScenarioCases());
  const [energyBenchmarkUses, setEnergyBenchmarkUses] = useState<readonly [MgoEnergyBenchmarkUse | null, MgoEnergyBenchmarkUse | null]>([null, null]);
  const [materialPackUses, setMaterialPackUses] = useState<readonly [MgoMaterialPackBenchmarkUse | null, MgoMaterialPackBenchmarkUse | null]>([null, null]);
  const [routeCostRouteA, setRouteCostRouteA] = useState('');
  const [routeCostRouteB, setRouteCostRouteB] = useState('');
  const [capitalBasisA, setCapitalBasisA] = useState<MgoScenarioBasisDeclaration>({ status: 'unknown', rationale: '' });
  const [capitalBasisB, setCapitalBasisB] = useState<MgoScenarioBasisDeclaration>({ status: 'unknown', rationale: '' });
  const routeCostOwnerProject = useRef(project.id);
  const [energyReferenceId, setEnergyReferenceId] = useState<string>(mgoEiaIndustrialPriceReferenceId);
  const makeEnergyBenchmarkUse = (reference: JsonRecord): MgoEnergyBenchmarkUse => ({
    sourceReference: { id: String(reference.id), bindingSHA256: String(reference.bindingSHA256) },
    currencyMapping: { status: 'unknown', rationale: '' },
    periodApplicability: { status: 'unknown', rationale: '' }, locationApplicability: { status: 'unknown', rationale: '' },
    assumedEnergyKwh: { low: { status: 'unknown', rationale: '' }, base: { status: 'unknown', rationale: '' }, high: { status: 'unknown', rationale: '' } },
  });
  const makeMaterialPackUse = (reference: JsonRecord): MgoMaterialPackBenchmarkUse => ({
    sourceReference: { id: String(reference.id), bindingSHA256: String(reference.bindingSHA256) },
    productApplicability: { status: 'unknown', rationale: '' }, priceDateApplicability: { status: 'unknown', rationale: '' },
    locationApplicability: { status: 'unknown', rationale: '' },
    assumedPackCounts: { low: { status: 'unknown', rationale: '' }, base: { status: 'unknown', rationale: '' }, high: { status: 'unknown', rationale: '' } },
  });
  const updateMaterialPackUse = (index: 0 | 1, change: (use: MgoMaterialPackBenchmarkUse) => MgoMaterialPackBenchmarkUse) => {
    setMaterialPackUses(previous => {
      const next: [MgoMaterialPackBenchmarkUse | null, MgoMaterialPackBenchmarkUse | null] = [previous[0], previous[1]];
      if (next[index]) next[index] = change(next[index]!);
      return next;
    });
  };
  const updateEnergyBenchmarkUse = (index: 0 | 1, change: (use: MgoEnergyBenchmarkUse) => MgoEnergyBenchmarkUse) => {
    setEnergyBenchmarkUses(previous => {
      const next: [MgoEnergyBenchmarkUse | null, MgoEnergyBenchmarkUse | null] = [previous[0], previous[1]];
      if (next[index]) next[index] = change(next[index]!);
      return next;
    });
  };
  const structureRequest = useRef(0);
  const actionRequest = useRef(0), ownerProject = useRef(project.id);
  const currentProject = useRef(project), currentRoute = useRef(selectedMgoRouteId);
  currentProject.current = project; currentRoute.current = selectedMgoRouteId;
  const beginAction = () => {
    const active = session.snapshot.project;
    if (!active || active.id !== project.id || active.revision !== project.revision) {
      setError('The active project changed. Review its current revision before retrying.');
      return undefined;
    }
    const request = ++actionRequest.current;
    setPending(true); setError(''); setMessage('');
    setSelectedProcessFlowInput(undefined);
    return request;
  };
  const ownsAction = (request: number, projectId: string) => actionRequest.current === request && ownerProject.current === projectId && currentProject.current.id === projectId;
  const acceptResult = (request: number, projectId: string, result: { projectId: string; revision: number }) => {
    if (!ownsAction(request, projectId)) return false;
    if (result.projectId === projectId) return true;
    setError(`The save returned project ${result.projectId}, revision ${result.revision}. Inspect that project before retrying.`);
    return false;
  };
  const [structureReadback, setStructureReadback] = useState<{ projectId: string; revision: number; bindingSHA256: string; state: 'loading' | 'ready' | 'invalid'; structure?: Structure; reason?: string }>();
  const activeFormProjectId = useRef(project.id);
  const hydratedMgoProjects = useRef(new Set<string>());
  const editedMgoProjects = useRef(new Set<string>());
  const values = useMemo(() => choices.map(value => ({ value: choiceKey(value), choice: value })), [choices]);
  useLayoutEffect(() => {
    ownerProject.current = project.id;
    setPending(false); setError(''); setMessage('');
    setSelectedProcessFlowInput(undefined); setProcessFlowAssessment(undefined);
    return () => {
      actionRequest.current++; structureRequest.current++;
      processFlowImportRequest.current++; processFlowAssessmentRequest.current++;
    };
  }, [session, project.id]);
  useEffect(() => {
    let active = true;
    void session.listSharedMaterialStudyChoices().then(result => {
      if (active) { setChoices(result as readonly Choice[]); if (result.length) setSelected(choiceKey(result[0] as Choice)); }
    }).catch(failure => { if (active) setError(failure instanceof Error ? failure.message : String(failure)); });
    return () => { active = false; };
  }, [session, project.id]);
  useEffect(() => {
    const latest = project.mgoProcessCostWorksheets.at(-1);
    const latestForm = latest && project.mgoProcessCostWorksheetForms.find(item => item.worksheetId === latest.id);
    const waitingForValidatedScenarioForm = Boolean(latest && Object.hasOwn(latest, 'scenarioCases') && !latestForm);
    const form = blankMgoCostForm();
    if (activeFormProjectId.current !== project.id) {
      activeFormProjectId.current = project.id;
      if (waitingForValidatedScenarioForm) return;
      if (latest) {
        const saved = savedMgoForm(project, latest);
        setCostCurrency(saved.currency); setCostPriceDate(saved.priceDate); setCostLocation(saved.location);
        setCostRationale(saved.rationale); setCostAssumptions({ ...saved.batchCostAssumptions });
        setScenarioEnabled(Boolean(saved.scenarioCases)); setScenarioCases(saved.scenarioCases ?? blankScenarioCases());
        hydratedMgoProjects.current.add(project.id);
      } else {
        setCostCurrency(form.currency); setCostPriceDate(form.priceDate); setCostLocation(form.location);
        setCostRationale(form.rationale); setCostAssumptions({ ...form.batchCostAssumptions });
        setScenarioEnabled(false); setScenarioCases(blankScenarioCases());
        hydratedMgoProjects.current.delete(project.id);
      }
      return;
    }
    if (!latest || waitingForValidatedScenarioForm || hydratedMgoProjects.current.has(project.id)) return;
    if (!editedMgoProjects.current.has(project.id)) {
      const saved = savedMgoForm(project, latest);
      setCostCurrency(saved.currency); setCostPriceDate(saved.priceDate); setCostLocation(saved.location);
      setCostRationale(saved.rationale); setCostAssumptions({ ...saved.batchCostAssumptions });
      setScenarioEnabled(Boolean(saved.scenarioCases)); setScenarioCases(saved.scenarioCases ?? blankScenarioCases());
    }
    hydratedMgoProjects.current.add(project.id);
  }, [project.id, project.mgoProcessCostWorksheets, project.mgoProcessCostWorksheetForms]);
  const markMgoFormEdited = () => { editedMgoProjects.current.add(project.id); };
  useEffect(() => {
    if (routeCostOwnerProject.current !== project.id) {
      routeCostOwnerProject.current = project.id;
      setRouteCostMode('worksheet'); setRouteCostCurrency(''); setRouteCostDate(''); setRouteCostLocation(''); setRouteCostRationale('');
      setRouteCostCases(blankScenarioCases()); setRouteCostRouteA(''); setRouteCostRouteB('');
      setCapitalBasisA({ status: 'unknown', rationale: '' }); setCapitalBasisB({ status: 'unknown', rationale: '' });
      setEnergyBenchmarkUses([null, null]);
      setMaterialPackUses([null, null]);
    }
  }, [project.id]);
  useLayoutEffect(() => {
    structureRequest.current++;
    setStructureReadback(undefined);
  }, [project.id, project.revision]);
  useLayoutEffect(() => {
    processFlowAssessmentRequest.current++;
    setProcessFlowAssessment(undefined);
    if (processFlowOwnerProject.current !== project.id) {
      processFlowOwnerProject.current = project.id;
      processFlowImportRequest.current++;
      setProcessFlowDraft(undefined); setProcessFlowDraftSummary(undefined); setSelectedProcessFlowInput(undefined);
    }
  }, [project.id, project.revision, selectedMgoRouteId]);
  const inspectStructure = async (bindingSHA256: string) => {
    const request = ++structureRequest.current;
    setStructureReadback({ projectId: project.id, revision: project.revision, bindingSHA256, state: 'loading' });
    try {
      const structure = await session.readSharedMaterialStudyStructure(project.id, project.revision, bindingSHA256);
      if (request === structureRequest.current && currentProject.current.id === project.id && currentProject.current.revision === project.revision) setStructureReadback({ projectId: project.id, revision: project.revision, bindingSHA256, state: 'ready', structure });
    } catch (failure) {
      if (request === structureRequest.current && currentProject.current.id === project.id && currentProject.current.revision === project.revision) setStructureReadback({ projectId: project.id, revision: project.revision, bindingSHA256, state: 'invalid', reason: failure instanceof Error ? failure.message : String(failure) });
    }
  };
  const save = async () => {
    const value = values.find(option => option.value === selected)?.choice;
    if (!value) return;
    const request = beginAction();
    if (request === undefined) return;
    try {
      const requestedConditions: unknown = JSON.parse(conditionText);
      validatePropertyConditions(requestedConditions);
      const selection: SharedMaterialStudySelection = value.specimenId
        ? { phaseId: value.phaseId, specimenId: value.specimenId, requestedConditions }
        : { phaseId: value.phaseId, structureId: String(value.structureId), requestedConditions };
      const result = await session.saveSharedMaterialStudy(selection, project.id, project.revision);
      if (!acceptResult(request, project.id, result)) return;
      setMessage(`${result.created ? 'Source binding saved' : 'Existing source binding confirmed'} in project revision ${result.revision} (${result.durability}). Revision SHA-256: ${result.revisionHash}`);
    } catch (failure) { if (ownsAction(request, project.id)) setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { if (ownsAction(request, project.id)) setPending(false); }
  };
  const saveMgoRoute = async () => {
    const request = beginAction();
    if (request === undefined) return;
    try {
      if (selectedMgoRouteId === mgoDolomiteRouteReferenceId) {
        const result = await session.saveMgoDolomiteLiteratureRouteReference(project.id, project.revision);
        if (!acceptResult(request, project.id, result)) return;
        setMessage(`${result.created ? 'Dolomite-derived documentary MgO route saved' : 'Existing dolomite-derived MgO route confirmed'}${result.contextNotice ? ` ${result.contextNotice}` : ` in project revision ${result.revision} (${result.durability})`}. The 97.2% source recovery ratio has no absolute masses; no worksheet or accepted-output cost is attached.`);
        return;
      }
      if (selectedMgoRouteId !== mgoRouteReferenceId) throw new Error('Choose one of the listed documentary MgO routes.');
      const batchCostAssumptions = Object.fromEntries(mgoCostCategories.map(category => [category, costAssumptions[category].trim() || null])) as MgoCostWorksheetInput['batchCostAssumptions'];
      const result = await session.saveMgoLiteratureRouteReference({ currency: costCurrency || null, priceDate: costPriceDate || null,
        location: costLocation.trim() || null, batchCostAssumptions, ...(scenarioEnabled ? { scenarioCases } : {}) }, costRationale, project.id, project.revision);
      if (!acceptResult(request, project.id, result)) return;
      setMessage(`Literature route and user-assumption worksheet saved${result.contextNotice ? ` ${result.contextNotice}` : ` in project revision ${result.revision} (${result.durability})`}. Stored cost result remains not evaluated; any conditional summaries are derived only from entered assumptions.`);
    } catch (failure) { if (ownsAction(request, project.id)) setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { if (ownsAction(request, project.id)) setPending(false); }
  };
  const saveRouteCostComparison = async () => {
    const selected = [routeCostRouteA, routeCostRouteB] as const;
    const resolved = selected.map(id => project.mgoProcessRouteReferences.filter(route => route.id === id));
    const routeA = resolved[0]?.[0], routeB = resolved[1]?.[0];
    if (!routeCostCurrency || !routeCostDate || !routeCostLocation.trim() || !routeA || !routeB || resolved.some(matches => matches.length !== 1)) {
      setError('Choose two currently validated saved routes and enter an explicit shared currency, date, and location.'); return;
    }
    const boundCases: MgoRouteCostScenarioComparisonInput['cases'] = [
      { id: 'case-a', scenario: routeCostCases[0], routeReference: { id: String(routeA.id), bindingSHA256: String(routeA.bindingSHA256) }, equipmentCapitalAllocationBasis: capitalBasisA,
        ...(energyBenchmarkUses[0] ? { energyBenchmarkUse: energyBenchmarkUses[0] } : {}), ...(materialPackUses[0] ? { materialPackBenchmarkUse: materialPackUses[0] } : {}) },
      { id: 'case-b', scenario: routeCostCases[1], routeReference: { id: String(routeB.id), bindingSHA256: String(routeB.bindingSHA256) }, equipmentCapitalAllocationBasis: capitalBasisB,
        ...(energyBenchmarkUses[1] ? { energyBenchmarkUse: energyBenchmarkUses[1] } : {}), ...(materialPackUses[1] ? { materialPackBenchmarkUse: materialPackUses[1] } : {}) },
    ];
    const request = beginAction();
    if (request === undefined) return;
    try {
      const result = await session.saveMgoRouteCostScenarioComparison({ projectId: project.id, currency: routeCostCurrency, priceDate: routeCostDate, location: routeCostLocation.trim(),
        rationale: routeCostRationale, cases: boundCases }, project.id, project.revision);
      if (!acceptResult(request, project.id, result)) return;
      setMessage(`${result.created ? 'Source-bound conditional comparison saved' : 'Existing source-bound comparison confirmed'}${result.contextNotice ? ` ${result.contextNotice}` : ` in project revision ${result.revision} (${result.durability})`}. Actual manufacturing totals remain unavailable and financially rankable remains false.`);
    } catch (failure) { if (ownsAction(request, project.id)) setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { if (ownsAction(request, project.id)) setPending(false); }
  };
  // Copy only a verified current-project readback into the draft. Saving still
  // goes through the native comparison and exact source-binding checks.
  const copyRouteCostComparison = (comparison: JsonRecord) => {
    const active = session.snapshot.project;
    const matches = currentProject.current.mgoProcessRouteCostComparisons.filter(item =>
      item.id === comparison.id && item.bindingSHA256 === comparison.bindingSHA256 && item.projectId === project.id);
    if (pending || busy || !active || active.id !== project.id || active.revision !== project.revision
      || currentProject.current.id !== project.id || currentProject.current.revision !== project.revision || matches.length !== 1) {
      setError('The active project or saved comparison changed. Review the current record before copying.'); return;
    }
    // This list contains only native-verified records for the active project.
    const saved = JSON.parse(JSON.stringify(matches[0])) as MgoRouteCostScenarioComparisonInput;
    const current = currentProject.current;
    const bound = saved.cases.every(item =>
      current.mgoProcessRouteReferences.filter(ref => ref.id === item.routeReference.id
        && ref.bindingSHA256 === item.routeReference.bindingSHA256).length === 1
      && (!item.energyBenchmarkUse || current.mgoProcessEiaPriceReferences.filter(ref => ref.projectId === project.id
        && ref.id === item.energyBenchmarkUse!.sourceReference.id
        && ref.bindingSHA256 === item.energyBenchmarkUse!.sourceReference.bindingSHA256).length === 1)
      && (!item.materialPackBenchmarkUse || current.mgoProcessSupplierPriceReferences.filter(ref => ref.projectId === project.id
        && ref.id === item.materialPackBenchmarkUse!.sourceReference.id
        && ref.bindingSHA256 === item.materialPackBenchmarkUse!.sourceReference.bindingSHA256).length === 1));
    if (!bound) { setError('A saved route or price binding is unavailable in this project. The draft was not changed.'); return; }
    setRouteCostMode('comparison'); setRouteCostCurrency(saved.currency ?? ''); setRouteCostDate(saved.priceDate ?? '');
    setRouteCostLocation(saved.location ?? ''); setRouteCostRationale(saved.rationale);
    setRouteCostCases([saved.cases[0].scenario, saved.cases[1].scenario]);
    setRouteCostRouteA(saved.cases[0].routeReference.id); setRouteCostRouteB(saved.cases[1].routeReference.id);
    setCapitalBasisA(saved.cases[0].equipmentCapitalAllocationBasis); setCapitalBasisB(saved.cases[1].equipmentCapitalAllocationBasis);
    setEnergyBenchmarkUses([saved.cases[0].energyBenchmarkUse ?? null, saved.cases[1].energyBenchmarkUse ?? null]);
    setMaterialPackUses([saved.cases[0].materialPackBenchmarkUse ?? null, saved.cases[1].materialPackBenchmarkUse ?? null]);
    setError(''); setMessage('Saved comparison copied into the editor. Review the assumptions before saving a new comparison.');
  };
  const saveEiaIndustrialPriceReference = async () => {
    const request = beginAction();
    if (request === undefined) return;
    try {
      const result = await session.saveMgoEiaIndustrialPriceReference(project.id, project.revision, energyReferenceId);
      if (!acceptResult(request, project.id, result)) return;
      setMessage(`${result.created ? 'EIA source-price reference saved' : 'Existing EIA source-price reference confirmed'}${result.contextNotice ? ` ${result.contextNotice}` : ` in project revision ${result.revision} (${result.durability})`}. This is an annual average, not a utility quote or actual MgO energy cost.`);
    } catch (failure) { if (ownsAction(request, project.id)) setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { if (ownsAction(request, project.id)) setPending(false); }
  };
  const saveSupplierCataloguePriceReference = async () => {
    const request = beginAction();
    if (request === undefined) return;
    try {
      const result = await session.saveMgoSupplierCataloguePriceReference(project.id, project.revision);
      if (!acceptResult(request, project.id, result)) return;
      setMessage(`${result.created ? 'Fisher supplier catalogue observation saved' : 'Existing Fisher supplier catalogue observation confirmed'}${result.contextNotice ? ` ${result.contextNotice}` : ` in project revision ${result.revision} (${result.durability})`}. It is a mutable nonbinding listing, not a quote or actual route cost.`);
    } catch (failure) { if (ownsAction(request, project.id)) setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { if (ownsAction(request, project.id)) setPending(false); }
  };
  const saveMgoPhaseFormObservation = async (renderedProjectId: string, renderedProjectRevision: number, routeBindingSHA256: string) => {
    const request = beginAction();
    if (request === undefined) return;
    try {
      const result = await session.saveMgoPhaseFormObservation(renderedProjectId, renderedProjectRevision, routeBindingSHA256);
      if (!acceptResult(request, project.id, result)) return;
      setMessage(`${result.created ? 'Documentary phase/form observation saved' : 'Existing phase/form observation confirmed'} in project revision ${result.revision} (${result.durability}). Physical specimen and computed-structure joins remain not admitted.`);
    } catch (failure) { if (ownsAction(request, project.id)) setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { if (ownsAction(request, project.id)) setPending(false); }
  };
  const saveReferenceLink = async () => {
    if (!linkStudy || !linkWorksheet) return;
    const request = beginAction();
    if (request === undefined) return;
    try {
      const result = await session.saveStudyProcessReferenceLink(linkStudy, linkWorksheet, project.id, project.revision);
      if (!acceptResult(request, project.id, result)) return;
      setMessage(`${result.created ? 'Documentary reference link saved' : 'Existing documentary reference link confirmed'} in project revision ${result.revision} (${result.durability}). Physical join remains not admitted.`);
    } catch (failure) { if (ownsAction(request, project.id)) setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { if (ownsAction(request, project.id)) setPending(false); }
  };
  const importProcessFlowFile = async (file?: File) => {
    const request = ++processFlowImportRequest.current;
    setProcessFlowDraft(undefined); setProcessFlowDraftSummary(undefined); setProcessFlowAssessment(undefined); setError(''); setMessage('');
    if (!file) return;
    if (file.size < 1 || file.size > mgoProcessFlowLimitBytes) { setError('Process-flow JSON must be between 1 byte and 2 MiB.'); return; }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (request !== processFlowImportRequest.current || bytes.length > mgoProcessFlowLimitBytes) return;
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      const parsed: unknown = JSON.parse(text);
      const checked = validateMgoProcessFlowDraft(parsed);
      if (request === processFlowImportRequest.current) {
        setProcessFlowDraft(checked.draft); setProcessFlowDraftSummary(checked.summary);
        setMessage('User-authored scenario loaded for review. No source quantities or process fractions were filled from the literature route.');
      }
    } catch (failure) {
      if (request === processFlowImportRequest.current) setError(failure instanceof Error ? failure.message : String(failure));
    }
  };
  const saveProcessFlowDraft = async () => {
    if (!processFlowDraft) { setError('Import and review one bounded scenario file first.'); return; }
    const routes = project.mgoProcessRouteReferences.filter(route => route.id === selectedMgoRouteId);
    if (routes.length !== 1 || typeof routes[0].bindingSHA256 !== 'string') { setError('Save and select one currently validated documentary MgO route before saving model inputs.'); return; }
    const request = beginAction();
    if (request === undefined) return;
    setProcessFlowAssessment(undefined);
    try {
      const route = routes[0], digest = String(route.bindingSHA256);
      const saved = await session.saveMgoProcessFlowInputs(processFlowDraft, String(route.id), digest, project.id, project.revision);
      if (!acceptResult(request, project.id, saved)) return;
      const reference = row(saved.record.routeReference);
      if (typeof saved.record.id === 'string' && typeof saved.record.bindingSHA256 === 'string' && saved.record.projectId === project.id
        && reference.id === route.id && reference.bindingSHA256 === digest && typeof route.id === 'string' && currentRoute.current === route.id) {
        setSelectedProcessFlowInput({ projectId: project.id, revision: saved.revision, id: saved.record.id, bindingSHA256: saved.record.bindingSHA256,
          routeId: route.id, routeBindingSHA256: digest });
      }
      setMessage(`${saved.created ? 'User-authored process-flow inputs saved' : 'Existing process-flow inputs confirmed'}${saved.contextNotice ? ` ${saved.contextNotice}` : ` in project revision ${saved.revision} (${saved.durability})`}. The saved record contains inputs only; no assessment result or physical output is stored.`);
    } catch (failure) { if (ownsAction(request, project.id)) setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { if (ownsAction(request, project.id)) setPending(false); }
  };
  const assessSavedProcessFlow = async (input: JsonRecord) => {
    const reference = row(input.routeReference), routeId = typeof reference.id === 'string' ? reference.id : '', routeDigest = typeof reference.bindingSHA256 === 'string' ? reference.bindingSHA256 : '';
    if (!routeId || !routeDigest || typeof input.id !== 'string' || input.projectId !== project.id) { setError('This saved input is not bound to the current project and route.'); return; }
    const action = beginAction();
    if (action === undefined) return;
    const request = ++processFlowAssessmentRequest.current;
    setProcessFlowAssessment(undefined);
    try {
      const assessed = await session.assessMgoProcessFlowInputs(input.id, routeId, routeDigest, project.id, project.revision);
      if (ownsAction(action, project.id) && request === processFlowAssessmentRequest.current && currentProject.current.id === assessed.projectId
        && currentProject.current.revision === assessed.revision && currentRoute.current === routeId
        && assessed.record.id === input.id && typeof input.bindingSHA256 === 'string' && assessed.record.bindingSHA256 === input.bindingSHA256) {
        setSelectedProcessFlowInput({ projectId: assessed.projectId, revision: assessed.revision, id: input.id, bindingSHA256: input.bindingSHA256,
          routeId, routeBindingSHA256: routeDigest });
        setProcessFlowAssessment({ inputId: input.id, projectId: assessed.projectId, revision: assessed.revision, routeId,
          routeBindingSHA256: routeDigest, result: assessed.result });
        setMessage('Assessment recomputed from the saved user-authored inputs for this project revision. Model checks are conditional and do not establish an observed MgO yield, grade, or specimen.');
      }
    } catch (failure) { if (ownsAction(action, project.id) && request === processFlowAssessmentRequest.current) setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { if (ownsAction(action, project.id)) setPending(false); }
  };
  const selectedFlowRoutes = project.mgoProcessRouteReferences.filter(route => route.id === selectedMgoRouteId);
  const selectedFlowInput = currentFlowSelection(selectedProcessFlowInput, project.id, project.revision, selectedMgoRouteId,
    project.mgoProcessRouteReferences, project.mgoProcessFlowInputs);
  const currentFlowAssessment = processFlowAssessment && processFlowAssessment.projectId === project.id
    && processFlowAssessment.revision === project.revision && processFlowAssessment.routeId === selectedMgoRouteId
    && selectedFlowRoutes.length === 1 && selectedFlowRoutes[0].bindingSHA256 === processFlowAssessment.routeBindingSHA256
    ? processFlowAssessment : undefined;
  const flowAssessmentBody = row(currentFlowAssessment?.result);
  const flowAssessmentLedger = row(flowAssessmentBody.flow);
  const flowAssessmentCheckGroups = [
    { label: 'Recipe and product checks', checks: row(flowAssessmentBody.checks) },
    { label: 'Material-flow ledger checks', checks: row(flowAssessmentLedger.checks) },
  ];
  const flowAssessmentStreams = Array.isArray(flowAssessmentLedger.streams) ? flowAssessmentLedger.streams : [];
  return <><section className="project-strip" aria-label="Shared known-material study" data-testid="shared-material-study">
    <div className="project-status"><strong>Shared known-material study</strong><span className="fineprint">Bind one exact material record from the project’s registered real pack. Saving adds an immutable project revision.</span></div>
    <div className="project-actions">
      <label htmlFor="shared-material-study-choice">Registered phase and structure or reported specimen</label>
      <select id="shared-material-study-choice" value={selected} onChange={event => setSelected(event.currentTarget.value)} disabled={pending || busy || !choices.length}>
        {values.map(option => {
          const originals = Array.isArray(option.choice.originalRecordIds) ? option.choice.originalRecordIds : [];
          return <option key={option.value} value={option.value}>{option.choice.formulaLabel} · {option.choice.phaseLabel} · {option.choice.specimenId ? 'Source-reported specimen · ' : ''}{String(originals[0] ?? option.choice.structureId ?? option.choice.specimenId)}</option>;
        })}
      </select>
      <label htmlFor="shared-study-conditions">Requested property conditions (JSON)</label>
      <textarea id="shared-study-conditions" value={conditionText} onChange={event => setConditionText(event.currentTarget.value)}
        maxLength={2048} disabled={pending || busy} />
      <span className="fineprint">Use property condition fields with explicit units, for example {`{"temperature":{"value":300,"unit":"K"}}`}. Comparison checks exact recorded fields and units without conversion. Applicability remains unknown.</span>
      <button onClick={() => void save()} disabled={pending || busy || !selected}>Save source binding</button>
    </div>
    {error && <p className="project-warning" role="alert">Source binding failed: {error}</p>}
    {message && <p className="project-message" role="status">{message}</p>}
    {!choices.length && !error && <p className="fineprint" role="status">No compatible phase/structure row is currently available in the registered real pack.</p>}
    {project.sharedMaterialStudyIssues.map((issue, index) => <p className="project-warning" role="alert" key={index}>A saved source binding could not be verified against the current registered source. Its stored bytes remain unchanged. <code>{String(issue.phaseId ?? '')} {String(issue.structureId ?? '')}</code></p>)}
    {project.sharedMaterialStudies.map((study, index) => {
      const material = row(study.material), pack = row(study.pack), associations = row(study.associations);
      const structureSourceIds = Array.isArray(row(material.sourceRecordIds).structure) ? row(material.sourceRecordIds).structure as unknown[] : [];
      return <details key={`${String(study.bindingSHA256)}-${index}`} data-testid="saved-shared-material-study">
        <summary>{String(material.formulaLabel ?? 'Material')} · {String(material.phaseId ?? '')} · source binding {String(study.bindingSHA256 ?? '').slice(0, 16)}</summary>
        <dl className="metadata">
          <div><dt>Registered pack</dt><dd>{String(pack.id ?? '')} / {String(pack.version ?? '')}</dd></div>
          <div><dt>Manifest SHA-256</dt><dd className="hash">{String(pack.manifestSHA256 ?? '')}</dd></div>
          <div><dt>External phase mapping</dt><dd>{String(material.externalPhaseMapping ?? 'unknown')}</dd></div>
          <div><dt>Specimen</dt><dd>{String(row(material.measuredSpecimen).status ?? 'unknown')} · {String(row(material.measuredSpecimen).id ?? '')}</dd></div>
          <div><dt>Physical product form</dt><dd>{String(row(material.physicalProductForm).status ?? 'unknown')} · {String(row(material.physicalProductForm).value ?? '')}</dd></div>
        </dl>
        <p>Electronic transport, process route, cost, and device associations are all unknown until separately evidenced and admitted.</p>
        {study.version === 2
          ? <p>Source-reported properties of the named literature specimen are shown below. Applicability to another specimen or device remains unknown.</p>
          : <p>Property scalars below are retained as exact source records. They are not transferred as specimen, product-form, or device values.</p>}
        {study.version === 2 ? <p>Atomic structure unavailable. The source-reported specimen and form do not establish an atomic structure or property applicability.</p>
          : <button type="button" onClick={() => void inspectStructure(String(study.bindingSHA256 ?? ''))} disabled={pending || busy || !study.bindingSHA256}>Inspect exact registered structure</button>}
        {structureReadback?.projectId === project.id && structureReadback.revision === project.revision && structureReadback.bindingSHA256 === study.bindingSHA256 && structureReadback.state === 'loading'
          && <p role="status">Revalidating the saved study against this project’s pinned real catalogue…</p>}
        {structureReadback?.projectId === project.id && structureReadback.revision === project.revision && structureReadback.bindingSHA256 === study.bindingSHA256 && structureReadback.state === 'invalid'
          && <p className="project-warning" role="alert">Structure inspection abstained: {structureReadback.reason ?? 'current source binding could not be verified'}</p>}
        {study.version === 1 && structureReadback?.projectId === project.id && structureReadback.revision === project.revision && structureReadback.bindingSHA256 === study.bindingSHA256 && structureReadback.state === 'ready' && structureReadback.structure
          && <div aria-label="Source-computed periodic structure inspection">
            <p>Source-computed periodic structure from the registered record; not a measured specimen. Physical specimen and product form remain unknown. No property or device result is inferred.</p>
            <p>Registered source record: <code>{String(structureSourceIds[0] ?? 'unreported')}</code>. Structure identity: <code>{structureReadback.structure.id}</code>.</p>
            {renderStructure(structureReadback.structure)}
          </div>}
        <details><summary>Exact source property records and conditions</summary><pre>{pretty(study.properties)}</pre></details>
        <details><summary>Saved requested conditions</summary><pre>{pretty(study.requestedConditions)}</pre></details>
        <details><summary>Saved source lineage and unknowns</summary><pre>{pretty({ material, result: study.result, associations })}</pre></details>
      </details>;
    })}
    <section aria-label="Saved documentary provenance link" data-testid="study-process-reference-link">
      <h3>Documentary provenance link</h3>
      <p>Saved links record documentary / nominal MgO relevance only. They do not join a study to a physical phase, specimen, product form, property, or manufacturing result; physical join is not admitted.</p>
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
      {project.studyProcessReferenceLinks.map(link => {
        const linkWorksheet = row(link.worksheet);
        const linkStudy = row(link.study);
        const worksheet = project.mgoProcessCostWorksheets.find(value => value.id === linkWorksheet.id && value.version === linkWorksheet.version);
        const subtotal = worksheet ? summarizeMgoCostWorksheet(worksheet) : undefined;
        return <details key={String(link.id)} data-testid="saved-study-process-reference-link">
          <summary>{String(link.label)} · {String(linkStudy.phaseId)} · {String(linkStudy.bindingSHA256).slice(0, 12)}</summary>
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
      <h3>MgO documentary process routes</h3>
      <aside aria-label="Standalone literature observation · calcination stage" data-testid="mgo-calcination-stage-observation">
        <h4>Standalone literature observation · calcination stage</h4>
        <p>Calcination-stage observation only: the paper reports a {mgoCalcinationObservation.calcination.inputQuantity} {mgoCalcinationObservation.calcination.inputUnit} Mg(OH)₂ charge and a {mgoCalcinationObservation.calcination.productQuantity} {mgoCalcinationObservation.calcination.productUnit} MgO product after {mgoCalcinationObservation.calcination.duration} in a muffle furnace under a programmed regime. Its stated {mgoCalcinationObservation.calcination.reportedTemperatureRange} range is not a selected setpoint. The input active assay fraction is unknown. The authors call the product periclase; their reported {mgoCalcinationObservation.calcination.calciumObservation.quantity}{mgoCalcinationObservation.calcination.calciumObservation.unit} calcium result is by {mgoCalcinationObservation.calcination.calciumObservation.method}, not a full purity assay or phase determination.</p>
        <p>The source separately reports {mgoCalcinationObservation.calcination.precedingHydroxideBatch.quantity} {mgoCalcinationObservation.calcination.precedingHydroxideBatch.unit} Mg(OH)₂ before calcination, but does not link it to this charge. Product form, accepted mass, grade, uncertainty, energy, and cost are unknown. The reported {mgoCalcinationObservation.calcination.reportedTheoreticalComparison.value}% of theoretical value is not accepted recovery. These facts are kept outside the selected routes, process model, and cost inputs.</p>
        <p><strong>{mgoCalcinationObservation.source.title}</strong>. {mgoCalcinationObservation.source.attributionNotice} <a href={mgoCalcinationObservation.source.articleURL} target="_blank" rel="noreferrer">Official article page</a> · <a href={mgoCalcinationObservation.source.fullTextURL} target="_blank" rel="noreferrer">§3.4, printed p. 11</a> · <a href={mgoCalcinationObservation.source.licenseURL} target="_blank" rel="noreferrer">CC BY 3.0</a>.</p>
      </aside>
      <label htmlFor="mgo-literature-route-choice">Choose a documented route</label>
      <select id="mgo-literature-route-choice" value={selectedMgoRouteId} disabled={pending || busy} onChange={event => { setSelectedMgoRouteId(event.currentTarget.value); setSelectedProcessFlowInput(undefined); }}>
        <option value={mgoRouteReferenceId}>Batch II fraction II · commercial MgO purification</option>
        <option value={mgoDolomiteRouteReferenceId}>Teioualt dolomite · MgO powder synthesis</option>
      </select>
      {selectedMgoRouteId === mgoRouteReferenceId ? <>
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
        <fieldset>
          <legend>Optional two-case low/base/high assumptions</legend>
          <p>These are explicit user-authored cases, not probability ranges. Each basis and category amount has a structured Unknown or User assumption choice. Currency, date, and location above apply to both cases.</p>
          <label htmlFor="mgo-scenario-enabled"><input id="mgo-scenario-enabled" type="checkbox" checked={scenarioEnabled} onChange={event => { markMgoFormEdited(); setScenarioEnabled(event.currentTarget.checked); }} /> Save two conditional scenario cases</label>
          {scenarioEnabled && <MgoCostScenarioEditor cases={scenarioCases} onChange={value => { markMgoFormEdited(); setScenarioCases(value); }} disabled={pending || busy} />}
        </fieldset>
      </fieldset>
      </> : <>
      <p><strong>Source:</strong> C. Bouchekrit et al., “Synthesis of high purity magnesia MgO from Algerian dolomite ore,” Journal of Mining and Metallurgy, Section B: Metallurgy 59(1) (2023), DOI 10.2298/JMMB220406005B. <a href="https://jmmab.com/1450-53392300005b/" target="_blank" rel="noreferrer">Official article page</a> · <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer">CC BY-SA 4.0 license</a>.</p>
      <p>Source-reported final MgO powder recovery: 97.2%, defined as MgO mass in synthesized powder divided by MgO mass in the dolomite ore. XRD identifies MgO after calcination; the source reports porous powder morphology and particle-size data. Absolute input/output masses, accepted cut/grade, energy and costs are unknown. This is a non-executable paraphrased documentary record; source attribution and license are retained, changes are identified, and no endorsement is implied.</p>
      </>}
      <fieldset disabled={pending || busy || routeCostOwnerProject.current !== project.id} data-testid="mgo-route-cost-comparison-editor">
        <legend>Compare user-assumption cases across saved routes</legend>
        <p>This comparison binds each case to a saved route ID and digest. Case route text remains a user declaration, not a source reference. Different routes require compatible declared product form, grade, and quality plus positive assumed accepted-output kg; actual output remains unknown. Equipment/capital allocation must be declared for each case. No quotes, full manufacturing totals, or financial ranking are produced.</p>
        <label htmlFor="mgo-route-cost-mode">Cost entry</label>
        <select id="mgo-route-cost-mode" value={routeCostMode} onChange={event => setRouteCostMode(event.currentTarget.value === 'comparison' ? 'comparison' : 'worksheet')}>
          <option value="worksheet">Batch II worksheet</option><option value="comparison">Route-bound two-case comparison</option>
        </select>
        {routeCostMode === 'comparison' && <>
          <label htmlFor="mgo-route-case-a-source">Case A saved route</label>
          <select id="mgo-route-case-a-source" value={routeCostRouteA} onChange={event => setRouteCostRouteA(event.currentTarget.value)}>
            <option value="">Choose a validated saved route</option>{project.mgoProcessRouteReferences.map(route => <option key={String(route.id)} value={String(route.id)}>{route.id === mgoRouteReferenceId ? 'Batch II fraction II · commercial MgO' : route.id === mgoDolomiteRouteReferenceId ? 'Teioualt dolomite · MgO powder' : String(route.id)}</option>)}
          </select>
          <label htmlFor="mgo-route-case-b-source">Case B saved route</label>
          <select id="mgo-route-case-b-source" value={routeCostRouteB} onChange={event => setRouteCostRouteB(event.currentTarget.value)}>
            <option value="">Choose a validated saved route</option>{project.mgoProcessRouteReferences.map(route => <option key={String(route.id)} value={String(route.id)}>{route.id === mgoRouteReferenceId ? 'Batch II fraction II · commercial MgO' : route.id === mgoDolomiteRouteReferenceId ? 'Teioualt dolomite · MgO powder' : String(route.id)}</option>)}
          </select>
          {!project.mgoProcessRouteReferences.length && <p className="project-warning">Save a documentary route in this project before building a bound comparison.</p>}
          <label htmlFor="mgo-route-cost-currency">Shared currency</label><select id="mgo-route-cost-currency" value={routeCostCurrency} onChange={event => setRouteCostCurrency(event.currentTarget.value)}>
            <option value="">Unknown / not entered</option>{['CAD', 'USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CNY', 'CHF'].map(value => <option key={value}>{value}</option>)}
          </select>
          <label htmlFor="mgo-route-cost-date">Shared price date</label><input id="mgo-route-cost-date" type="date" value={routeCostDate} onChange={event => setRouteCostDate(event.currentTarget.value)} />
          <label htmlFor="mgo-route-cost-location">Shared location</label><input id="mgo-route-cost-location" value={routeCostLocation} onChange={event => setRouteCostLocation(event.currentTarget.value)} placeholder="Unknown / not entered" />
          {[capitalBasisA, capitalBasisB].map((basis, index) => <fieldset key={index}>
            <legend>Case {index === 0 ? 'A' : 'B'} equipment/capital allocation basis</legend>
            <label htmlFor={`mgo-route-capital-${index}-status`}>Allocation declaration</label>
            <select id={`mgo-route-capital-${index}-status`} value={basis.status} onChange={event => {
              const next: MgoScenarioBasisDeclaration = event.currentTarget.value === 'user-assumption' ? { status: 'user-assumption', value: '', rationale: '' } : { status: 'unknown', rationale: '' };
              (index === 0 ? setCapitalBasisA : setCapitalBasisB)(next);
            }}><option value="unknown">Unknown</option><option value="user-assumption">User assumption</option></select>
            <label htmlFor={`mgo-route-capital-${index}-text`}>{basis.status === 'user-assumption' ? 'Declared allocation basis' : 'Reason unknown (optional)'}</label>
            <input id={`mgo-route-capital-${index}-text`} value={basis.status === 'user-assumption' ? basis.value : basis.rationale} onChange={event => {
              const text = event.currentTarget.value;
              (index === 0 ? setCapitalBasisA : setCapitalBasisB)(basis.status === 'user-assumption' ? { ...basis, value: text } : { status: 'unknown', rationale: text });
            }} placeholder={basis.status === 'user-assumption' ? 'User-defined allocated equipment basis' : 'Why unknown'} />
            {basis.status === 'user-assumption' && <><label htmlFor={`mgo-route-capital-${index}-rationale`}>Allocation rationale</label>
              <input id={`mgo-route-capital-${index}-rationale`} value={basis.rationale} onChange={event => (index === 0 ? setCapitalBasisA : setCapitalBasisB)({ ...basis, rationale: event.currentTarget.value })} /></>}
          </fieldset>)}
          <label htmlFor="mgo-route-cost-rationale">Comparison assumptions note</label><textarea id="mgo-route-cost-rationale" rows={2} value={routeCostRationale} onChange={event => setRouteCostRationale(event.currentTarget.value)} placeholder="Explain the user-authored scenario basis" />
          <MgoCostScenarioEditor cases={routeCostCases} onChange={setRouteCostCases} disabled={pending || busy} />
          <fieldset data-testid="mgo-eia-energy-benchmark">
            <legend>Optional EIA industrial electricity-price benchmark</legend>
            <label htmlFor="mgo-eia-reference">EIA source observation</label>
            <select id="mgo-eia-reference" value={energyReferenceId} disabled={pending || busy} onChange={event => setEnergyReferenceId(event.currentTarget.value)}>
              <option value={mgoEiaIndustrialPriceReferenceId}>United States total · 8.51 cents/kWh · Table 2.7</option>
              <option value={mgoEiaMassachusettsPriceReferenceId}>Massachusetts · 19.04 cents/kWh · Table 2.10</option>
            </select>
            <p>Industrial annual averages for 2025, released October 21, 2026. The selected observation is not a utility quote, site rate or MgO process measurement. Uncertainty is not reported. <a href="https://www.eia.gov/electricity/Annual/table.php?t=epa_02_07.html" target="_blank" rel="noreferrer">EIA Table 2.7</a> · <a href="https://www.eia.gov/electricity/Annual/table.php?t=epa_02_10.html" target="_blank" rel="noreferrer">EIA Table 2.10</a></p>
            {project.mgoProcessEiaPriceReferences.find(reference => reference.id === energyReferenceId && reference.projectId === project.id)
              ? <p>This benchmark is saved as a source reference in the current project. Applying it below is a separate user assumption.</p>
              : <button type="button" onClick={() => void saveEiaIndustrialPriceReference()} disabled={pending || busy}>Save EIA price reference in this project</button>}
            {project.mgoProcessEiaPriceReferenceIssues.map((issue, issueIndex) => <p className="project-warning" role="alert" key={issueIndex}>A saved EIA reference is unavailable because its current-project source record did not validate. Original bytes remain unchanged. <code>{String(issue.reason ?? 'Validation issue')}</code></p>)}
            {[0, 1].map(index => {
              const caseIndex = index as 0 | 1, reference = project.mgoProcessEiaPriceReferences.find(item => item.id === energyReferenceId && item.projectId === project.id);
              const use = energyBenchmarkUses[caseIndex], enteredEnergy = (['low', 'base', 'high'] as const).some(variant => routeCostCases[caseIndex].costs.energy[variant].status === 'user-assumption');
                const boundReferences = use ? project.mgoProcessEiaPriceReferences.filter(item => item.projectId === project.id
                  && item.id === use.sourceReference.id && item.bindingSHA256 === use.sourceReference.bindingSHA256) : [];
                const boundReference = boundReferences.length === 1 ? boundReferences[0] : undefined;
              return <section key={caseIndex} aria-label={`Case ${caseIndex === 0 ? 'A' : 'B'} EIA energy assumption`}>
                <h4>Case {caseIndex === 0 ? 'A' : 'B'} · energy-price use</h4>
                {!use ? <button type="button" onClick={() => reference && setEnergyBenchmarkUses(previous => caseIndex === 0
                  ? [makeEnergyBenchmarkUse(reference), previous[1]] : [previous[0], makeEnergyBenchmarkUse(reference)])}
                  disabled={pending || busy || !reference || enteredEnergy}>Use saved EIA benchmark in this case</button>
                  : <button type="button" onClick={() => setEnergyBenchmarkUses(previous => caseIndex === 0 ? [null, previous[1]] : [previous[0], null])} disabled={pending || busy}>Remove benchmark use from this case</button>}
                {enteredEnergy && !use && <p>Clear this case’s entered energy-cost amounts before applying the benchmark; saved user entries are never overwritten.</p>}
                {enteredEnergy && use && <p className="project-warning">This case also has entered energy-cost amounts. Clear those entries or remove the benchmark use before saving to prevent double counting.</p>}
                {use && <>
                  {boundReference ? <p>Bound source: {String(boundReference.geography)} · {String(boundReference.value)} cents/kWh · {String(boundReference.dataPeriod)}. Any amount below is conditional on your explicit mapping and energy-use assumptions.</p>
                    : <p className="project-warning" role="alert">The bound source is unavailable for this project. Its assumptions are preserved, and the estimate must abstain until the binding is available.</p>}
                  <label htmlFor={`mgo-eia-currency-${caseIndex}`}>Currency mapping</label>
                  <select id={`mgo-eia-currency-${caseIndex}`} value={use.currencyMapping.status} onChange={event => { const status = event.currentTarget.value; updateEnergyBenchmarkUse(caseIndex, current => ({ ...current,
                    currencyMapping: status === 'user-assumption' ? { status: 'user-assumption', targetCurrency: 'USD', sourceCentsPerCurrencyUnit: '100', rationale: '' } : { status: 'unknown', rationale: '' } })); }}>
                    <option value="unknown">Unknown / do not calculate</option><option value="user-assumption">Declare 100 source cents = USD 1</option>
                  </select>
                  {use.currencyMapping.status === 'user-assumption' && <><label htmlFor={`mgo-eia-currency-note-${caseIndex}`}>Mapping rationale</label>
                    <input id={`mgo-eia-currency-note-${caseIndex}`} value={use.currencyMapping.rationale} onChange={event => { const rationale = event.currentTarget.value; updateEnergyBenchmarkUse(caseIndex, current => ({ ...current,
                      currencyMapping: { ...current.currencyMapping, rationale } })); }} placeholder="Explain the denomination mapping" /></>}
                  {(['periodApplicability', 'locationApplicability'] as const).map(field => {
                    const declaration = use[field], label = field === 'periodApplicability' ? 'How the 2025 annual average applies to this scenario date' : 'How the selected source geography applies to this scenario location';
                    return <div key={field}>
                      <label htmlFor={`mgo-eia-${field}-${caseIndex}`}>{label}</label>
                      <input id={`mgo-eia-${field}-${caseIndex}`} value={declaration.status === 'user-assumption' ? declaration.value : ''} onChange={event => {
                        const value = event.currentTarget.value;
                        updateEnergyBenchmarkUse(caseIndex, current => ({ ...current, [field]: value.trim()
                          ? { status: 'user-assumption', value, rationale: current[field].status === 'user-assumption' ? current[field].rationale : '' }
                          : { status: 'unknown', rationale: current[field].rationale } }));
                      }} placeholder="Unknown until declared" />
                      {declaration.status === 'user-assumption' && <><label htmlFor={`mgo-eia-${field}-rationale-${caseIndex}`}>Applicability rationale</label>
                        <input id={`mgo-eia-${field}-rationale-${caseIndex}`} value={declaration.rationale} onChange={event => { const rationale = event.currentTarget.value; updateEnergyBenchmarkUse(caseIndex, current => ({ ...current,
                          [field]: current[field].status === 'user-assumption' ? { ...current[field], rationale } : current[field] })); }} /></>}
                    </div>;
                  })}
                  <fieldset><legend>User-assumed energy use for this case (kWh)</legend>
                    {(['low', 'base', 'high'] as const).map(variant => {
                      const declaration = use.assumedEnergyKwh[variant];
                      return <div key={variant}>
                        <label htmlFor={`mgo-eia-kwh-${caseIndex}-${variant}`}>{variant} energy quantity (kWh)</label>
                        <input id={`mgo-eia-kwh-${caseIndex}-${variant}`} inputMode="decimal" value={declaration.status === 'user-assumption' ? declaration.quantity : ''}
                          onChange={event => { const quantity = event.currentTarget.value; updateEnergyBenchmarkUse(caseIndex, current => ({ ...current, assumedEnergyKwh: {
                            ...current.assumedEnergyKwh, [variant]: quantity.trim() ? { status: 'user-assumption', quantity, unit: 'kWh', rationale: current.assumedEnergyKwh[variant].rationale } : { status: 'unknown', rationale: current.assumedEnergyKwh[variant].rationale },
                          } })); }} placeholder="Unknown / not entered" />
                        <label htmlFor={`mgo-eia-kwh-note-${caseIndex}-${variant}`}>Quantity rationale</label>
                        <input id={`mgo-eia-kwh-note-${caseIndex}-${variant}`} value={declaration.rationale} onChange={event => { const rationale = event.currentTarget.value; updateEnergyBenchmarkUse(caseIndex, current => ({ ...current,
                          assumedEnergyKwh: { ...current.assumedEnergyKwh, [variant]: current.assumedEnergyKwh[variant].status === 'user-assumption'
                            ? { ...current.assumedEnergyKwh[variant], rationale } : { status: 'unknown', rationale } } })); }} />
                      </div>;
                    })}
                  </fieldset>
                </>}
              </section>;
            })}
          </fieldset>
          <fieldset data-testid="mgo-supplier-pack-benchmark">
            <legend>Optional Fisher magnesium-hydroxide catalogue observation</legend>
            <p>Observed 2026-12-14: the public U.S.-site listing showed a mutable, nonbinding 250 g pack at 163.20 USD each. The displayed USD currency is inferred from the U.S. site and sales terms, not an effective-dated quote. Listing identifiers: product 5000414480, catalog 50-004-14480, SKU 250GHYB2218D. The title says 99.1%; the description says 99%(KT). Purity basis, feed suitability, availability, exact observation action and effective price date, taxes, delivery and uncertainty remain unknown. This is not a quote or route cost. <a href="https://www.fishersci.com/shop/products/magnesium-hydroxide-1309-42-8-mfcd00011104-99-1-250-g/5000414480" target="_blank" rel="noreferrer">Fisher listing</a> · <a href="https://www.fishersci.com/us/en/footer/terms-conditions/sales_terms_and_conditions.html" target="_blank" rel="noreferrer">Sales terms</a></p>
            {project.mgoProcessSupplierPriceReferences.find(reference => reference.id === mgoSupplierCataloguePriceReferenceId && reference.projectId === project.id)
              ? <p>This minimal attributed supplier observation is saved in the current project. It is not validated for either route.</p>
              : <button type="button" onClick={() => void saveSupplierCataloguePriceReference()} disabled={pending || busy}>Save supplier catalogue observation in this project</button>}
            {project.mgoProcessSupplierPriceReferenceIssues.map((issue, issueIndex) => <p className="project-warning" role="alert" key={issueIndex}>A saved supplier observation is unavailable because its current-project source record did not validate. Original bytes remain unchanged. <code>{String(issue.reason ?? 'Validation issue')}</code></p>)}
            {[0, 1].map(index => {
              const caseIndex = index as 0 | 1;
              const reference = project.mgoProcessSupplierPriceReferences.find(item => item.id === mgoSupplierCataloguePriceReferenceId && item.projectId === project.id);
              const use = materialPackUses[caseIndex];
              const enteredMaterials = (['low', 'base', 'high'] as const).some(variant => routeCostCases[caseIndex].costs['input-materials'][variant].status === 'user-assumption');
              const setApplicability = (field: 'productApplicability' | 'priceDateApplicability' | 'locationApplicability', status: string) => updateMaterialPackUse(caseIndex, current => {
                const value = field === 'priceDateApplicability' ? routeCostDate : field === 'locationApplicability' ? routeCostLocation.trim() : '';
                const prior = current[field];
                return { ...current, [field]: status === 'user-assumption'
                  ? { status: 'user-assumption', value: prior.status === 'user-assumption' ? prior.value : value, rationale: prior.status === 'user-assumption' ? prior.rationale : '' }
                  : { status: 'unknown', rationale: prior.rationale } };
              });
              return <section key={caseIndex} aria-label={`Case ${caseIndex === 0 ? 'A' : 'B'} supplier pack assumption`}>
                <h4>Case {caseIndex === 0 ? 'A' : 'B'} · hypothetical pack use</h4>
                {!use ? <button type="button" onClick={() => reference && setMaterialPackUses(previous => caseIndex === 0
                  ? [makeMaterialPackUse(reference), previous[1]] : [previous[0], makeMaterialPackUse(reference)])}
                  disabled={pending || busy || !reference || enteredMaterials}>Use the saved listing in this case</button>
                  : <button type="button" onClick={() => setMaterialPackUses(previous => caseIndex === 0 ? [null, previous[1]] : [previous[0], null])} disabled={pending || busy}>Remove listing use from this case</button>}
                {enteredMaterials && <p className="project-warning">This case has input-material cost assumptions. Clear those amounts before using the separate pack estimate; the UI does not overwrite them.</p>}
                {use && <>
                  <label htmlFor={`mgo-supplier-product-status-${caseIndex}`}>Assume this listing applies to the hypothetical purchased input?</label>
                  <select id={`mgo-supplier-product-status-${caseIndex}`} value={use.productApplicability.status} onChange={event => setApplicability('productApplicability', event.currentTarget.value)}>
                    <option value="unknown">Unknown / withhold outlay</option><option value="user-assumption">User assumption</option>
                  </select>
                  {use.productApplicability.status === 'user-assumption' && <>
                    <label htmlFor={`mgo-supplier-product-value-${caseIndex}`}>Declared intended input/product context</label>
                    <input id={`mgo-supplier-product-value-${caseIndex}`} value={use.productApplicability.value} onChange={event => { const value = event.currentTarget.value; updateMaterialPackUse(caseIndex, current => ({ ...current,
                      productApplicability: current.productApplicability.status === 'user-assumption'
                        ? { ...current.productApplicability, value } : { status: 'user-assumption', value, rationale: '' } })); }} />
                    <label htmlFor={`mgo-supplier-product-rationale-${caseIndex}`}>Applicability rationale, including unresolved grade</label>
                    <input id={`mgo-supplier-product-rationale-${caseIndex}`} value={use.productApplicability.rationale} onChange={event => { const rationale = event.currentTarget.value; updateMaterialPackUse(caseIndex, current => ({ ...current,
                      productApplicability: current.productApplicability.status === 'user-assumption'
                        ? { ...current.productApplicability, rationale } : { status: 'user-assumption', value: '', rationale } })); }} />
                  </>}
                  {(['priceDateApplicability', 'locationApplicability'] as const).map(field => {
                    const declaration = use[field], isDate = field === 'priceDateApplicability';
                    const statusId = `mgo-supplier-${field}-status-${caseIndex}`, rationaleId = `mgo-supplier-${field}-rationale-${caseIndex}`;
                    const shownValue = isDate ? routeCostDate : routeCostLocation.trim();
                    return <div key={field}>
                      <label htmlFor={statusId}>Assume the listed price applies to the {isDate ? `declared comparison date (${routeCostDate || 'unknown'})` : `declared comparison location (${routeCostLocation.trim() || 'unknown'})`}?</label>
                      <select id={statusId} value={declaration.status} onChange={event => setApplicability(field, event.currentTarget.value)}>
                        <option value="unknown">Unknown / withhold outlay</option><option value="user-assumption">User assumption</option>
                      </select>
                      {declaration.status === 'user-assumption' && <>
                        <p>Bound value: {String(declaration.value)}{declaration.value !== shownValue ? ' · context changed; update this declaration before saving' : ''}</p>
                        <label htmlFor={rationaleId}>Applicability rationale</label>
                        <input id={rationaleId} value={declaration.rationale} onChange={event => { const rationale = event.currentTarget.value; updateMaterialPackUse(caseIndex, current => ({ ...current,
                          [field]: current[field].status === 'user-assumption' ? { ...current[field], rationale } : current[field] })); }} />
                      </>}
                    </div>;
                  })}
                  <fieldset><legend>Whole 250 g pack counts for this case</legend>
                    <p>Enter positive integer pack counts for low, base, and high assumptions in order. Pack count is not derived from a route batch or reported recovery.</p>
                    {(['low', 'base', 'high'] as const).map(variant => {
                      const declaration = use.assumedPackCounts[variant];
                      return <div key={variant}>
                        <label htmlFor={`mgo-supplier-packs-${caseIndex}-${variant}`}>{variant} assumed pack count</label>
                        <input id={`mgo-supplier-packs-${caseIndex}-${variant}`} inputMode="numeric" value={declaration.status === 'user-assumption' ? declaration.count : ''}
                          onChange={event => { const count = event.currentTarget.value; updateMaterialPackUse(caseIndex, current => ({ ...current, assumedPackCounts: {
                            ...current.assumedPackCounts, [variant]: count.trim() ? { status: 'user-assumption', count, rationale: current.assumedPackCounts[variant].rationale } : { status: 'unknown', rationale: current.assumedPackCounts[variant].rationale },
                          } })); }} placeholder="Unknown / not entered" />
                        <label htmlFor={`mgo-supplier-packs-note-${caseIndex}-${variant}`}>Pack-count rationale</label>
                        <input id={`mgo-supplier-packs-note-${caseIndex}-${variant}`} value={declaration.rationale} onChange={event => { const rationale = event.currentTarget.value; updateMaterialPackUse(caseIndex, current => ({ ...current,
                          assumedPackCounts: { ...current.assumedPackCounts, [variant]: current.assumedPackCounts[variant].status === 'user-assumption'
                            ? { ...current.assumedPackCounts[variant], rationale } : { status: 'unknown', rationale } } })); }} />
                      </div>;
                    })}
                  </fieldset>
                </>}
              </section>;
            })}
          </fieldset>
          <button type="button" onClick={() => void saveRouteCostComparison()}>Save route-bound comparison</button>
        </>}
      </fieldset>
      <button type="button" onClick={() => void saveMgoRoute()} disabled={pending || busy}>
        {selectedMgoRouteId === mgoDolomiteRouteReferenceId ? 'Save selected dolomite route only' : 'Save Batch II route and cost assumptions'}
      </button>
      {project.mgoProcessCostIssues.map((issue, index) => <p className="project-warning" role="alert" key={index}>Stored route/cost evidence needs review. <code>{String(issue.reason ?? 'Validation issue')}</code></p>)}
      {project.mgoProcessRouteCostComparisonIssues.map((issue, index) => <p className="project-warning" role="alert" key={index}>A saved route comparison is not presented because its current project or route binding did not validate. Original bytes remain unchanged. <code>{String(issue.reason ?? 'Validation issue')}</code></p>)}
      {project.mgoProcessPhaseFormIssues.map((issue, index) => <p className="project-warning" role="alert" key={index}>Saved phase/form observation is not presented because validation failed. Its original bytes remain unchanged. <code>{String(issue.reason ?? 'Validation issue')}</code></p>)}
      {project.mgoProcessRouteReferences.map((reference, index) => {
        const isBatchII = reference.id === mgoRouteReferenceId;
        const phaseFormObservation = project.mgoProcessPhaseFormObservations.find(value => row(value.route).id === reference.id
          && row(value.route).bindingSHA256 === reference.bindingSHA256);
        const routeDigest = typeof reference.bindingSHA256 === 'string' ? reference.bindingSHA256 : '';
        return <details key={`${String(reference.bindingSHA256)}-${index}`} data-testid="saved-mgo-route-reference">
          <summary>{isBatchII ? 'Batch II fraction II · commercial MgO route' : reference.id === mgoDolomiteRouteReferenceId ? 'Teioualt dolomite · MgO powder route' : 'Unrecognized MgO route reference'} · source-bound record</summary><pre>{pretty(reference)}</pre>
          {phaseFormObservation ? <section aria-label="Saved documentary MgO phase and form observation" data-testid="saved-mgo-phase-form-observation">
            <h4>Documentary MgO-T / MgO-873 phase and form observation</h4>
            <p>Source-series XRD reports periclase-only MgO-T samples at 673 K and above, including MgO-873. The paper describes MgO grains/representative powder. This is not a specimen join to the computed MgO structure.</p>
            <p>9.9 nm is the reported XRD crystallite dimension, not particle size. The 0.16–0.40 mm range is for the Mg(OH)₂ intermediate before calcination, not the final MgO cut.</p>
            <p>Final particle-size distribution, accepted cut/grade, recovered mass, and physical or computed-structure identity remain unknown.</p>
            <pre>{pretty(phaseFormObservation)}</pre>
          </section> : isBatchII ? <button type="button" onClick={() => void saveMgoPhaseFormObservation(project.id, project.revision, routeDigest)} disabled={pending || busy || !routeDigest}>
            Add source-bound phase/form observation for this saved Batch II route
          </button> : <p>Alternative-route phase and powder evidence is carried only in its cited source-bound record; Batch II observations and worksheets do not apply.</p>}
        </details>;
      })}
      <section aria-label="MgO conditional process-flow model" data-testid="mgo-process-flow-model">
        <h4>Review a user-authored calcination-stage model</h4>
        <p>This separate input model covers one formula-level Mg(OH)2 → MgO + H2O thermal-treatment operation. Import a bounded JSON data file containing a `scenario` and `context`; scripts and external references are not accepted. The model is not an executable synthesis route. No quantities or fractions are copied from either paper route.</p>
        <label htmlFor="mgo-process-flow-file">Scenario JSON file</label>
        <input id="mgo-process-flow-file" type="file" accept=".json,application/json" disabled={pending || busy}
          onChange={event => { const file = event.currentTarget.files?.[0]; void importProcessFlowFile(file); event.currentTarget.value = ''; }} />
        {processFlowDraftSummary && <div aria-label="Imported process-flow input review" data-testid="mgo-process-flow-import-review">
          <p>Imported input: <strong>{processFlowDraftSummary.scenarioId}</strong>. One model operation only.</p>
          <dl className="metadata">
            <div><dt>Declared Mg(OH)2 feed</dt><dd>{processFlowDraftSummary.input.value} {processFlowDraftSummary.input.unit} · {processFlowDraftSummary.input.basis}</dd></div>
            <div><dt>Requested MgO output amount</dt><dd>{processFlowDraftSummary.requestedOutput.value} {processFlowDraftSummary.requestedOutput.unit} · {processFlowDraftSummary.requestedOutput.basis} (a user request, not a measured product)</dd></div>
            {(['conversion', 'recovery', 'acceptance'] as const).map(name => <div key={name}><dt>{name} model fraction</dt><dd>{processFlowDraftSummary.fractions[name] === 'unknown' ? 'unknown; no amount is inferred' : 'known in the imported user model; not paper evidence'}</dd></div>)}
            <div><dt>Equipment context</dt><dd>{processFlowDraft.context.equipment.status === 'unknown' ? 'unknown' : 'explicit user-model declaration'}</dd></div>
            <div><dt>Phase, form and grade</dt><dd>Not inferred from the documentary route; the native process assessor reports unknowns or evaluates explicit user-model declarations.</dd></div>
          </dl>
          <ProcessFlowDeclarationReview declarations={processFlowDraftSummary.declarations} label="Imported assessment declarations — review before saving" />
          <button type="button" onClick={() => void saveProcessFlowDraft()} disabled={pending || busy || selectedFlowRoutes.length !== 1}>
            Save input-only model for selected saved route
          </button>
          {selectedFlowRoutes.length !== 1 && <p className="project-warning">Save the selected documentary route in this project before binding model inputs.</p>}
        </div>}
        {project.mgoProcessFlowInputIssues.map((issue, index) => <p className="project-warning" role="alert" key={index}>A saved process-flow input is inactive because its digest, project or route binding did not validate. Original bytes remain unchanged. <code>{String(issue.reason ?? 'Validation issue')}</code></p>)}
        {project.mgoProcessFlowInputs.filter(input => row(input.routeReference).id === selectedMgoRouteId).map((input, index) => {
          const reference = row(input.routeReference), summary = processFlowSummary(input);
          const selected = input === selectedFlowInput;
          return <details key={`${String(input.id)}-${index}`} data-testid="saved-mgo-process-flow-input">
            <summary>User-authored input model · {String(input.id)} · saved input only</summary>
            <p>Route binding: <code>{String(reference.id)}</code> · {String(reference.bindingSHA256).slice(0, 12)}… . This record does not store a result; reopening never runs the assessor automatically.</p>
            {summary && <dl className="metadata">
              <div><dt>Scenario</dt><dd>{summary.scenarioId}</dd></div>
              <div><dt>Declared feed</dt><dd>{summary.input.value} {summary.input.unit} · {summary.input.basis}</dd></div>
              <div><dt>Requested output</dt><dd>{summary.requestedOutput.value} {summary.requestedOutput.unit} · {summary.requestedOutput.basis}</dd></div>
              {(['conversion', 'recovery', 'acceptance'] as const).map(name => <div key={name}><dt>{name}</dt><dd>{summary.fractions[name]}</dd></div>)}
            </dl>}
            {summary && <ProcessFlowDeclarationReview declarations={summary.declarations} label="Saved assessment declarations (read-only)" />}
            <button type="button" onClick={() => void assessSavedProcessFlow(input)} disabled={pending || busy || input.projectId !== project.id || !summary}>
              Assess saved model for current project revision
            </button>
            {selected && currentFlowAssessment && currentFlowAssessment.inputId === input.id && <section aria-label="Transient conditional material-flow assessment" data-testid="mgo-process-flow-assessment">
              <h5>Transient model assessment · revision {currentFlowAssessment.revision}</h5>
              <p>These checks are recomputed from the saved user inputs. They are not a measured yield, an accepted physical product, a phase/specimen join, or a laboratory validation.</p>
              {flowAssessmentCheckGroups.map(({ label, checks }) => <section key={label} aria-label={label}>
                <h6>{label}</h6>
                <ul>{Object.entries(checks).map(([name, rawCheck]) => { const check = row(rawCheck), reasons = Array.isArray(check.reasons) ? check.reasons : [];
                  return <li key={name}><strong>{name}: {String(check.status ?? 'unknown')}</strong>{reasons.length > 0 && <ul>{reasons.map((rawReason, reasonIndex) => { const reason = row(rawReason); return <li key={reasonIndex}>{String(reason.message ?? reason.code ?? 'No detail')}</li>; })}</ul>}</li>;
                })}</ul>
              </section>)}
              <h6>Conditional flow streams</h6>
              <ul>{flowAssessmentStreams.map((rawStream, streamIndex) => { const stream = row(rawStream), amount = row(stream.amount), mass = row(stream.mass);
                return <li key={streamIndex}>{String(stream.category)} · {String(stream.speciesId)}: {stream.amount === null || stream.amount === undefined ? 'amount unknown' : `${String(amount.value)} ${String(amount.unit)} (${String(amount.basis)})`}
                  {stream.mass === null || stream.mass === undefined ? ' · mass unknown without an explicit compatible molar-mass model' : ` · ${String(mass.value)} ${String(mass.unit)} (${String(mass.basis)})`}</li>;
              })}</ul>
            </section>}
          </details>;
        })}
      </section>
      {project.mgoProcessCostWorksheets.map((worksheet, index) => {
        const worksheetReadback = project.mgoProcessCostSubtotalSummaries.find(item => item.worksheetId === worksheet.id);
        const summary = worksheetReadback ? row(worksheetReadback.summary) as unknown as ReturnType<typeof summarizeMgoCostWorksheet> : summarizeMgoCostWorksheet(worksheet);
        const readback = project.mgoProcessScenarioSummaries.find(item => item.worksheetId === worksheet.id);
        const scenarioSummary = row(readback?.summary);
        const scenarioCases = Array.isArray(scenarioSummary.cases) ? scenarioSummary.cases : [];
        const scenarioComparisons = Array.isArray(scenarioSummary.comparisons) ? scenarioSummary.comparisons : [];
        return <details key={`${String(worksheet.id)}-${index}`} data-testid="saved-mgo-cost-worksheet">
          <summary>Batch II cost worksheet v{String(worksheet.version)} · user input / unreviewed</summary>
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
          {readback && <section aria-label="Derived conditional scenario comparison" data-testid="mgo-cost-scenario-summary">
            <h4>Conditional sums of entered assumptions · low/base/high</h4>
            <p>Values are user assumptions. Comparisons require complete matching declared basis or compatible user-assumed output. They are not quotes, full manufacturing cost, or financial rankings; stored actual cost and per-accepted-kg fields remain null.</p>
            {scenarioCases.map((caseValue, caseIndex) => {
              const scenarioCase = row(caseValue), variants = row(scenarioCase.variants);
              return <details key={`${String(scenarioCase.id)}-${caseIndex}`}>
                <summary>{String(scenarioCase.label)} · {String(scenarioCase.id)}</summary>
                {(['low', 'base', 'high'] as const).map(variant => {
                  const amount = row(variants[variant]);
                  const covered = Array.isArray(amount.coveredCategories) ? amount.coveredCategories : [];
                  return <p key={variant}>{variant}: {amount.sumOfEnteredAssumptions === null ? 'no currency or no amounts entered' : `${String(amount.sumOfEnteredAssumptions)} ${String(scenarioSummary.currency)} sum of entered assumptions`}; coverage {covered.length}/{mgoCostCategories.length} categories.</p>;
                })}
              </details>;
            })}
            <h5>Case B minus case A</h5>
            {scenarioComparisons.map((item, comparisonIndex) => {
              const comparison = row(item), variant = String(comparison.variant), status = comparison.status;
              return <p key={`${variant}-${comparisonIndex}`}>{variant}: {status === 'per-declared-batch'
                ? `${String(comparison.differenceBMinusA)} ${String(scenarioSummary.currency)} per declared batch (user-declared matching basis)`
                : status === 'per-user-assumed-output-kg'
                  ? `${String(comparison.differenceBMinusA)} ${String(scenarioSummary.currency)} per user-assumed accepted-output kg (conditional)`
                  : `comparison abstained: ${String(comparison.reason ?? 'basis not established')}`}</p>;
            })}
          </section>}
          <pre>{pretty(worksheet)}</pre>
        </details>;
      })}
      {project.mgoProcessRouteCostComparisons.map((comparison, index) => {
        const readback = project.mgoProcessRouteCostComparisonSummaries.find(item => item.comparisonId === comparison.id);
        const summary = row(readback?.summary), cases = Array.isArray(comparison.cases) ? comparison.cases.map(row) : [];
        const comparisonRows = Array.isArray(summary.comparisons) ? summary.comparisons.map(row) : [];
        return <details key={`${String(comparison.id)}-${index}`} data-testid="saved-mgo-route-cost-comparison">
          <summary>Route-bound user-assumption comparison · v{String(comparison.version)} · unreviewed</summary>
          <button type="button" disabled={pending || busy} onClick={() => copyRouteCostComparison(comparison)}>Replace editor draft with these saved assumptions</button>
          <p>Stored result remains not evaluated; actual manufacturing cost, accepted-output cost, and financial ranking remain unavailable.</p>
          <p>Shared context: {String(comparison.currency)} · {String(comparison.priceDate)} · {String(comparison.location)}. Comparison note: {String(comparison.rationale)}</p>
          <dl className="metadata">{cases.map((item, caseIndex) => { const route = row(item.routeReference), scenario = row(item.scenario), allocation = row(item.equipmentCapitalAllocationBasis), output = row(scenario.assumedAcceptedOutputKg); return <div key={caseIndex}><dt>{caseIndex === 0 ? 'Case A' : 'Case B'} · {String(scenario.label ?? item.id)}</dt><dd>{String(route.id)} · binding {String(route.bindingSHA256).slice(0, 12)}… · equipment allocation {allocation.status === 'user-assumption' ? `${String(allocation.value)} (${String(allocation.rationale)})` : `unknown (${String(allocation.rationale)})`} · assumed accepted output {output.status === 'user-assumption' ? `${String(output.value)} kg (${String(output.rationale)})` : `unknown (${String(output.rationale ?? '')})`}</dd></div>; })}</dl>
          {Array.isArray(summary.cases) && summary.cases.map((rawCase, caseIndex) => { const item = row(rawCase), variants = row(item.variants);
            const benchmark = Array.isArray(summary.sourceEnergyEstimates) ? summary.sourceEnergyEstimates.map(row).find(candidate => candidate.caseId === item.id) : undefined;
            const benchmarkVariants = benchmark ? row(benchmark.variants) : {};
            const supplierPacks = Array.isArray(summary.sourcePackOutlays) ? summary.sourcePackOutlays.map(row).find(candidate => candidate.caseId === item.id) : undefined;
            const supplierPackVariants = supplierPacks ? row(supplierPacks.variants) : {};
            return <section key={caseIndex} aria-label={`Case ${caseIndex === 0 ? 'A' : 'B'} assumption coverage`}>
            <h4>{String(item.label ?? `Case ${caseIndex === 0 ? 'A' : 'B'}`)} · entered assumptions</h4>
            {(['low', 'base', 'high'] as const).map(variant => { const amount = row(variants[variant]), covered = Array.isArray(amount.coveredCategories) ? amount.coveredCategories : [], missing = Array.isArray(amount.missingCategories) ? amount.missingCategories : [];
              return <p key={variant}>{variant}: {amount.sumOfEnteredAssumptions === null ? 'no sum available' : `${String(amount.sumOfEnteredAssumptions)} ${String(comparison.currency)}`}; category coverage {covered.length}/{mgoCostCategories.length}; missing {missing.length ? missing.join(', ') : 'none'}.</p>; })}
            {benchmark && <div aria-label={`Case ${caseIndex === 0 ? 'A' : 'B'} conditional EIA energy amounts`}><h5>Conditional EIA energy amount only</h5>
              {(['low', 'base', 'high'] as const).map(variant => { const estimate = row(benchmarkVariants[variant]);
                return <p key={variant}>{variant}: {estimate.status === 'assumption-derived' ? `${String(estimate.amount)} ${String(estimate.currency)} from ${String(estimate.assumedKwh)} user-assumed kWh` : `not calculated: ${String(estimate.reason ?? 'source/context/input incomplete')}`}. This is not a manufacturing total or measured utility expense.</p>; })}
            </div>}
            {supplierPacks && <div aria-label={`Case ${caseIndex === 0 ? 'A' : 'B'} hypothetical supplier pack outlays`}><h5>Hypothetical procurement only · assumed listed packs</h5>
              {(['low', 'base', 'high'] as const).map(variant => { const estimate = row(supplierPackVariants[variant]);
                return <p key={variant}>{variant}: {estimate.status === 'assumption-derived' ? `${String(estimate.amount)} ${String(estimate.currency)} for ${String(estimate.assumedPacks)} user-assumed 250 g packs` : `withheld: ${String(estimate.reason ?? 'source/context/input incomplete')}`}. This is separate from cost-category sums and is not an actual route cost.</p>; })}
            </div>}
          </section>; })}
          {Array.isArray(summary.conditionalEnergyCostProjections) && <section aria-label="Conditional source and assumed cost projections">
            <h4>Conditional EIA energy and entered-cost projection</h4>
            <p>Uses the source annual average with user-assumed energy and six separately entered cost categories. These projections do not establish actual costs or rank routes.</p>
            {summary.conditionalEnergyCostProjections.map((raw, index) => { const projection = row(raw);
              return <section key={index}><h5>{String(projection.variant)}</h5>
                {projection.status === 'abstained' ? <p>Withheld · {String(projection.reason)}</p> : <>
                  <p>Basis · {String(projection.basis)}</p>
                  {Array.isArray(projection.cases) && projection.cases.map((rawCase, caseIndex) => { const item = row(rawCase);
                    return <p key={caseIndex}>{String(item.caseId)} · {String(item.conditionalBatchAmount)} USD per declared batch, including {String(item.sourceDerivedEnergy)} USD source-derived energy and {String(item.enteredNonEnergy)} USD entered non-energy assumptions. Source {String(item.sourceReferenceId)} · binding {String(item.sourceBindingSHA256)} · {String(item.assumedKwh)} user-assumed kWh
                      {projection.status === 'per-user-assumed-output-kg' && <> · {String(item.comparisonAmount)} USD per user-assumed output kg ({String(item.assumedOutputKg)} kg)</>}.</p>; })}
                  <p>Conditional B−A · {String(projection.differenceBMinusA)} USD {projection.status === 'per-user-assumed-output-kg' ? 'per user-assumed output kg' : 'per declared batch'}.</p>
                </>}
              </section>; })}
          </section>}
          {comparisonRows.map((item, rowIndex) => <p key={rowIndex}>{String(item.variant)}: {String(item.status)}{item.differenceBMinusA === null ? ` · ${String(item.reason ?? 'No comparison')}` : ` · difference B−A ${String(item.differenceBMinusA)} ${String(comparison.currency)} on ${String(item.basis)}`}</p>)}
          <p>These are conditional comparisons of entered assumptions. Hypothetical pack procurement outlay is separate from consumed-material value; it is not added to the category sums. Actual consumption and manufacturing cost remain unknown.</p>
          <pre>{pretty(comparison)}</pre>
        </details>;
      })}
    </section>
  </section><Bi2Te3OutOfPlaneReferenceCard session={session} project={project} busy={busy} />
    <ZhouSnSeReferenceCard session={session} project={project} busy={busy} />
    <NguyenSnSeReferenceCard session={session} project={project} busy={busy} /></>;
}
