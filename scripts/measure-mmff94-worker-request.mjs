/** Measure page-clock observations around one worker request; never labels an ack interval as transfer time. */
export function measureMMFF94WorkerRequest(worker, payload, identity, signal, clock = {}) {
  const now = clock.now ?? (() => performance.now());
  const schedule = clock.setTimeout ?? setTimeout;
  const unschedule = clock.clearTimeout ?? clearTimeout;
  const submittedAtMs = now();
  return new Promise((resolve, reject) => {
    let receivedAtMs = null, readyAtMs = null, settled = false;
    const trace = { ...identity, submittedAtMs, enqueuedAtMs: null, dequeuedAtMs: null,
      workerCreatedAtMs: null, postStartedAtMs: null, postReturnedAtMs: null,
      receivedAckAtMs: null, readyAckAtMs: null, resultAckAtMs: null,
      postMessageCallMs: null, resultRoundTripMs: null, status: 'pending' };
    const stop = () => {
      unschedule(timer);
      signal.removeEventListener('abort', cancel);
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
    };
    const finishError = error => {
      if (settled) return;
      settled = true;
      trace.status = error?.name === 'AbortError' ? 'cancelled' : 'failed';
      trace.settledAtMs = now();
      stop(); reject(Object.assign(error, { measurementTrace: trace }));
    };
    const cancel = () => finishError(new DOMException('Batch cancelled', 'AbortError'));
    const timer = schedule(() => finishError(Error('WORKER_TIMEOUT')), 30000);
    signal.addEventListener('abort', cancel, { once: true });
    worker.onerror = worker.onmessageerror = () => finishError(Error('WORKER_ERROR'));
    worker.onmessage = ({ data }) => {
      if (data?.measurementAck && Object.keys(identity).every(key =>
          data.measurementAck[key] === identity[key])) {
        const observed = now();
        if (data.measurementAck.stage === 'received' && receivedAtMs === null) {
          receivedAtMs = observed; trace.receivedAckAtMs = observed;
        } else if (data.measurementAck.stage === 'ready' && readyAtMs === null) {
          readyAtMs = observed; trace.readyAckAtMs = observed;
        }
        return;
      }
      if (!data?.measurement || !Object.keys(identity).every(key => data.measurement[key] === identity[key])) return;
      const resultAckAtMs = now();
      trace.resultAckAtMs = resultAckAtMs;
      trace.resultRoundTripMs = resultAckAtMs - submittedAtMs;
      trace.postToReceivedAckMs = receivedAtMs === null ? null : receivedAtMs - trace.postStartedAtMs;
      trace.receivedToReadyAckMs = receivedAtMs === null || readyAtMs === null ? null : readyAtMs - receivedAtMs;
      trace.receivedToAckMs = receivedAtMs === null ? null : resultAckAtMs - receivedAtMs;
      trace.readyToAckMs = readyAtMs === null ? null : resultAckAtMs - readyAtMs;
      trace.status = data.ok === true ? 'completed' : 'failed-output';
      trace.settledAtMs = resultAckAtMs;
      stop(); resolve({ data, trace });
    };
    trace.postStartedAtMs = now();
    try {
      worker.postMessage({ ...payload, measurement: identity });
      trace.postReturnedAtMs = now();
      trace.postMessageCallMs = trace.postReturnedAtMs - trace.postStartedAtMs;
    } catch (error) { finishError(error); }
  });
}
