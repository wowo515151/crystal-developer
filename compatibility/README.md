# Bounded browser compatibility spike

Build only on the authorized hosted runner using compatibility/vite.config.mjs. The root is this directory, the static base is /crystal-developer/ and output is .compatibility-dist. This fixture proves integration paths; it is not production SDK, guest import policy, scientific validation, final Pages acceptance or an application release.

Choose ?mode=monaco or ?mode=standalone before initialization. Only that adapter is dynamically loaded. The logical file is /research.ts; Monaco represents it as a file URI while VFS uses its filesystem path. Both use the same explicit strict ES2022/ESNext/no-DOM/source-map options. Monaco uses its real public worker APIs with bounded asynchronous language activation; standalone uses the JavaScript TypeScript API and VFS in a separate Worker, with declarations bundled from the pinned local installation and no CDN. The controller compares actual compiler versions, diagnostics, emitted JS and maps on the same corpus.

window.compatibilityProbe exposes ready, compilerVersion, compile(source), quickjs() and crystal(). Initialization failure is retained in error. QuickJS instantiates the release-sync WASM variant inside a Worker and returns typed inert data. crystal() lazily imports 3dmol and renders a synthetic two-site P1 CIF in actual WebGL. It does not claim a measured or relaxed NaCl structure.

The HTML meta CSP permits same-origin executable assets and WASM compilation, plus inline styles required by Monaco/3dmol. It does not allow host JavaScript unsafe-eval and does not assert that HTML meta CSP controls external Worker response policies. All executable assets must be emitted under the project base; test the actual production output and collect failed requests/policy violations.

Published upstream API references used: https://microsoft.github.io/monaco-editor/typedoc/ ; https://www.typescriptlang.org/dev/typescript-vfs/ ; https://github.com/justjake/quickjs-emscripten/blob/main/doc/quickjs-emscripten/interfaces/CustomizeVariantOptions.md ; https://3dmol.csb.pitt.edu/doc/ . Actual compatibility remains unproven until the hosted browser run.
