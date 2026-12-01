import * as validators from '../packages/contracts/generated/validators.mjs';
import { runPackCacheProbe } from '../tests/data-packs/browser-probe.ts';
const probe = { run: () => runPackCacheProbe(validators) };
declare global { interface Window { packCacheProbe: typeof probe } }
window.packCacheProbe = probe;
