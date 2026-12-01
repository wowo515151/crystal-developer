const row = document.getElementById('result');
const workerStartedAt = performance.now();
let uiHeartbeatTicks = 0;
const heartbeat = setInterval(() => { uiHeartbeatTicks++; }, 1);
const worker = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' });
let coldWorkerReadyMs = null;
let firstResultAt = null;
let coldFirstResultMs = null;
let coldWorkMs = null;

function finish(result) {
  clearInterval(heartbeat);
  worker.terminate();
  window.__modelLibraryBrowserResult = {
    ...result,
    coldWorkerReadyMs,
    coldFirstResultMs,
    coldWorkMs,
    uiHeartbeatTicks
  };
  row.dataset.state = result.state === 'passed' ? 'complete' : 'failed';
  row.textContent = row.dataset.state;
}

worker.addEventListener('message', event => {
  const data = event.data;
  if (data.type === 'ready') {
    coldWorkerReadyMs = performance.now() - workerStartedAt;
    worker.postMessage({ type: 'cold' });
  } else if (data.type === 'cold-result') {
    firstResultAt = performance.now();
    coldFirstResultMs = firstResultAt - workerStartedAt;
    coldWorkMs = data.coldWorkMs;
    worker.postMessage({ type: 'warm' });
  } else if (data.type === 'warm-result') {
    const passed = data.randomForest?.valid && data.randomForest?.inTrainingRange && data.randomForest?.nonconstant &&
      data.randomForest?.jsonRoundTripEqual && data.linear?.valid && data.linear?.expectedProbeOutputsMatch &&
      data.linear?.persistenceObserved === true && data.linear?.jsonRoundTripPredictionsEqual === true &&
      data.warmPredictionsEqual && uiHeartbeatTicks >= 1;
    finish({
      state: passed ? 'passed' : 'failed',
      worker: { state: passed ? 'passed' : 'failed', imported: true },
      coldWorkerReadyMs,
      coldFirstResultMs,
      coldWorkMs,
      warmPredictMs: data.warmPredictMs,
      uiHeartbeatTicks,
      randomForest: data.randomForest,
      linear: data.linear,
      warmPredictionsEqual: data.warmPredictionsEqual
    });
  }
});
worker.addEventListener('error', () => finish({
  state: 'failed', worker: { state: 'failed', imported: false },
  coldWorkerReadyMs: null, coldFirstResultMs: null, warmPredictMs: null,
  uiHeartbeatTicks, randomForest: null, linear: null, warmPredictionsEqual: false
}));
