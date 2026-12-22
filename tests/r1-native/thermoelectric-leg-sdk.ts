import type { StudyContext, SynthesisPlanArguments, SynthesisPlanThermoelectricLegArguments } from '@crystal/sdk';

declare const context: StudyContext;
declare const legacy: SynthesisPlanArguments[0];
const request: SynthesisPlanThermoelectricLegArguments[0] = {
  ...legacy, product: { ...legacy.product, form: 'ceramic-body', intent: 'thermoelectric-leg' },
};
void context.synthesis.planThermoelectricLeg(request);
void context.synthesis.plan(legacy);
// @ts-expect-error The intent is mandatory on the new method.
void context.synthesis.planThermoelectricLeg({ ...request, product: { form: 'ceramic-body', acceptedMassKg: 1 } });
// @ts-expect-error The bounded method accepts ceramic-body specimens only.
void context.synthesis.planThermoelectricLeg({ ...request, product: { ...request.product, form: 'thin-film' } });
