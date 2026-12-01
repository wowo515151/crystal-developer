# Compiler adapters

Choose an editor mode before dynamically importing its adapter. The shared
`CompilerService` interface has no runtime Monaco or TypeScript dependency.
`createMonacoCompilerService({ container, sdkDeclarations, initialSource?, timeouts?, signal?, onSourceChange? })`
owns the public Monaco imports, editor and TypeScript Workers. It returns the
service plus its `model` and `editor`, with `compilerVersion`,
`getCompilerVersion()`, `setEditorSource`, `getSource`, `compile(snapshot, { signal? })`
and idempotent `dispose()`.

The custom worker extension uses public `WorkerOptions.customWorkerPath` and
`self.customTSWorkerFactory`. The factory must actually supply a public TypeScript
parser; startup verifies its compiler version and shared options through added RPC
methods. The extension imports only first-party policy code and TypeScript types.
No second compiler, private language-service property or private Monaco entrypoint
is used. Asset/worker URLs are build outputs under the configured project base.
The actual factory and extension-loading behavior require hosted browser evidence.
An unsupported callback shape reports bounded argument types, public own key names
and the types/descriptors of known public parser properties, including public
`typescript` and default namespace wrappers. The observed Monaco callback includes
a public `typescript` property on its second argument; the extension tests that
namespace using the same full parser checks as a direct API. It never reads library source, formats function
bodies or accesses private worker fields. Owned Worker error events reject pending
startup/compile work immediately, preserving the concrete error before disposal.
The first browser run established that this pinned hook calls `importScripts`;
an ES-module Worker rejected it. Bundle both the TypeScript Worker and policy
extension with Vite's `worker.format: 'iife'` and inline dynamic chunks so that
they run as classic Workers. No upstream source patch or dynamic host evaluation
is introduced. The core compiler still emits ES modules for the separate guest.

The editable model supplies tokenization and editing. Its URI is never synced to
the compiler worker, eager model sync is disabled, and automatic TypeScript
language providers are disabled. This prevents unchecked editor globals or library
directives from changing a frozen compile program. SDK completion/hover providers
must be restored explicitly through checked snapshots in the later UI task;
they are not yet implemented by this adapter.

Compilation queues immutable raw source snapshots as extra libraries, with the
separate shared signature helper and generated SDK. CRLF and mixed line endings
are preserved in this source path even when Monaco normalizes its editor model.
`getSource()` preserves the string from `setEditorSource`; an actual editor change
starts from the editor's current text. Compilation always uses its explicit
snapshot, never mutable model content. SHA-256 is checked with Web Crypto before
AST policy/semantic work. Diagnostics and emissions identify that exact revision
and hash. Public worker syntax/semantic/options diagnostics precede public
`getEmitOutput`; the adapter verifies exact source-map content and LF output.
No emitted code is evaluated.

Startup and compile deadlines are bounded (20s and 15s by default, configurable up
to 120s). Cancelling a queued request prevents its compiler work. Cancelling or
timing out active work disposes the session and terminates its owned workers so a
compiler bomb cannot retain the session. Disposal rejects pending results, drops
extra libraries, removes the editor/model, terminates owned workers and restores
public defaults. Late callbacks cannot publish accepted results. Create a fresh
selected adapter after active cancellation. The session controller must allow
only one compiler adapter at a time; this adapter also refuses a second active
Monaco session.

The optional factory signal cancels startup and disposes owned resources; it is
removed when startup succeeds. Individual compile requests keep their separate
signals. The public editor entry and editor feature registrations load before
the first model is created, while language registration remains TypeScript only.
This targets the editor recreation service failure retained from run46556065957;
the focused hosted startup-abort/recovery probe checks that correction without
filtering console errors. Source-change callbacks preserve edits across compiler
disposal; they do not change an already captured run snapshot.

The standalone adapter follows only after the Monaco gate is accepted. Browser
fixture reports are evidence of the tested adapter and browser, not proof of
runtime isolation, scientific capabilities or other browser support.

## Standalone and headless adapter

After the accepted Monaco gate, `createStandaloneCompilerService({ container?,
sdkDeclarations, initialSource?, timeouts? })` provides the same service API. A
container adds one labelled plain textarea; omitting it creates no DOM elements
or editor. Raw strings remain separate from textarea newline normalization.
The controller dynamically imports only the selected adapter and disposes the old
service before switching modes.

Only `standalone.worker.ts` imports the pinned JavaScript TypeScript compiler and
official `@typescript/vfs`. The adapter and Worker do not import Monaco. Build-time
raw library imports cover ES5 through ES2022 plus the compiler's decorator type
declarations; the Worker follows only the ES2022 reference graph. No DOM,
WebWorker, ESNext, CDN, filesystem or automatic type-package fallback is supplied
to the research program. The Worker itself has WebWorker platform declarations
for its trusted implementation, distinct from the guest declaration profile.

Every policy-accepted snapshot gets a fresh VFS system and actual virtual
language-service host containing only packaged libraries, the generated SDK,
the separate signature helper and `research.ts`. The public host snapshot getter
preserves empty strings and raw line endings. VFS owns the source update,
resolution and snapshots used by the TypeScript language service's full semantic
diagnostics and emission. The language service is disposed after each compile.
The shared AST policy, signature helper and compiler options match Monaco.

The service verifies SHA-256 before sending a compile request, queues requests,
checks Worker response/diagnostic identities, and verifies exact raw source-map
content and LF emission. Failure returns no emitted code. Startup/compile
deadlines, abort behavior and disposal error codes match the Monaco lifecycle;
active cancellation terminates the dedicated Worker. The private transport types
contain no DOM/editor models, allowing a separate strict WebWorker type check.
The hosted CD-013 corpus must establish observed diagnostic/emission parity and
mode-specific requests; no adapter runs emitted study code in the host.
