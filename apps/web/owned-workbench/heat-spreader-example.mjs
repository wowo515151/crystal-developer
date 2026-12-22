import { createSyntheticThermalSubstrateExample } from './thermal-substrate-example.mjs';
/** Synthetic contract example only. No actual material measurements are asserted. */
export function createSyntheticHeatSpreaderExample() {
  const thermal=createSyntheticThermalSubstrateExample();
  const source={id:'fixture:expansion-source',url:'https://example.invalid/expansion-fixture',originalRecord:'Authored synthetic coefficients',
    snapshotVersion:'1',snapshotHash:'0'.repeat(64),license:'CC0-1.0',retrievedAt:'2026-12-22T00:00:00Z'};
  const metric=(subject,form,value)=> {
    const conditions={temperature:{value:300,unit:'K'},direction:'z',tensorConvention:'Cartesian specimen axes',form,measurementMethod:'synthetic:expansion'};
    const evidence={id:'fixture:alpha:'+subject.id,subject:{...subject},propertyId:'linear_thermal_expansion',unit:'1/K',
      conditions:structuredClone(conditions),method:{id:source.id,version:'1'},value:{kind:'scalar',value:{status:'known',value}},
      uncertainty:{kind:'unknown',reasons:['Synthetic uncertainty unavailable']},
      provenance:{origin:'synthetic_fixture',extraction:'direct_record',review:'validated_schema',phaseMatch:'exact',sources:[{...source}],
        methodId:source.id,methodVersion:'1',inputIds:[],limitations:['Synthetic example only']},
      applicability:{requiredConditions:[],limitations:['Synthetic example only']}};
    return {subject:{...subject},conditions,evidence};
  };
  return {schemaVersion:1,thermal,expansion:{substrate:metric(thermal.subject,thermal.conditions.form,4e-6),
    interface:metric({kind:'specimen',id:'fixture:interface'},'declared interface',6e-6),maxMismatch:{value:3e-6,unit:'1/K'}}};
}
