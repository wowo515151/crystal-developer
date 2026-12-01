import type { Composition } from '../../contracts/generated/dtos.js';
import { inspectJson } from '../../contracts/src/json.ts';
import { immutable, normalizeComposition, type CompositionContracts } from './composition.ts';
import { invalid, type RationalArithmetic } from './rational.ts';
export type NativeSpeciesState = { readonly status: 'known'; readonly value: 'solid' | 'liquid' | 'gas' | 'aqueous' | 'solution' | 'other' } | { readonly status: 'unknown'; readonly reason: string };
export type NativeSpeciesCharge = { readonly status: 'known'; readonly value: string } | { readonly status: 'unknown'; readonly reason: string };
/** Native-only helper descriptor. No public wire/SDK schema or availability is declared by this interface. */
export interface NativeSpecies {
  readonly speciesId: string; readonly composition: Composition; readonly state: NativeSpeciesState; readonly charge: NativeSpeciesCharge;
  readonly phaseId?: string; readonly role?: 'material' | 'gas' | 'liquid' | 'solution' | 'reservoir';
}
function identifier(value: unknown): asserts value is string { if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(value)) invalid('Invalid native species/phase identity'); }
function object(value: unknown): Record<string, unknown> { if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('Native metadata object required'); return value as Record<string, unknown>; }
function keys(value: Record<string, unknown>, allowed: readonly string[]): void { if (Object.keys(value).some(key => !allowed.includes(key))) invalid('Unexpected native species metadata'); }
function unknown(value: Record<string, unknown>): void { keys(value, ['status', 'reason']); if (typeof value.reason !== 'string' || !value.reason.length || value.reason.length > 2048) invalid('Unknown species metadata requires a bounded reason'); }
export function normalizeNativeSpecies(value: unknown, contracts: CompositionContracts, arithmetic: RationalArithmetic): NativeSpecies {
  inspectJson(value, { maxBytes: 262_144, maxNodes: 10_000, maxDepth: 32 });
  const raw = object(value); keys(raw, ['speciesId', 'composition', 'state', 'charge', 'phaseId', 'role']); identifier(raw.speciesId);
  const composition = normalizeComposition(raw.composition, contracts, arithmetic), state = object(raw.state), charge = object(raw.charge);
  if (state.status === 'unknown') unknown(state);
  else if (state.status === 'known') { keys(state, ['status', 'value']); if (!['solid', 'liquid', 'gas', 'aqueous', 'solution', 'other'].includes(state.value as string)) invalid('Unknown species state'); }
  else invalid('Species state must be explicitly known or unknown');
  if (charge.status === 'unknown') unknown(charge);
  else if (charge.status === 'known') {
    keys(charge, ['status', 'value']);
    if (typeof charge.value !== 'string' || !/^(?:0|-?[1-9][0-9]{0,39})$/.test(charge.value)) invalid('Net species charge must be an explicit canonical signed integer string');
    arithmetic.signed(charge.value);
  } else invalid('Species charge must be explicitly known or unknown');
  if (raw.phaseId !== undefined) identifier(raw.phaseId);
  if (raw.role !== undefined && !['material', 'gas', 'liquid', 'solution', 'reservoir'].includes(raw.role as string)) invalid('Unknown species role');
  const result: NativeSpecies = { speciesId: raw.speciesId, composition, state: JSON.parse(JSON.stringify(state)) as NativeSpeciesState, charge: JSON.parse(JSON.stringify(charge)) as NativeSpeciesCharge,
    ...(raw.phaseId === undefined ? {} : { phaseId: raw.phaseId as string }), ...(raw.role === undefined ? {} : { role: raw.role as NativeSpecies['role'] }) };
  return immutable(result);
}
