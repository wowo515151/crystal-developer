/// <reference lib="webworker" />
import { startRuntimeWorker } from '../../../packages/runner/src/runtime.worker.ts';
import { r0Contracts } from './r0-native.ts';
startRuntimeWorker(r0Contracts);
