import { admitLaspAM0SourceReference, laspAM0SourceIdentity, laspAM0SourcePins } from '../../packages/solar/src/lasp-am0-reference.ts';
import { calculateReferencedSLME, type ReferencedSLMEScenario } from '../../packages/solar/src/referenced-slme.ts';
import { normalizeSpectrum } from '../../packages/spectra/src/series.ts';
import { hcEVNm } from '../../packages/spectra/src/constants.ts';
import { canonical } from '../../packages/imports/src/json.ts';
import type { SolarHashText } from '../../packages/solar/src/illumination.ts';
type Observe = (name: string, work: () => void | Promise<void>) => Promise<void>;
function assert(value: unknown): asserts value { if (!value) throw Object.assign(new Error(), { code: 'AM0_REFERENCE_ASSERTION' }); }
async function rejects(work: () => unknown): Promise<void> { let caught=false;try {await work();}catch{caught=true;}assert(caught); }
export const controlledAM0ReceiptSHA256='cad52af3f194c0251a9c87fa6c3c1a5bf5c8f0f54a271adacfdd647373473004';
const orientation='synthetic scalar constant absorption; no real material claim';
interface UpstreamCase { thicknessM:number; directAllowedGapEV:number; fundamentalGapEV:number; temperatureK:number; upstreamValue:number; reviewedScale:'percent'; fractionEquivalent:number }
interface Receipt { schema:number; state:string; scientificAdmission:false; stockG173Parity:false; workflowRunId:string; sourceCommit:string; policySHA256:string;
  sourceHashes:Record<string,string>;
  execution: {state:string; cases:UpstreamCase[]; fullSourceSimpsonPowerWPerM2:number; fullSourceLinearCentrePowerWPerM2:number; completedCases:number;
    illuminationLoaderCalls:number; sourcePoints:number; algorithmExecuted:true; scientificAdmission:false; publishedCaseValidation:false; stockG173Parity:false} }
export async function readControlledAM0Receipt(text:string, hash:SolarHashText):Promise<Receipt> {
  assert(typeof text==='string' && text.length<=32768 && !text.includes('\r') && await hash(text)===controlledAM0ReceiptSHA256);
  const receipt=JSON.parse(text) as Receipt;
  assert(receipt.schema===1 && receipt.state==='completed-controlled-execution-diagnostic-only' && receipt.workflowRunId==='46700365874' && receipt.sourceCommit==='8ee45109b2c9cd4d1e61f75a0bb915d5a270d5e3');
  assert(!receipt.scientificAdmission && !receipt.stockG173Parity && receipt.policySHA256==='c2f3186bc158a55b38d063e1d8a544f841652437fa61667c5cdd899621056d99');
  const execution=receipt.execution;
  assert(execution.state==='completed-controlled-AM0-four-synthetic-cases' && execution.completedCases===4 && execution.illuminationLoaderCalls===4 && execution.sourcePoints===199885 && execution.algorithmExecuted);
  assert(!execution.scientificAdmission && !execution.publishedCaseValidation && !execution.stockG173Parity);
  assert(Array.isArray(execution.cases) && execution.cases.length===4);
  for(const [i,row] of execution.cases.entries()) {
    assert(row.thicknessM===(i<2?5e-7:2e-6) && row.directAllowedGapEV===(i%2?1.2:1) && row.fundamentalGapEV===1 && row.temperatureK===300);
    assert(row.reviewedScale==='percent' && Number.isFinite(row.upstreamValue) && row.upstreamValue>0 && row.upstreamValue<100 && row.fractionEquivalent===row.upstreamValue/100);
  }
  assert(execution.fullSourceSimpsonPowerWPerM2===1360.4163432495384 && execution.fullSourceLinearCentrePowerWPerM2===1361.489160919811);
  return receipt;
}
export function referenceScenario(row:UpstreamCase,index:number):ReferencedSLMEScenario {return {schemaVersion:2,id:'scenario:controlled-am0-reference-'+index,version:'1',
  fundamentalGapEV:row.fundamentalGapEV,directAllowedGapEV:row.directAllowedGapEV,thicknessM:row.thicknessM,temperatureK:row.temperatureK,
  absorptionOrientation:orientation,opticalModel:'ideal-double-pass-screening',subGapPolicy:'cutoff-below-direct-allowed',thermalUpperEV:6};}
function absorption(hash:string,shortUV=false) {return normalizeSpectrum({schemaVersion:1,id:'alpha:controlled-synthetic-constant',quantity:'absorption',axis:'eV',wavelength:'vacuum',unit:'1/m',
  samples:shortUV?[{x:1,y:1e6},{x:3,y:1e6}]:Array.from({length:4000},(_,i)=>({x:(i+1)/200,y:1e6})),
  interpolation:{kind:'linear',maxGap:shortUV?2:.006},context:{orientation,temperatureK:300,collection:'not-applicable',subGap:'as-sampled-no-extension'},
  source:{id:'source:synthetic-constant-absorption-no-material',version:'1',sha256:hash,origin:'synthetic-fixture'}});}
export async function runAM0ReferenceChecks(bundle:string, receiptText:string, policyText:string, hash:SolarHashText, test:Observe) {
  const native=await admitLaspAM0SourceReference(bundle,hash), ref=native.authority.reference(native.token), receipt=await readControlledAM0Receipt(receiptText,hash);
  await test('Adopted exact source bytes issue only an immutable AM0 source reference',()=>{
    assert(bundle.length===laspAM0SourceIdentity.bundleBytes && !bundle.includes('\r') && ref.bundleSHA256===laspAM0SourcePins.bundleSHA256);
    assert(ref.scope==='source-reference' && !ref.scientificAdmission && !ref.slmeValidated && Object.isFrozen(ref));
  });
  await test('Full centre supported reference power and uncertainty stay distinct from active samples',()=>{
    assert(ref.fullReferencePowerWPerM2===1361.4891609198107 && ref.fullReferencePowerDecimal==='1361.48916091981076061627412310');
    assert(ref.fullReferenceSupportNm[0]===115.5 && ref.fullReferenceSupportNm[1]===199999.5 && ref.activeSpectrum.samples.length===2366);
    assert(ref.uncertaintyOfFullPower===null && ref.sourceUncertaintyMeaning==='source-ordinate-no-probability-or-independence-model');
  });
  await test('Changed bytes and caller denominator cannot modify the adopted reference',async()=>{
    await rejects(()=>admitLaspAM0SourceReference(bundle+'\n',hash));
    const changed=JSON.parse(bundle) as {fullReference:{powerWPerM2:number}};changed.fullReference.powerWPerM2=1;
    await rejects(()=>admitLaspAM0SourceReference(JSON.stringify(changed),hash));
  });
  await test('Copied and other authority tokens cannot grant reference access',async()=>{
    await rejects(()=>native.authority.reference({...native.token}));const other=await admitLaspAM0SourceReference(bundle,hash);await rejects(()=>other.authority.reference(native.token));
  });
  await test('Fixed active source retains its explicit minimum gap and cutoff policy',()=>{
    assert(native.authority.forGaps(native.token,{fundamentalGapEV:.5,directAllowedGapEV:.5,subGapPolicy:'cutoff-below-direct-allowed'}).status==='known');
    assert(native.authority.forGaps(native.token,{fundamentalGapEV:.49,directAllowedGapEV:1,subGapPolicy:'cutoff-below-direct-allowed'}).status==='unknown');
    assert(ref.activeSpectrum.samples[0].x===115.5 && ref.activeSpectrum.samples.at(-1)!.x>2479.68 && hcEVNm/ref.activeSpectrum.samples[0].x<11);
  });
  await test('Comparator receipt bytes run source and exact four input conditions remain bound',async()=>{
    await rejects(()=>readControlledAM0Receipt(receiptText+' ',hash));
    const policy=JSON.parse(policyText) as {cases:{absorptionInverseM:number;temperatureK:number;fundamentalGapEV:number;directAllowedGapEV:number[];thicknessM:number[];
      inverseCentimetres:boolean;cutOffBelowDirectAllowedGap:boolean;plot:boolean;energyGrid:{count:number;firstEV:number;stepEV:number;lastEV:number}}};
    assert(await hash(policyText)==='87ce12235d4774fabeea6736254ea7f7b89e00c8ad865c6c5135d347e34bd86a');
    assert(receipt.sourceHashes['solar-pipeline/controlled-am0-execution-pins.json']==='87ce12235d4774fabeea6736254ea7f7b89e00c8ad865c6c5135d347e34bd86a' && policy.cases.absorptionInverseM===1e6);
    assert(JSON.stringify(policy.cases.energyGrid)===JSON.stringify({count:4000,firstEV:.005,stepEV:.005,lastEV:20}));
    assert(policy.cases.temperatureK===300 && policy.cases.fundamentalGapEV===1 && JSON.stringify(policy.cases.directAllowedGapEV)==='[1,1.2]' && JSON.stringify(policy.cases.thicknessM)==='[5e-7,0.000002]');
    assert(policy.cases.inverseCentimetres===false && policy.cases.cutOffBelowDirectAllowedGap===true && policy.cases.plot===false);
    assert(receipt.execution.cases.length===4);
  });
  await test('Missing absorption ultraviolet support stays unknown despite approved incident power',async()=>{
    const alpha=absorption(await hash('synthetic-constant-absorption-1e6-m-inverse'),true), result=calculateReferencedSLME(native.authority,native.token,alpha,referenceScenario(receipt.execution.cases[0],0));
    assert(result.status==='unknown' && result.reason==='OUTSIDE_COVERAGE' && result.component==='absorption-solar');
  });
  await test('Comparator Simpson and exact centre linear denominators are explicitly different methods',()=>{
    assert(receipt.execution.fullSourceSimpsonPowerWPerM2!==ref.fullReferencePowerWPerM2);
    assert(receipt.execution.fullSourceLinearCentrePowerWPerM2===1361.489160919811);
  });
}
/** Recompute with the existing kernel; observations have no scientific pass threshold. */
export async function calculateAM0Comparison(bundle:string, receiptText:string, hash:SolarHashText) {
  const {authority,token}=await admitLaspAM0SourceReference(bundle,hash), ref=authority.reference(token), receipt=await readControlledAM0Receipt(receiptText,hash);
  const alphaHash=await hash(canonical({profile:'synthetic-constant-alpha-m-inverse',value:1e6,count:4000,firstEV:.005,stepEV:.005,lastEV:20,temperatureK:300,orientation})), alpha=absorption(alphaHash);
  const rows=receipt.execution.cases.map((upstream,index)=>{
    const scenario=referenceScenario(upstream,index), result=calculateReferencedSLME(authority,token,alpha,scenario);assert(result.status==='calculated-reference-screening');
    const eta=result.efficiencyFractionFiniteEstimate, u=upstream.fractionEquivalent, upstreamPower=receipt.execution.fullSourceSimpsonPowerWPerM2,
      etaAtUpstreamDenominator=result.finiteMaximumPower.powerEstimateWPerM2/upstreamPower,
      signed=eta-u, denominatorOnly=eta-etaAtUpstreamDenominator, residual=etaAtUpstreamDenominator-u;
    return {id:scenario.id,parameters:{fundamentalGapEV:scenario.fundamentalGapEV,directAllowedGapEV:scenario.directAllowedGapEV,thicknessM:scenario.thicknessM,temperatureK:scenario.temperatureK},
      nativeFraction:eta,upstreamFraction:u,upstreamPercent:upstream.upstreamValue,signedFractionDifference:signed,absoluteFractionDifference:Math.abs(signed),absoluteRelativeDifference:Math.abs(signed)/u,
      nativeMaximumPowerWPerM2:result.finiteMaximumPower.powerEstimateWPerM2,upstreamMaximumPowerInferredWPerM2:u*upstreamPower,
      nativeFractionUsingUpstreamDenominator:etaAtUpstreamDenominator,denominatorOnlyCounterfactualEffect:denominatorOnly,residualOtherMethodEffect:residual,
      additiveDecompositionRoundingResidual:signed-denominatorOnly-residual,
      nativeCurrentAPerM2:result.shortCircuitCurrentAPerM2,nativeFiniteRadiativeCurrentAPerM2:result.finiteRadiativeCurrentAPerM2,
      nativeMaximumPowerVoltageV:result.finiteMaximumPower.voltageEstimateV,nativeRadiativeFraction:result.radiativeFractionEstimate,
      thermalTailUpperAPerM2:result.thermalOmission.radiativeTail.upperCurrentDensityAm2,conditionalEfficiencyRange:result.thermalOmission.conditionalEfficiencyRange,
      numericalPolicy:result.numericalPolicy,work:result.work,solarBandEV:result.solarBandEV,thermalBandEV:result.thermalBandEV,
      finiteQuadratureCertified:false,scientificAdmission:false,slmeValidated:false,publishedCaseValidation:false};
  });
  const rank=(key:'nativeFraction'|'upstreamFraction')=>[...rows].sort((a,b)=>b[key]-a[key]||a.id.localeCompare(b.id)).map(row=>row.id);
  const nativeOrder=rank('nativeFraction'),upstreamOrder=rank('upstreamFraction');
  return {rows,rankings:{nativeDescending:nativeOrder,upstreamDescending:upstreamOrder,orderingAgrees:JSON.stringify(nativeOrder)===JSON.stringify(upstreamOrder),tieRule:'exact numerical equality then stable case ID; no tolerance preference'},
    illumination:{bundleSHA256:ref.bundleSHA256,sourceSHA256:ref.sourceSHA256,rightsSHA256:ref.rightsSHA256,policySHA256:ref.policySHA256,
      nativeFullLinearCentrePowerWPerM2:ref.fullReferencePowerWPerM2,upstreamFullSimpsonPowerWPerM2:receipt.execution.fullSourceSimpsonPowerWPerM2,
      upstreamLinearCentreDiagnosticPowerWPerM2:receipt.execution.fullSourceLinearCentrePowerWPerM2,
      signedFullPowerDifferenceWPerM2:ref.fullReferencePowerWPerM2-receipt.execution.fullSourceSimpsonPowerWPerM2,uncertaintyPropagated:false},
    absorption:{sourceSHA256:alphaHash,synthetic:true,coefficientInverseM:1e6,energyGrid:{count:4000,firstEV:.005,stepEV:.005,lastEV:20}},
    scientificAgreementThreshold:null,scientificAdmission:false,slmeValidated:false,publishedCaseValidation:false,stockG173Parity:false};
}
