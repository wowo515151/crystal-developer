import { NativeScheduler } from './scheduler.ts';

// One worker budget for native A and captured B in this Node module realm.
// Tasks are supplied only by fixed host code. The task must await worker exit.
const scheduler = new NativeScheduler({ concurrency: 2, maxQueued: 64 });

export function scheduleNativeStudyWorker(task, { runId, signal }) {
  return scheduler.scheduleTracked(task, { runId, signal });
}

export function nativeStudyWorkerSnapshot() {
  return Object.freeze({ ...scheduler.snapshot(), concurrency: 2, maxQueued: 64 });
}
