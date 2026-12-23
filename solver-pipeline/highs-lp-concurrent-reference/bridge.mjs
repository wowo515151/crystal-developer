// Hosted test bridge to the same module instance used by the selected solver page.
import { runHighsLP, highsLPWorkerSnapshot } from '../../dataviewer/solvers/adapters/highs-lp-host.mjs';
window.highsConcurrencyProbe = Object.freeze({ run: runHighsLP, snapshot: highsLPWorkerSnapshot });
