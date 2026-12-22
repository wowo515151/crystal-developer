/** Illustrative phase-level synthetic absorption evidence and caller limits. No measured absorption is asserted. */
export function createSapphireAbsorptionExample(){
  const subject={kind:'phase',id:'phase:synthetic-alpha-Al2O3'};
  const source={id:'fixture:optical-source',url:'https://example.invalid/optical-fixture',originalRecord:'Authored synthetic absorption',
    snapshotVersion:'1',snapshotHash:'0'.repeat(64),license:'CC0-1.0',retrievedAt:'2026-12-22T00:00:00Z'};
  const evidence=(wavelengthNm,mode,value)=>{
    const conditions={temperature:{value:20,unit:'degC'},frequency:{value:299792458/(wavelengthNm*1e-9),unit:'Hz'},
      direction:mode==='ordinary'?'electric-perpendicular-to-c':'electric-parallel-to-c',
      tensorConvention:'principal-electric; propagation-perpendicular-to-c',form:'synthetic-sapphire',measurementMethod:'synthetic:absorption'};
    const record={id:'fixture:alpha:'+mode+':'+wavelengthNm,subject:{...subject},propertyId:'optical_absorption_coefficient',unit:'1/cm',conditions,
      method:{id:source.id,version:'1'},value:{kind:'scalar',value:{status:'known',value}},
      uncertainty:{kind:'unknown',reasons:['Synthetic uncertainty unavailable']},
      provenance:{origin:'synthetic_fixture',extraction:'direct_record',review:'validated_schema',phaseMatch:'exact',sources:[{...source}],
        methodId:source.id,methodVersion:'1',inputIds:[],limitations:['Synthetic fixture only']},
      applicability:{requiredConditions:[],limitations:['Synthetic fixture only']}};
    return {convention:'napierian-intensity',record};
  };
  return {schemaVersion:1,temperatureC:20,geometry:'propagation-perpendicular-to-c',
    samples:[405,589.3].map(wavelengthNm=>({wavelengthNm,ordinary:evidence(wavelengthNm,'ordinary',0.005),
      extraordinary:evidence(wavelengthNm,'extraordinary',0.008)})),
    windows:{ordinary:{min:1.75,max:1.80},extraordinary:{min:1.74,max:1.79},birefringence:{min:0.007,max:0.010}},
    maxAbsorption:{ordinary:{value:1,unit:'1/m'},extraordinary:{value:1,unit:'1/m'}},uncertaintyPolicy:'nominal',required:[]};
}
