import * as validators from '../../packages/contracts/generated/validators.mjs';
import Fraction from 'fraction.js';
import { RationalArithmetic } from '../../packages/core/src/rational.ts';
import elements from '../../packages/contracts/schemas/v1/Element.schema.json';
import type { CompositionContracts } from '../../packages/core/src/composition.ts';
import { runNativeRbfFeatureChecks, runNativeRbfParityChecks, runNativeRbfPureChecks, type OracleFixtures, type Tolerances } from './deployment.test.ts';

declare global { interface Window { runNativeRbfFixture(data: OracleFixtures, tolerances: Tolerances): Promise<{ groups: number; checks: string[]; scope: string }> } }
window.runNativeRbfFixture = async (data, tolerances) => {
  const hash = async (text: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(n => n.toString(16).padStart(2, '0')).join('');
  const services = { contracts: { ...validators, elements: elements.enum as CompositionContracts['elements'] }, createArithmetic: () => new RationalArithmetic(Fraction) };
  const checks: string[] = [], test = async (name: string, work: () => void | Promise<void>) => { await work(); checks.push(name); };
  await runNativeRbfPureChecks(hash, test); await runNativeRbfParityChecks(data, tolerances, test); await runNativeRbfFeatureChecks(hash, services, data, tolerances, test);
  return { groups: checks.length, checks, scope: 'synthetic-native-deployment-only-no-scientific-admission' };
};
