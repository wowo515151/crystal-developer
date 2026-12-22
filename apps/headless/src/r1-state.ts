import type {
  CatalogRef,
  CollectionRef,
  InputSnapshot,
  JsonRecord,
  JsonValue,
  MaterialRow,
  Provenance,
  ScenarioRef
} from '../../../packages/contracts/generated/dtos.js';
import * as validators from '../../../packages/contracts/generated/validators.mjs';
import { isContractResourceLimit } from '../../../packages/contracts/src/validation-fault.ts';
import registry from '../../../packages/contracts/registry.json' with {
  type: 'json'
};
import {
  inspectJson
} from '../../../packages/contracts/src/json.ts';
import {
  RunHandleRegistry,
  BridgeFault,
  type StandaloneValidator
} from '../../../packages/runner/src/bridge.ts';
import type {
  RunArtifacts
} from '../../../packages/artifacts/src/store.ts';
import type {
  NativeCatalogue
} from '../../../packages/data/src/catalogue.ts';
import type {
  MaterialSearchRequest
} from '../../../packages/data/src/query.ts';
import type {
  PropertyRecord
} from '../../../packages/core/src/properties.ts';
import type {
  CostScenario
} from '../../../packages/economics/src/scenario.ts';
import type { MaterialFlowContext } from '../../../packages/core/src/material-flow.ts';
export type Mutable<T> = T extends object ? {
  -readonly [K in keyof T]: Mutable<T[K]>
} : T;
export function clone<T>(value: T): Mutable<T> {
  return JSON.parse(JSON.stringify(value));
}
/** Serialized DTOs can contain recursive JSON records; retain their exact type without recursively mapping it. */
export function copyData<T>(value: T): T {
  inspectJson(value, {
    maxBytes: 4 * 1024 * 1024, maxNodes: 100000,
    maxDepth: 48, maxArrayLength: 10000,
  });
  return JSON.parse(JSON.stringify(value));
}
/** Catalogue-owned readonly map facades are native inputs, never JSON DTOs.
 * Snapshot their bounded entries and data before crossing an async boundary.
 * The private Map preserves records for actual native reaction recomputation.
 */
export function snapshotFlowContext(context: MaterialFlowContext): MaterialFlowContext {
  if (context.reactionRecords.size > 4096) {
    throw new BridgeFault('RESOURCE_LIMIT', 'Native reaction context exceeds the bounded snapshot');
  }
  const data = freeze(copyData({
    equipment: context.equipment,
    molarMasses: context.molarMasses ?? [],
    reactions: [...context.reactionRecords],
  }));
  return {
    equipment: data.equipment,
    molarMasses: data.molarMasses,
    reactionRecords: new Map(data.reactions),
  };
}
export function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) freeze(item);
    Object.freeze(value);
  }
  return value;
}
export function checked<T>(validator: (value: unknown) => value is T, value: unknown): T {
  inspectJson(value, {
    maxBytes: 4 * 1024 * 1024,
    maxNodes: 100000,
    maxDepth: 48,
    maxArrayLength: 10000
  });
  if (!validator(value)) {
    if (isContractResourceLimit(validator)) throw new BridgeFault('RESOURCE_LIMIT', 'Native contract validation exceeded its work or wire budget.');
    // Fixed contract names identify a rejected projection without exposing its data.
    const name = validator === validators.validateRouteRow ? 'RouteRow' :
      validator === validators.validateTargetRouteOutcomeRow ? 'TargetRouteOutcomeRow' :
      validator === validators.validateRouteSearchResult ? 'RouteSearchResult' : 'Other';
    throw new BridgeFault('VALIDATION_FAILED', 'Native projection failed its generated contract: ' + name);
  }
  return value;
}
export const json = (value: unknown): JsonValue => checked(validators.validateJsonValue, value);
export const record = (value: unknown): JsonRecord => checked(validators.validateJsonRecord, value);
export const same = (a: unknown, b: unknown): boolean =>
  a === undefined || b === undefined ? a === b : canonical(a) === canonical(b);
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    const entries = Object.keys(value).sort().map(key =>
      JSON.stringify(key) + ':' + canonical((value as Record<string, unknown>)[key]));
    return '{' + entries.join(',') + '}';
  }
  const result = JSON.stringify(value);
  if (result === undefined) throw new BridgeFault('SERIALIZATION_INVALID', 'Expected JSON data');
  return result;
}
export const fresh = (kind: string): string => kind + ':' + crypto.randomUUID();
export function provenance(base: Provenance, method: string, inputIds: readonly string[], limitations: readonly string[] = []): Provenance {
  const all = [...new Set([...base.limitations, ...limitations, 'Native bounded computation; source evidence and unknowns remain unchanged.'])];
  if (all.length>128) throw new BridgeFault('RESOURCE_LIMIT', 'Provenance limitation bound exceeded');
  return checked(validators.validateProvenance, {
    ...clone(base),
    extraction: 'derived',
    review: 'validated_schema',
    methodId: method,
    methodVersion: '1.0.0',
    inputIds: [...new Set(inputIds)],
    limitations: all
  });
}
export interface MaterialBinding {
  readonly row: MaterialRow;
  readonly catalogue: NativeCatalogue;
  readonly request: MaterialSearchRequest;
  readonly observations: readonly PropertyRecord[]
}
export interface ScenarioBinding {
  readonly ref: ScenarioRef;
  readonly scenario: CostScenario
}
interface CollectionBinding {
  readonly ref: CollectionRef;
  readonly rows: readonly JsonRecord[]
}
/** Native source/cache authority. Public row DTOs and copied reference fields are never that authority. */
export class R1State {
  readonly handles: RunHandleRegistry;
  readonly artifacts: RunArtifacts;
  readonly input: InputSnapshot;
  readonly catalogues = new Map<string, { readonly ref: CatalogRef; readonly catalogue: NativeCatalogue }>();
  readonly materials = new Map<string, MaterialBinding>();
  readonly scenarios = new Map<string, ScenarioBinding>();
  readonly collections = new Map<string, CollectionBinding>();
  constructor(runId: string, artifacts: RunArtifacts, handles: RunHandleRegistry, input: InputSnapshot) {
    this.handles = handles;
    this.artifacts = artifacts;
    this.input = freeze(copyData(checked(validators.validateInputSnapshot, input)));
    if (handles.runId !== runId) throw new BridgeFault('HANDLE_INVALID', 'Run identity differs');
  }
  catalogue(ref: CatalogRef): NativeCatalogue {
    this.handles.validateReference(json(ref));
    const bound = this.catalogues.get(ref.id);
    if (!bound || !same(bound.ref, ref)) throw new BridgeFault('HANDLE_INVALID', 'Catalogue is not bound to this run');
    return bound.catalogue;
  }
  bindMaterial(binding: MaterialBinding): void {
    this.materials.set(canonical([binding.row.id, binding.row.inputHash]), {
      ...binding,
      row: freeze(clone(binding.row))
    });
  }
  material(row: MaterialRow): MaterialBinding {
    const binding = this.materials.get(canonical([row.id, row.inputHash]));
    if (!binding || !same(binding.row, row)) throw new BridgeFault('HANDLE_INVALID', 'Material row lacks its exact issued query binding');
    return binding;
  }
  scenario(ref: ScenarioRef): CostScenario {
    this.handles.validateReference(json(ref));
    const bound = this.scenarios.get(ref.id);
    if (!bound || !same(bound.ref, ref)) throw new BridgeFault('HANDLE_INVALID', 'Scenario is not bound to captured inputs');
    return bound.scenario;
  }
  issue(rowType: CollectionRef['rowType'], values: readonly unknown[]): CollectionRef {
    const metadata: Readonly<Record<string, string>> = registry.rowSchemas;
    const names: Readonly<Record<string, StandaloneValidator>> = validators;
    const schema = metadata[rowType],
    validator = schema && names['validate' + schema.split(':').at( - 1)];
    if (!validator) throw new BridgeFault('UNSUPPORTED', 'Row type has no authoritative public schema');
    const rows = values.map(value => {
      if (!validator(value)) throw new BridgeFault('VALIDATION_FAILED', 'Concrete ' + rowType + ' row contract rejected native data');
      return record(value);
    });
    const ref = this.artifacts.createCollection(rows, rowType);
    this.collections.set(ref.id, {
      ref,
      rows: freeze(copyData(rows))
    });
    return ref;
  }
  adopt(ref: CollectionRef, values: readonly unknown[]): CollectionRef {
    this.handles.validateReference(json(ref));
    const metadata: Readonly<Record<string, string>>=registry.rowSchemas,
    names: Readonly<Record<string, StandaloneValidator>>=validators;
    const schema = metadata[ref.rowType],
    validator = schema && names['validate' + schema.split(':').at( - 1)];
    if (!validator || values.length !== ref.count) throw new BridgeFault('VALIDATION_FAILED', 'Rebound row metadata differs');
    const rows = values.map(value => {
      if (!validator(value)) throw new BridgeFault('VALIDATION_FAILED', 'Prior row does not satisfy the current concrete contract');
      return record(value);
    });
    this.collections.set(ref.id, {
      ref,
      rows: freeze(copyData(rows))
    });
    return ref;
  }
  rows(ref: CollectionRef, expected?: CollectionRef['rowType']): readonly JsonRecord[] {
    this.handles.validateReference(json(ref));
    const bound = this.collections.get(ref.id);
    if (!bound || !same(bound.ref, ref) || expected !== undefined && expected !== ref.rowType) {
      throw new BridgeFault('HANDLE_INVALID', 'Wrong, stale or unissued typed collection');
    }
    return bound.rows;
  }
  page(ref: CollectionRef, page: {
    offset: number;
    limit: number
  }): unknown {
    // Recheck concrete rows even though the established wire ResultPage intentionally stays generic.
    this.rows(ref);
    const result = this.artifacts.page(ref, page);
    const metadata: Readonly<Record<string, string>> = registry.rowSchemas;
    const names: Readonly<Record<string, StandaloneValidator>> = validators;
    const schema = metadata[ref.rowType],
    validate = schema && names['validate' + schema.split(':').at( - 1)];
    if (!validate || result.rows.some(row => !validate(row))) throw new BridgeFault('VALIDATION_FAILED', 'Typed page row contract rejected');
    return result;
  }
}
