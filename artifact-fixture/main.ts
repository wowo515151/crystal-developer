import * as validators from '../packages/contracts/generated/validators.mjs';
import { runArtifactPersistenceProbe } from '../tests/artifacts/persistence-probe.ts';
const probe = { run: () => runArtifactPersistenceProbe(validators) };
declare global { interface Window { artifactProbe: typeof probe } }
window.artifactProbe = probe;
