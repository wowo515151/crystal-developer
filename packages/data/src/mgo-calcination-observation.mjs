/**
 * Standalone, source-attributed calcination-stage observation. It is not a
 * registered process route and is deliberately not wired to scenario inputs.
 */
const source = Object.freeze({
  title: 'Utilization of Serpentinite Waste for the Production of Magnesium Compounds',
  authors: 'Auyeshov A.P., Arynov K.T., Yeskibayeva Ch.Z., Dzholdasova E.M., Botabayev N.E., Mishra B.M., Kolesnikov A.S.',
  journal: 'Construction Materials and Products',
  publication: '2025; 8(5):8',
  doi: '10.58224/2618-7183-2025-8-5-8',
  articleURL: 'https://bstu-journals.ru/en/archives/12688',
  fullTextURL: 'https://bstu-journals.ru/wp-content/uploads/2025/11/8_aueshov.pdf#page=11',
  license: 'CC BY 3.0',
  licenseURL: 'https://creativecommons.org/licenses/by/3.0/',
  attributionNotice: 'Source: Auyeshov et al., Construction Materials and Products (2025), DOI 10.58224/2618-7183-2025-8-5-8, §3.4, printed p. 11. This concise factual record is adapted; the source authors do not endorse it.',
});

const calcination = Object.freeze({
  scope: 'calcination stage only; source route context is serpentinite waste from chrysotile beneficiation',
  inputMaterial: 'magnesium hydroxide, Mg(OH)2',
  inputQuantity: '20',
  inputUnit: 'g',
  inputActiveAssayFraction: null,
  operation: 'high-temperature calcination in a muffle furnace under a programmed regime',
  duration: '3–5 h',
  reportedTemperatureRange: '20–1100 °C',
  temperatureRangeMeaning: 'source-reported range for the thermal-decomposition process; not a selected calcination setpoint',
  productMaterial: 'magnesium oxide, MgO',
  productQuantity: '13.6',
  productUnit: 'g',
  productPhaseLabel: 'periclase (authors’ terminology)',
  productPhaseMethod: null,
  productForm: null,
  calciumObservation: Object.freeze({ element: 'Ca', quantity: '0.0187', unit: '%', method: 'ICP-MS', scope: 'reported calcium impurity only; not a complete chemical assay or phase determination' }),
  reportedTheoreticalComparison: Object.freeze({ value: '98.6', unit: '%', sourceLabel: 'of theoretical value', status: 'source-reported; not independently verified and not treated as accepted recovery/yield' }),
  precedingHydroxideBatch: Object.freeze({ quantity: '23.09', unit: 'g', linkageToCalcinationCharge: null }),
  fullRouteInputMass: null,
  acceptedProductMass: null,
  productGrade: null,
  measurementUncertainty: null,
  energy: null,
  cost: null,
  physicalSpecimenId: null,
  structureJoin: null,
});

export const mgoCalcinationObservation = Object.freeze({
  id: 'literature-observation:mgo:auyeshov-2025:calcination-stage',
  source,
  locator: Object.freeze({ section: '§3.4 Production of Magnesium Hydroxide and Magnesium Oxide', printedPage: '11', pdfPage: '11' }),
  calcination,
  unknowns: Object.freeze([
    'Whether the 20 g calcination charge is an aliquot of the separately reported 23.09 g precipitate is not stated.',
    'Active assay fraction of the gross Mg(OH)2 calcination charge is not reported.',
    'The excerpt gives a 20–1100 °C process range but no selected setpoint or complete temperature profile.',
    'Product form, accepted cut, grade, mass uncertainty, replicate count, and handling recovery are not reported.',
    'The reported calcium result is not a complete purity assay; ICP-MS does not establish a crystalline phase.',
    'Full-route mass balance, accepted output, energy, cost, and scale applicability remain unknown.',
    'No physical specimen or computed-structure identity is joined to this source observation.',
  ]),
});
