import policy from '../../solar-pipeline/sq-ideal-policy.json' with { type: 'json' };
import oracles from './sq-ideal-oracles.json' with { type: 'json' };
import { canonical } from '../../packages/imports/src/json.ts';
import { normalizeSpectrum } from '../../packages/spectra/src/series.ts';
import { calculateSLME, type SLMEScenario } from '../../packages/solar/src/slme.ts';
type Observe=(name:string,work:()=>void|Promise<void>)=>Promise<void>;
type Hash=(text:string)=>Promise<string>;
const profileSHA256='22350cef36df4437b203e23f92b322bd870bac800280211aa95dfe55b7a26177';
const h=6.62607015e-34,c=299792458,q=1.602176634e-19,k=1.380649e-23;
const absorberOrientation='theoretical opaque SQ absorber; no material claim',referenceOrientation='SQ blackbody normalized per total emitting area';
function assert(value:unknown):asserts value {if(!value)throw Object.assign(new Error(),{code:'SQ_IDEAL_ASSERTION'});}
function relative(a:number,b:number):number {assert(Number.isFinite(a)&&Number.isFinite(b)&&b>0);return Math.abs(a-b)/b;}
function scenario():SLMEScenario {return {schemaVersion:1,id:'scenario:published-SQ-ideal-one-point',version:'1',fundamentalGapEV:1.1,directAllowedGapEV:1.1,thicknessM:1e-6,temperatureK:300,
  absorptionOrientation:absorberOrientation,referenceOrientation,opticalModel:'ideal-double-pass-screening',subGapPolicy:'cutoff-below-direct-allowed',thermalBandEV:{min:.005,max:6}};}
async function fixture(hash:Hash,refined=false,wrongNormalization=false) {
  const count=refined?3999:2000, denominator=refined?400:200, firstNumerator=refined?2:1,factor=1.09e-5*(wrongNormalization?2:1);
  const referenceHash=await hash(canonical({profileSHA256,kind:'own-theoretical-Planck-irradiance',count,sourceTemperatureK:6000,solarFactor:factor}));
  const alpha=normalizeSpectrum({schemaVersion:1,id:'absorption:theoretical-opaque-SQ',quantity:'absorption',axis:'eV',wavelength:'vacuum',unit:'1/m',samples:[{x:.005,y:1e9},{x:10,y:1e9}],
    interpolation:{kind:'linear',maxGap:10},context:{orientation:absorberOrientation,temperatureK:300,collection:'not-applicable',subGap:'as-sampled-no-extension'},
    source:{id:'source:own-opaque-theoretical-SQ-alpha',version:'1',sha256:profileSHA256,origin:'synthetic-fixture'}});
  const reference=normalizeSpectrum({schemaVersion:1,id:'reference:own-theoretical-SQ-blackbody',quantity:'irradiance',axis:'eV',wavelength:'vacuum',unit:'W/(m2*eV)',
    samples:Array.from({length:count},(_,i)=>{const e=(i+firstNumerator)/denominator,energy=e*q;return{x:e,y:factor*2*Math.PI*energy**3*q/(h**3*c**2*Math.expm1(energy/(k*6000)))};}),
    interpolation:{kind:'linear',maxGap:refined?.003:.006},context:{orientation:referenceOrientation,temperatureK:6000,collection:'not-applicable',subGap:'not-applicable'},
    source:{id:'source:own-Planck-SQ-blackbody-no-acquired-data',version:'1',sha256:referenceHash,origin:'synthetic-fixture'}});
  return {alpha,reference,scenario:scenario()};
}
export async function calculateSQIdealCases(hash:Hash) {
  assert(await hash(canonical(policy))===profileSHA256 && oracles.policySHA256===profileSHA256);
  const coarse=await fixture(hash),refined=await fixture(hash,true),wrong=await fixture(hash,false,true);
  const a=calculateSLME(coarse.alpha,coarse.reference,coarse.scenario),b=calculateSLME(refined.alpha,refined.reference,refined.scenario),w=calculateSLME(wrong.alpha,wrong.reference,wrong.scenario);
  assert(a.status==='calculated-finite-band'&&b.status==='calculated-finite-band'&&w.status==='calculated-finite-band');
  return {coarse:a,refined:b,wrongSolarOnlyNormalization:w,coarseSource:coarse.reference,refinedSource:refined.reference};
}
export async function runSQIdealChecks(test:Observe,hash:Hash) {
  const result=await calculateSQIdealCases(hash),{coarse:a,refined:b,wrongSolarOnlyNormalization:w}=result;
  const tolerance=Number(policy.criteria.nativeRelativeDifferenceFromIndependentIdealMaximum), refinement=Number(policy.criteria.coarseVersusRefinedRelativeMaximum);
  await test('Fixed precomputation policy source conditions and numerical criteria are bound',async()=>{
    assert(await hash(canonical(policy))===profileSHA256&&oracles.precision===80&&policy.case.solarGeometricFactorFw==='0.0000218'&&policy.case.normalizedSolarFactor==='0.0000109');
    assert(tolerance===1e-4&&refinement===1e-4&&Number(policy.criteria.publishedAbsoluteCompatibilityMaximum)===.01);
  });
  await test('Actual spectral validators preserve theoretical source units finite bounds and sample caps',()=>{
    assert(result.coarseSource.quantity==='irradiance'&&result.coarseSource.unit==='W/(m2*eV)'&&result.coarseSource.axis==='eV');
    assert(result.coarseSource.samples.length===2000&&result.refinedSource.samples.length===3999&&result.refinedSource.samples.length<=4096);
    assert(result.coarseSource.samples[0].x===.005&&result.coarseSource.samples.at(-1)!.x===10);
    assert(result.coarseSource.source.origin==='synthetic-fixture'&&result.coarseSource.context.temperatureK===6000);
  });
  await test('Native coarse currents voltage power and efficiency agree with independent linear source integrals',()=>{
    const o=oracles.coarseLinearSource;
    for(const [value,expected] of [[a.incidentPowerWPerM2,o.pin],[a.shortCircuitAPerM2,o.jsc],[a.radiativeSaturationAPerM2,o.j0],[a.openCircuitV,o.voc],
      [a.maximumPower.voltageV,o.vmp],[a.maximumPower.currentAPerM2,o.jmp],[a.maximumPower.powerWPerM2,o.pmp],[a.efficiencyFraction,o.efficiency]] as const)assert(relative(value,Number(expected))<=tolerance);
  });
  await test('Coarse and refined native efficiencies meet the frozen independent ideal criterion',()=>{
    assert(relative(a.efficiencyFraction,Number(oracles.idealInfinite.efficiency))<=tolerance);
    assert(relative(b.efficiencyFraction,Number(oracles.idealInfinite.efficiency))<=tolerance);
  });
  await test('Declared source refinement meets the frozen coarse versus refined criterion',()=>{assert(relative(a.efficiencyFraction,b.efficiencyFraction)<=refinement);});
  await test('Single 1.1 eV point is compatible with the stated approximately 30 percent reference only',()=>{
    assert(Math.abs(a.efficiencyFraction-Number(policy.criteria.publishedStatedFraction))<=Number(policy.criteria.publishedAbsoluteCompatibilityMaximum));
    assert(policy.scope.singleGapOnly&&!policy.scope.globalMaximumProved&&!oracles.globalMaximumProved);
  });
  await test('Dividing all original area densities by two preserves voltage fill factor and efficiency',()=>{
    const projected=oracles.originalProjectedArea,normalized=oracles.idealInfinite;
    // The independent Decimal producer already checks its frozen 1e-70
    // normalization criterion. Last-place decimal text need not be identical.
    for(const key of ['voc','vmp','fillFactor','efficiency'] as const)assert(Number(projected[key])===Number(normalized[key]));
    assert(relative(a.shortCircuitAPerM2,Number(projected.jsc)/2)<=tolerance&&relative(a.radiativeSaturationAPerM2,Number(projected.j0)/2)<=tolerance&&relative(a.incidentPowerWPerM2,Number(projected.pin)/2)<=tolerance);
  });
  await test('Doubling only solar input is an independently detected wrong normalization',()=>{
    assert(relative(w.efficiencyFraction,Number(oracles.wrongSolarOnlyNormalization.efficiency))<=tolerance);
    assert(relative(w.efficiencyFraction,Number(oracles.idealInfinite.efficiency))>tolerance&&w.openCircuitV>a.openCircuitV);
    assert(relative(w.shortCircuitAPerM2,2*a.shortCircuitAPerM2)<=tolerance&&relative(w.radiativeSaturationAPerM2,a.radiativeSaturationAPerM2)<=tolerance);
  });
  await test('Full reference denominator retains positive power below the ideal gap',()=>{
    assert(Number(oracles.omissions.retainedBelowGapPowerWPerM2)>0&&a.referenceBand.min===.005&&a.referenceBand.max===10);
    assert(relative(a.incidentPowerWPerM2,Number(oracles.coarseLinearSource.pin))<=tolerance&&a.coverage.incidentReference==='full');
  });
  await test('Solar thermal and opacity omissions remain separate nonzero estimates',()=>{
    assert(Number(oracles.omissions.solarBelowBandWPerM2)>0&&Number(oracles.omissions.solarAboveBandWPerM2)>0&&Number(oracles.omissions.thermalAboveBandAPerM2)>0);
    assert(oracles.omissions.opacityUnabsorbedFraction.includes('E-869')&&Number(oracles.omissions.opacityUnabsorbedFraction)===0);
    assert(!a.thermalTruncation.infiniteBandEquivalent&&a.thermalTruncation.omittedTailBound===null&&a.experimentalUncertainty===null);
  });
  await test('Work exhaustion stays unknown and never passes a published reference comparison',async()=>{
    const f=await fixture(hash),limited=calculateSLME(f.alpha,f.reference,f.scenario,{maxEvaluations:1});
    assert(limited.status==='unknown'&&limited.efficiencyFraction===null&&limited.reason==='NUMERICAL_WORK_LIMIT');
  });
  await test('Benchmark results remain immutable finite software evidence without real material authority',()=>{
    assert(Object.isFrozen(a)&&Object.isFrozen(a.scenario)&&a.radiativeFraction===1&&a.publicAvailability==='unavailable');
    assert(!policy.scope.scientificAdmission&&!policy.scope.realMaterial&&a.scope==='finite-band-screening-only');
  });
  return {policySHA256:profileSHA256,criteria:policy.criteria,
    native:{coarse:{efficiency:a.efficiencyFraction,jsc:a.shortCircuitAPerM2,j0:a.radiativeSaturationAPerM2,pin:a.incidentPowerWPerM2,voc:a.openCircuitV,vmp:a.maximumPower.voltageV,pmp:a.maximumPower.powerWPerM2,work:a.work},
      refined:{efficiency:b.efficiencyFraction,pin:b.incidentPowerWPerM2,work:b.work},wrongNormalizationEfficiency:w.efficiencyFraction},
    independent:{ideal:oracles.idealInfinite,finiteContinuous:oracles.finiteContinuous,coarseLinearSource:oracles.coarseLinearSource,refinedLinearSource:oracles.refinedLinearSource},
    differences:{coarseVsIdealRelative:relative(a.efficiencyFraction,Number(oracles.idealInfinite.efficiency)),refinedVsIdealRelative:relative(b.efficiencyFraction,Number(oracles.idealInfinite.efficiency)),
      coarseVsRefinedRelative:relative(a.efficiencyFraction,b.efficiencyFraction),publishedAbsoluteFraction:Math.abs(a.efficiencyFraction-.30)},
    omissions:oracles.omissions,seriesWork:oracles.seriesWork,normalization:policy.areaNormalization,
    certifiedOverallError:false,experimentalUncertainty:null,globalMaximumProved:false,realMaterial:false,scientificAdmission:false,publicAvailability:'unavailable'};
}
