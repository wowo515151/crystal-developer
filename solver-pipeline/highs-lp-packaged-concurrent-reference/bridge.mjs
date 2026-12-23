// Test-only access to the exact versioned scheduler used by the emitted page.
const app = document.querySelector('script[src*="app.mjs"]');
const version = new URL(app.src).searchParams.get('v');
if (!/^[a-f0-9]{40}$/.test(version ?? '')) throw Error('VERSION');
const { runHighsLP, highsLPWorkerSnapshot } = await import('/dataviewer/solvers/adapters/highs-lp-host.mjs?v=' + version);
window.highsConcurrencyProbe = Object.freeze({ run: runHighsLP, snapshot: highsLPWorkerSnapshot });