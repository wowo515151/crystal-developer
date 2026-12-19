# Synthetic campaign controller

Run `node scripts/serve-chain-campaign.mjs` from the source root to start the loopback-only view. The server exposes a fixed list of browser modules and binds to `127.0.0.1`. It uses the existing native Chain A campaign services.

The declared five-entry manifest includes two successful mathematical point sets, a duplicate, an invalid source pin and an operator-range failure. The view shows the full denominator, each outcome, duplicate ownership, source and method pins, and retained step artifacts. Progress notifications permit cancellation. Local resume retains terminal entries and executes only missing entries under the same manifest. Imported project text remains untrusted and cannot resume.

The view supports copying and pasting project text. It has no file transfer controls. The native controller tests cover cancellation, resume, stale operations, inert reopening and the fixed HTTP module graph. The capture script records partial and completed coverage and a representative project in `docs/verification/campaign-controller-*`.

Browser observation was unavailable in the current environment. The browser reported a loopback connection timeout while the server was listening. The native HTTP checks passed. Browser rendering and interaction remain unverified.

This slice covers synthetic finite-point distances and cooperative local execution. It does not establish durable trusted restart, provider pacing, browser acceptance, scientific qualification, SDK parity or release readiness.
