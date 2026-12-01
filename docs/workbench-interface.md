# Workbench interface candidate (CD-045)

This is a source-prepared interface candidate. CD-045 still requires the parent's strict semantic checks, built-site interaction evidence and visual review. No local dependency build or browser execution was performed for this change.

The existing React workbench, colours and R0 tutorial remain the default. `window.crystalWorkbench`, `data-testid="study-editor"`, `table-view`, `crystal-view`, `source-fallback` and the `mode=monaco|standalone|headless` selection are preserved. The standalone link continues to select the actual standalone compiler adapter. The in-page plain editor changes presentation only: it reads and writes the same session source and revision without restarting or executing the study. Small initial viewports use that labelled textarea; this does not claim verified physical mobile Monaco support.

Run, Ctrl/Command+Enter, Stop and Escape call the shared WorkbenchSession controller. Source import, paste, tutorial replacement and undo only change its source document. Copy/paste first attempt the browser clipboard on the explicit button gesture, with a labelled manual field when permission or API support is absent. Imported source remains inert. Retained results keep their original revision and receive a visible stale notice after a source revision changes. Restored project artifacts open in the artifact inspection tab.

The desktop separator starts at 50/50. Arrow keys change the source share by five percentage points, Home/End select the 30/70 bounds, and Enter restores 50/50. It exposes its value, limits, orientation and controlled panes. Pointer capture supports direct dragging. Focus source/results and Restore split are ordinary buttons. Below 1100 CSS pixels the panels stack; the nonapplicable desktop separator is hidden. Buttons used for touch have at least 44 CSS pixels of height. Output tabs support arrow/Home/End focus navigation. Existing diagnostics and exact artifact/source inspection remain available.

## Native R1 activation

`apps/web/src/ui-profile.ts` accepts only first-party build definitions:

- `__CRYSTAL_R1_ENABLED__`: absent/false keeps the R1 entry and project controls hidden.
- `__CRYSTAL_RELEASE_IDENTITY__`: actual `{releaseId, sourceCommit, sdkVersion, runtimeVersion}` from the parent's verified build inputs. No identity is taken from a URL, guest source, project export or the R0 release metadata.
- `__CRYSTAL_ALLOW_LOOPBACK_TEST__`: absent/false in production. A hosted candidate fixture may set true; the existing native bootstrap still enforces its exact same-origin loopback/base rules.

Even when enabled, R0 is the default. The explicit **Open R1 candidate** entry selects `profile=r1`. Only then does the UI pass `{mode, profile:'r1', r1:{baseURL,identity,allowLoopbackTestOrigin,project}}` to `createWorkbenchSession`. A fresh project receives the exact existing `r1-tutorial.ts` reference source and waits for Run. `project=<id>` opens an existing local project without overwriting its source or rerunning it. Build identity and feature flags do not constitute scientific acceptance.

The R1 project strip calls the existing `saveProject()` and `exportProject()` methods. It names IndexedDB storage versus session-only/unsaved fallback, shows backend warnings, and reminds users that browser storage is not a backup. The source badge explicitly means “changed since opening or manual save”; Run may already have independently captured a revision. Opening a project uses its visible ID in a new tab, preserving the current tab and edits. Native persistence, immutable captures, restoration authority and imported-project validation remain owned by the shared project/session implementation.

## Prepared hosted checks

`apps/web/tests/interface-checks.mjs` exports:

```js
await checkWorkbenchInterface(page, {
  profile: 'r0', // or explicitly enabled 'r1'
  mode: 'standalone', // must match the URL; monaco/headless also supported
  touch: false,
  r1Enabled: false
});
```

The parent provides the guarded build/server/browser lifecycle, actual candidate constants and a fresh isolated context. The helper checks the hosted environment/root extension guards before interacting. It installs nothing, creates no server, launches no browser and publishes nothing. Its returned observations are JSON data with source/portable-project hashes, not downloaded code or exported project bodies.

The checks use normal controls to switch plain/rich presentation without changing text/revision, copy/paste through the actual granted path or labelled fallback, explicitly run the exact profile tutorial, edit/run with the keyboard, retain and label stale artifacts without a new run, operate the keyboard/pointer splitter, expose a real TS2322 diagnostic before runtime, stop an active loop and recover with a fresh successful run. An R1 run additionally saves, downloads and inspects a bounded portable project, opens the saved project in another tab, checks exact restored source/artifact identities and confirms no run was submitted by opening it. A 390-pixel viewport must not overflow horizontally.

Run a separate context with Playwright `hasTouch:true` and `touch:true` to exercise actual browser touch dispatch for Run/Stop/copy/paste/project controls. This is hosted browser input evidence, not a physical-device claim. Native clipboard success requires the test context's actual clipboard capability; unsupported/denied permission must use and report the manual path. Physical Safari/iOS, assistive-technology audit and device/network performance remain separately unmeasured. Keep the established R0 rich/standalone/headless regressions and actual Pages verification gates.

Source requirements: unchanged original draft sections 2.1–2.3 and task CD-045 (deliverable and acceptance), plus the existing task prerequisites CD-012/013/043/044. R1 native execution and SDK acceptance remain separate gates; the UI does not enable them through a second scientific workflow.

## Integrated retained views

R1 uses the lazy `ScientificView` with the actual `ArtifactSummary`, descriptor and a stable `session.readArtifactPage` callback. Durable `dataArtifact` tables use complete native paging; the R0 authored inline-table/crystal paths stay intact. A single `LinkedSelection` is shared between table, route, cost and plot renderers. Switching route/cost/crystal tabs resolves only retained native descriptors whose actual route/evaluation/structure ID equals the selected ID. When no such view exists, the interface says so and retains the data; it does not substitute another specimen's view or run new science.

The existing 3Dmol callback currently renders only repeat `[1,1,1]`. A different requested repeat gets an explicit unsupported/data-only message alongside exact structure JSON. This is a declared renderer limitation, not evidence of rendered periodic copies. Full scientific renderer acceptance remains CD-046's separate hosted evidence.

## Hosted entrypoint and evidence

Manual `.github/workflows/interface.yml` runs `node scripts/check-interface.mjs` after guarded, hook-disabled exact-lock installation and generated-contract checks. It uses the existing reviewed full-SHA actions, hosted Ubuntu, exact Node version, read-only contents token and no dependency cache, write/deploy privilege or publication step. The checker guards the hosted environment before importing TypeScript/Vite/browser dependencies, performs separate strict DOM and R0/R1 Worker programs with `skipLibCheck:false`, and builds the real app through `interface-fixture/vite.config.mjs`.

The R0 fixture sets both feature/test flags false and checks rich/standalone/headless paths plus an inert `profile=r1` URL. The R1 fixture explicitly sets both flags true, uses its actual source commit and generated SDK declaration hash as a labelled hosted-candidate identity, and checks standalone/rich plus a separate 390-pixel touch context. The R1 check also selects the actual durable reference table row and inspects its retained route and cost views without another run. The touch context deliberately removes the clipboard API to prove the labelled fallback; ordinary contexts use actual origin-scoped clipboard permissions. Playwright documents [`hasTouch`](https://playwright.dev/docs/api/class-browser#browser-new-context) and [origin-scoped clipboard permissions](https://playwright.dev/docs/api/class-browsercontext#browser-context-grant-permissions), including browser/version variation.

Only `interface-evidence/report.json` is uploaded, capped at 4 MiB. It records exact source/run/attempt identities, source-file hashes, static-asset inventory metadata, per-case checkpoints, counts, actual artifact/project hashes, compiler diagnostic codes with validated relative paths and safe error classifications. It contains no raw error/console/stack strings, guest source, emitted code, portable project bodies or screenshots. Intentional Stop/owned cleanup may classify only an actually observed `net::ERR_ABORTED` request for an exact known same-origin JS/WASM asset during that explicit lifecycle interval; the classification remains recorded separately. Other request failures still fail the check. No cache timing or real-device claim is made by this routed localhost fixture.

The header's **For agents** link points to base-relative `docs/agent-guide.txt`, whose factual generation and publication belong to CD-049. No automation console is activated here.
