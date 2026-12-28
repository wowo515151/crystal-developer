import { canonical } from '../../../packages/imports/src/json.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';

const h=n=>String(n).padStart(64,'0');
function fixedModel(candidateId,phaseId,inputNumber){
  const inputSHA256=h(inputNumber),orientation='isotropic-polycrystal',thicknessM=1e-6;
  const binding={candidateId,phaseId,inputSHA256,temperatureK:303,orientation,spectrumSHA256:h(2),methodSHA256:h(3)};
  const partitions=Object.fromEntries(['training','selection','calibration','evaluation'].map((name,index)=>
    [name,{count:2,sha256:h(30+index)}]));
  const performance={status:'supported',reason:null,unit:'1',value:candidateId.endsWith('A')?.2:.21,
    interval:{lower:.1,upper:.24},scope:'independently-observed',inputSubjectKind:'structure',inputSHA256,
    geometry:'hypothetical_unrelaxed',context:{spectrumSHA256:h(2),averaging:orientation,direction:orientation},
    conditions:{temperatureK:303,thicknessM},modelId:'synthetic-model',modelVersion:'v1',methodId:'illustrative-method',
    methodVersion:'v1',outputId:'illustrative-response',target:'illustrative screening response',modelSHA256:h(5),
    coefficientsSHA256:h(6),featuresSHA256:h(7),vectorSHA256:h(8),contextSHA256:h(9),predictionSHA256:h(10),
    validationReceiptSHA256:h(11),calibrationSHA256:h(12),datasetSHA256s:[h(13)],datasetRightsSHA256s:[h(14)],
    rights:{noticeSHA256:h(15),data:'permitted',coefficients:'permitted',descriptors:'permitted',references:'permitted'}};
  return {recordId:'synthetic-'+candidateId,route:'fixed-model',binding,
    reference:{source:{id:'synthetic-reference',version:'v1',origin:'synthetic-fixture',sha256:h(2)},axis:'nm',unit:'W/(m2*nm)',
      min:400,max:800,orientation:'normal',quantity:'irradiance',wavelength:'vacuum'},thicknessM,
    split:{sha256:h(16),grouping:['chemistry','prototype','near-duplicate'],partitions},
    result:{schemaVersion:1,candidateId,inputSHA256,status:'partial',outputs:{performance}}};
}

/** Offline, rights-safe synthetic observations. They carry no application receipt or admission authority. */
export async function createSyntheticAbsorberComparisonEvidence(){
  const records=[fixedModel('synthetic-A','synthetic-phase-A',21),fixedModel('synthetic-B','synthetic-phase-B',22)];
  const retention=await Promise.all(records.map(async record=>({recordId:record.recordId,
    sha256:await sha256Text(canonical(record)),review:'held-out-model',
    reviewSHA256:h(20),rightsReceiptSHA256:h(21)})));
  const inventory={records,retention};
  return {inventory,receipts:[],pin:{kind:'first-party-synthetic-fixture',version:1,
    inventorySHA256:await sha256Text(canonical(inventory)),receiptsSHA256:await sha256Text(canonical([])),receiptCount:0},
    illustrativeOnly:true};
}
