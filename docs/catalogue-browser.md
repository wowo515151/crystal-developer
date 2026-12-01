The published-catalogue browser probe fetches the exact numeric JSON configured by `packages/data/published-packs.json`, verifies it through actual CatalogueRegistry/PackLoader and generated/native scientific validators, and queries the resulting immutable catalogue. It uses the corrected manifests and requires both synthetic chemical systems `Al-O` and `H`; the old incomplete candidate cannot pass this assertion.

Hosted command after the existing pinned npm installation and contract generation:

```sh
node scripts/check-catalogue-browser.mjs
```

The default is hosted Chromium and a loopback fixture built by Vite with `apps/web/public` as its actual public directory. `CATALOGUE_BROWSER_ENGINES=chromium,firefox,webkit` requests the full three-engine matrix. Unrequested engines are explicitly recorded as unmeasured; WebKit is not claimed to be a physical Safari/iOS device.

CatalogueRegistry's optional fifth native constructor argument `{allowLoopbackTestOrigin:true}` defaults to false. It explicitly propagates that native-only setting into PackLoader's transport service; the loader captures the flag at construction. Only canonical HTTP pointers with exact localhost/127.0.0.1/[::1] host names are admitted. Normal HTTP, other 127/8 addresses, lookalike hosts, user information, fragments and noncanonical normalization tricks remain denied. No URL/identity rewriting or TLS bypass is used. The flag never relaxes manifest source/license URLs, which remain HTTPS-only. It is not a manifest, guest or search argument. Every catalogue pointer must still match the same configured origin, immutable versioned directory, known alias/ID and trusted manifest digest. Native pack cases retain the original 19 checks plus four explicit transport/source-policy groups; the browser probe also exercises the actual registry's default denial and exact test-only exceptions.

Positive tests never route/intercept requests or replace record validators. Cold loading clears the dedicated catalogue IndexedDB store, fetches and validates actual numeric assets, and records decoded bytes/hashes and actual response status/MIME/cache/encoding/ETag. After a page reload, a new cache connection must supply every catalogue resource with zero native network fetches. Clearing that cache must force the same URLs and content hashes to be fetched again. This is IndexedDB cache evidence, not a warm HTTP cache/performance benchmark.

Real coverage must include 28 computed structures and quarantined, phase-unresolved source recipe metadata. Synthetic coverage must include two actual specimen-bound studies, with two known ZT matches at 500 K and no phase/structure inheritance of specimen properties. The seven reviewed pack kinds must pass native admission. Public capability activation, source-derived synthesis eligibility and empirical material quality are not claimed.

Before cache clear, the probe commits an immutable artifact and source snapshot through actual ArtifactStore/IndexedDB and a saved project through actual ProjectStore/Dexie. Backends close; the page reloads; new backends reopen after catalogue-only cache clear. The artifact/source hashes, exact decimal/tagged unknown payload, partial status, full exported project hash and two pinned pack references must survive. These are separate dedicated proof databases; the test never opens/deletes a human user's project database. This proves the storage APIs, not full application user-interface wiring.

Negative tests are separate and explicitly marked injected. Missing/corrupt property responses bypass cache and must produce partial coverage with no false matches and no retained records from the failed property shard. A cache adapter that throws on writes must be called and counted, while verified data remains usable. This does not claim real publisher outage, OS eviction or physical quota exhaustion.

After the parent deploys the corrected R0 assets, actual Pages mode is:

```sh
CATALOGUE_PAGES_URL=https://wowo515151.github.io/crystal-developer/ node scripts/check-catalogue-browser.mjs
```

That target is fixed to the project's public Pages origin. The browser first binds the actual deployed index bytes to the local reviewed index SHA256. A reviewed hosted-built IIFE probe is then injected by automation into its fresh actual-origin page context; native fetch and IndexedDB run under that real document origin. No response headers, origin, CSP setting, cookies or credentials are modified, and no executable bundle is returned as an artifact. This measures deployed numeric assets and native library behavior at the actual origin. It is not evidence that the R0 application already wires or publicly exposes the R1 SDK, and it does not test ordinary script-loading CSP enforcement. The parent retains the separate application/release verifier.

The detached probe opens the site's existing `?mode=headless` profile to avoid starting an unrelated Monaco Worker immediately before its deliberate reloads. Every recorded page error fails the probe after the context closes. The prior Firefox reload observation (`NS_BINDING_ABORTED` in the deployed Monaco TypeScript Worker) is retained with the failed preparation history; it is not blanket-ignored. HTTP 304 network revalidations are recorded separately and accepted only for URLs whose complete native status-200 response bytes passed the pinned hash check.

The sole artifact is `catalogue-browser-evidence/report.json` (4 MiB maximum), containing repository/commit/run/attempt, exact active index/source bindings, tested bundle hashes, engine versions, native coverage/query observations, cache/preservation checks, labeled negatives and source hashes. No executable, node_modules, browser binaries, raw archives or user data are uploaded. Hosted dependencies/browser provisioning remain subject to the existing approved pins; nothing runs on the workstation beyond first-party syntax inspection.

Primary API references checked 2026-12-01 UTC: [Playwright Page evaluation](https://playwright.dev/docs/api/class-page#page-evaluate), [Vite library builds](https://vite.dev/guide/build#library-mode). Actual compatibility with the pinned dependencies is established by hosted execution, not documentation alone.
