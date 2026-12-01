import * as validators from '../packages/contracts/generated/validators.mjs';
import { runPackCacheProbe } from '../tests/data-packs/browser-probe.ts';
import { artifactPreservationProof, clearCatalogueCache, loadAndQuery, originPolicyProbe, preparePreservation, verifyPreservation } from './catalogue.ts';
const probe = { run: () => runPackCacheProbe(validators) };
declare global { interface Window { packCacheProbe: typeof probe } }
window.packCacheProbe = probe;
const catalogueProbe = { ready: true, origins: originPolicyProbe, load: loadAndQuery, preserve: artifactPreservationProof, preparePreservation, verifyPreservation, clear: clearCatalogueCache };
declare global { interface Window { catalogueBrowserProbe: typeof catalogueProbe } }
window.catalogueBrowserProbe = catalogueProbe;
