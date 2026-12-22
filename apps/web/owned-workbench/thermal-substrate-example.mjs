/** Explicitly synthetic, editable demonstration only. Never a measured or reviewed material record. */
export function createSyntheticThermalSubstrateExample() {
  const subject={kind:'specimen',id:'fixture:substrate'};
  const common={temperature:{value:300,unit:'K'},direction:'z',tensorConvention:'Cartesian specimen axes',form:'dense plate'};
  const thermal={...common,contribution:'total',measurementMethod:'synthetic:thermal'};
  const electrical={...common,doping:'declared-undoped',carrierType:'declared-insulating',carrierConcentration:{value:0,unit:'1/m3'},
    measurementMethod:'synthetic:electrical',electricalBoundary:'declared DC field'};
  const record=(id,propertyId,unit,value,conditions)=>({id,subject:{...subject},propertyId,unit,conditions:structuredClone(conditions),
    method:{id:'fixture:method',version:'1'},value:{kind:'scalar',value:{status:'known',value}},
    uncertainty:{kind:'unknown',reasons:['Synthetic uncertainty unavailable']},
    provenance:{origin:'synthetic_fixture',extraction:'direct_record',review:'validated_schema',phaseMatch:'exact',sources:[],
      methodId:'fixture:method',methodVersion:'1',inputIds:[],limitations:['Synthetic declared input only']},
    applicability:{requiredConditions:[],limitations:['Synthetic fixture']}});
  return {schemaVersion:1,subject,conditions:structuredClone(common),
    thermal:{conditions:thermal,minimum:{value:15,unit:'W/(m*K)'},evidence:record('fixture:k','thermal_conductivity','W/(m*K)',20,thermal)},
    insulation:{conditions:electrical,maximum:{value:2e-8,unit:'S/m'},evidence:record('fixture:sigma','electrical_conductivity','S/cm',1e-10,electrical)},
    uncertaintyPolicy:'nominal',additionalRequiredGates:[],geometry:{subject:{...subject},form:'dense plate',direction:'z',
      thickness:{value:2,unit:'cm'},area:{value:200,unit:'cm2'}}};
}
