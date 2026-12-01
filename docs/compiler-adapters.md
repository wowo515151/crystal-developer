# Compiler adapters

Choose an editor mode before dynamically importing its adapter. The shared
`CompilerService` interface has no runtime Monaco or TypeScript dependency.
`createMonacoCompilerService({ container, sdkDeclarations, initialSource?, timeouts? })`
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

The standalone adapter follows only after the Monaco gate is accepted. Browser
fixture reports are evidence of the tested adapter and browser, not proof of
runtime isolation, scientific capabilities or other browser support.
