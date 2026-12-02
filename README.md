# CrystalDeveloper

Structure acquisition and viewing tools alongside an in-development TypeScript
research workbench for crystalline materials. Original code is MIT licensed;
third-party components and scientific data retain their own terms.

The current development goal is the standalone [DataViewer](dataviewer/README.md):
document public database access, build key-free JavaScript clients, and publish
a Chrome-tested molecular and crystal viewer. The broader research campaign is
deferred. See the [database inventory](docs/dataviewer-sources.md) for source
terms, access limits and supported clients. The Pages landing page routes to
DataViewer and the existing workbench; a successful workflow and browser report
are required before claiming the new viewer is deployed.

**Existing workbench status:** the R1 workbench is deployed at
[CrystalDeveloper](https://wowo515151.github.io/crystal-developer/).
Exact hosted and actual-origin evidence covers both compiler adapters and the
headless mode, isolated runtime/bridge, Stop and fresh recovery, table/crystal
outputs, IndexedDB persistence, and the published file inventory. Eighteen cold/warm studies across hosted Chromium, Firefox and WebKit passed.
Chromium/WebKit rendered; this Firefox profile used valid data-only degradation
when WebGL was unavailable. Physical browser/device release checks remain open. The tutorial is a
hand-authored synthetic example. The finite R1 catalogue and planning services
are available; trained scientific models and final R2 research campaigns remain
incomplete.
The deferred workbench campaign includes validated scientific methods and
independent research campaigns. Those criteria do not expand the current
DataViewer delivery scope.

Development uses source-only editing and GitHub-hosted Actions. Do not run
npm install, downloaded build tools or a self-hosted runner on a workstation.
The bootstrap workflow is manually dispatched only after the required
security authorization. It produces a reviewable lockfile without install hooks.
The committed lock is required before clean hosted dependency installation.

## Intended workspace

- apps/web and apps/headless: graphical and automation entry points.
- packages/contracts and packages/sdk: public schemas, protocol and study API.
- packages/compiler and packages/runner: TypeScript adapters and bounded QuickJS.
- packages/core, planner, economics and ranking: scientific calculations.
- packages/data, models, applications and candidates: evidence and discovery.
- packages/artifacts: immutable outputs, provenance and portable exports.
- data-pipeline, fixtures and tests: reproducible preparation and acceptance.
- docs, policy and third_party: public methods, security and attribution.

R0 proves compilation, asynchronous isolated execution, hard cancellation,
table/crystal output and deployment. Major science follows that gate.
R1 adds catalogue, routes, economics and projects. R2 validates compact models,
candidate generation and required application profiles before final campaigns.

No scientific capability is available merely because its directory is planned.
See [architecture](docs/architecture.md) and [security](SECURITY.md).
See [contract generation](docs/contract-generation.md) for the JSON hash baseline
and hosted materialization process.
See [the deployed Pages proof](docs/verification/pages-origin-20261130.json) for
its exact source, workflow, artifact identities and scope.
