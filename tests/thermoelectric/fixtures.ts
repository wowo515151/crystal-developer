/** Fixed before numeric comparisons. Synthetic nominal SI arithmetic only. */
export const arithmeticTolerance=1e-12;
export const handCases=Object.freeze([
  {id:'signed-base',seebeckVPerK:'-0.0002',sigmaSPerM:'100000',temperatureK:'500',kappaWPerMK:'2',powerFactor:'0.004',zt:'1'},
  {id:'second',seebeckVPerK:'0.00015',sigmaSPerM:'80000',temperatureK:'500',kappaWPerMK:'2',powerFactor:'0.0018',zt:'0.45'},
  {id:'components',seebeckVPerK:'0.00018',sigmaSPerM:'100000',temperatureK:'500',kappaWPerMK:'2',powerFactor:'0.00324',zt:'0.81'},
  {id:'conditional-tau',seebeckVPerK:'0.00018',sigmaSPerM:'50000',temperatureK:'500',kappaWPerMK:'1.75',powerFactor:'0.00162',ztFraction:'81/175'},
]);
export function fixture(quantity:'seebeck'|'conductivity'|'resistivity'|'kappa-total'|'kappa-electronic'|'kappa-lattice',id:string=quantity) {
  return {schemaVersion:1,id:'curve:'+id,quantity,unit:quantity==='seebeck'?'uV/K':quantity==='conductivity'?'S/cm':quantity==='resistivity'?'mOhm cm':'W/(m*K)',temperatureUnit:'K',
    identity:{source:{id:'source:synthetic-TE',version:'1',sha256:'a'.repeat(64),origin:'synthetic-fixture'},paperId:'paper:synthetic',specimenId:'specimen:synthetic-A'},
    context:{direction:'longitudinal',tensorConvention:'named-scalar-no-tensor-multiplication',carrierType:'n',carrierConcentration:{value:1e25,unit:'1/m3'},dopingModel:null,form:'dense-bulk',measurementBasis:'fixture:matched-condition-assessment'},
    method:{id:quantity==='seebeck'||quantity==='conductivity'||quantity==='resistivity'?'method:electrical-fixture':'method:thermal-fixture',version:'1'},
    relaxation:{kind:'measured',tauSeconds:null,modelId:null},electricalBoundary:quantity==='kappa-total'?'open-circuit':null,
    interpolation:'none',uncertainty:{kind:'unknown'},samples:[{temperature:300,value:quantity==='seebeck'?-180:quantity==='conductivity'?900:quantity==='resistivity'?12:2},{temperature:500,value:quantity==='seebeck'?-200:quantity==='conductivity'?1000:quantity==='resistivity'?10:quantity==='kappa-electronic'?.5:quantity==='kappa-lattice'?1.5:2}]};
}
