/** Illustrative caller limits for the pinned source fit, not material acceptance limits. */
export function createLithiumScreenExample(){
  return {schemaVersion:1,temperatureC:25,strain3:0.0001,field3VPerM:1000,frequencyHz:null,
    boundary:'axis3-other-strains-fields-zero',windows:{e33Cm2:{min:1.5,max:2},epsilon33FPerM:{min:2e-10,max:3e-10},
      displacementCm2:{min:0,max:0.001},reportedTanDelta:{min:0,max:0.001}},required:[],uncertaintyPolicy:'nominal-source-fit'};
}
