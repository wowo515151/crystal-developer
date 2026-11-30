import QuickJSWorker from './quickjs.worker?worker';
export function quickjs(): Promise<{ value: number; variant: string }> {
  const worker = new QuickJSWorker();
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { worker.terminate(); reject(new Error('QuickJS worker timeout')); }, 30_000);
    const close = () => { clearTimeout(timeout); worker.terminate(); };
    worker.onerror = event => { close(); reject(new Error(event.message || 'QuickJS worker failed')); };
    worker.onmessage = event => {
      close();
      if (event.data.error) reject(new Error(event.data.error));
      else if (event.data.value !== 42 || event.data.variant !== '@jitl/quickjs-wasmfile-release-sync') reject(new Error('Invalid QuickJS response'));
      else resolve({ value: event.data.value, variant: event.data.variant });
    };
    worker.postMessage({ operation: 'probe' });
  });
}
