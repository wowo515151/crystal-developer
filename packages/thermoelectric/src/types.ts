import type { Quantity } from '../../core/src/properties.ts';
import type { SpectralSource } from '../../spectra/src/series.ts';
export type TransportQuantity='seebeck'|'conductivity'|'resistivity'|'kappa-total'|'kappa-electronic'|'kappa-lattice';
export interface SourceSpecimenIdentity {readonly source:SpectralSource;readonly paperId:string;readonly specimenId:string}
export interface TransportContext {
  readonly direction:string|null;readonly tensorConvention:string|null;readonly carrierType:'n'|'p'|'intrinsic'|'mixed'|null;
  readonly carrierConcentration:Quantity|null;readonly dopingModel:string|null;readonly form:string|null;readonly measurementBasis:string|null;
}
export interface RelaxationTreatment {readonly kind:'measured'|'assumed-tau'|'not-applicable'|'unknown';readonly tauSeconds:number|null;readonly modelId:string|null}
export type TransportUncertainty={readonly kind:'unknown'}|{readonly kind:'reported';readonly minus:number;readonly plus:number;readonly unit:string};
export interface TransportCurveInput {
  readonly schemaVersion:1;readonly id:string;readonly quantity:TransportQuantity;readonly unit:string;readonly temperatureUnit:string;
  readonly identity:SourceSpecimenIdentity;readonly context:TransportContext;readonly method:{readonly id:string;readonly version:string};
  readonly relaxation:RelaxationTreatment;readonly electricalBoundary:'open-circuit'|'zero-field'|null;readonly interpolation:'none';
  readonly uncertainty:TransportUncertainty;readonly samples:readonly{readonly temperature:number;readonly value:number|null}[];
}
export interface CanonicalTransportCurve extends Omit<TransportCurveInput,'temperatureUnit'|'samples'> {
  readonly temperatureUnit:'K';readonly samples:readonly{readonly temperatureK:number;readonly value:number|null;readonly inputValue:number|null;readonly sourceIndex:number}[];
  readonly normalization:{readonly inputQuantity:TransportQuantity;readonly inputUnit:string;readonly inputTemperatureUnit:string;readonly curveSHA256:string;readonly approvalScope:TransportApproval['scope']};
}
export interface TransportCurveToken {readonly kind:'native-thermoelectric-curve'}
export interface TransportApproval {readonly curveSHA256:string;readonly scope:'synthetic-fixture'|'source-reference'}
