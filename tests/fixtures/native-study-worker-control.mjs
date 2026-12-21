import { parentPort } from 'node:worker_threads';

// Non-numerical first-party scheduling fixture. No solver or source loading.
parentPort.on('message', message => {
  if (message === 'finish') parentPort.postMessage('finished');
  else if (message === 'fail') parentPort.postMessage('failed');
});
parentPort.postMessage('ready');
