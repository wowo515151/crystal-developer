/// <reference lib="webworker" />
import registry from '../packages/contracts/registry.json';
import * as validators from '../packages/contracts/generated/validators.mjs';
import {startRuntimeWorker} from '../packages/runner/src/runtime.worker.ts';
import {syntheticContracts} from '../tests/runtime/bridge-cases.ts';
// Replace the default endpoint synchronously before the first Worker event.
// Only this fixture receives the synthetic availability copy.
startRuntimeWorker(syntheticContracts({registry,validators}));
