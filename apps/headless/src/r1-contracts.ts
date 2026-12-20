import registry from '../../../packages/contracts/registry.json' with { type: 'json' };
import * as validators from '../../../packages/contracts/generated/validators.mjs';
import type { BridgeContracts } from '../../../packages/runner/src/bridge.ts';
import profiles from './sdk-profiles.json' with { type: 'json' };

/** Local candidate profile only. Global publication availability is changed separately after observed validation. */
export const r1Methods: ReadonlySet<string> = new Set(profiles.r1);
// Host automation availability is explicit and confined to this opt-in profile.
const r1HostAdditions: ReadonlySet<string> = new Set(profiles.r1HostAdditions);

export const r1Contracts: BridgeContracts = {
  registry: {
    ...registry,
    methods: registry.methods.map(method => ({
      ...method,
      availability: r1Methods.has(method.name) || (method.surface === 'host' && r1HostAdditions.has(method.name))
        ? 'implemented' : method.availability,
    })),
  },
  validators,
};
