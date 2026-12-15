export interface MgoCalcinationObservation {
  readonly id: string;
  readonly source: Readonly<{
    readonly title: string;
    readonly authors: string;
    readonly journal: string;
    readonly publication: string;
    readonly doi: string;
    readonly articleURL: string;
    readonly fullTextURL: string;
    readonly license: string;
    readonly licenseURL: string;
    readonly attributionNotice: string;
  }>;
  readonly locator: Readonly<{ readonly section: string; readonly printedPage: string; readonly pdfPage: string }>;
  readonly calcination: Readonly<{
    readonly scope: string;
    readonly inputMaterial: string;
    readonly inputQuantity: string;
    readonly inputUnit: string;
    readonly inputActiveAssayFraction: null;
    readonly operation: string;
    readonly duration: string;
    readonly reportedTemperatureRange: string;
    readonly temperatureRangeMeaning: string;
    readonly productMaterial: string;
    readonly productQuantity: string;
    readonly productUnit: string;
    readonly productPhaseLabel: string;
    readonly productPhaseMethod: null;
    readonly productForm: null;
    readonly calciumObservation: Readonly<{ readonly element: string; readonly quantity: string; readonly unit: string; readonly method: string; readonly scope: string }>;
    readonly reportedTheoreticalComparison: Readonly<{ readonly value: string; readonly unit: string; readonly sourceLabel: string; readonly status: string }>;
    readonly precedingHydroxideBatch: Readonly<{ readonly quantity: string; readonly unit: string; readonly linkageToCalcinationCharge: null }>;
    readonly fullRouteInputMass: null;
    readonly acceptedProductMass: null;
    readonly productGrade: null;
    readonly measurementUncertainty: null;
    readonly energy: null;
    readonly cost: null;
    readonly physicalSpecimenId: null;
    readonly structureJoin: null;
  }>;
  readonly unknowns: readonly string[];
}

export const mgoCalcinationObservation: MgoCalcinationObservation;
