/// <reference lib="webworker" />
import { startRuntimeWorker } from '../../../packages/runner/src/runtime.worker.ts';
import { r1Contracts } from './r1-contracts.ts';

// The candidate profile is native build configuration; scripts cannot select a registry.
startRuntimeWorker(r1Contracts);
