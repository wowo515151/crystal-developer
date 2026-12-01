# Research source policy

`packages/compiler/src/research-policy.ts` has only a type import of TypeScript.
The selected adapter injects its public compiler API; the policy never loads a
second compiler. `inspectResearchSource` checks AST entry/import rules.
`compileResearch` additionally performs full-program syntax and semantic checks
and emits inert ES2022 ES-module JavaScript and a source map on success only.

The single `research.ts` file must have one top-level default async, nongeneric,
nongenerator function named `main`, with one required parameter. Renamed and
destructured parameters are supported. A separate trusted virtual module checks
that the parameter tuple is exactly `[StudyContext]` and the return type is
`Promise<void>`; inference is allowed. This module is never appended to user code,
emitted with it, or evaluated. Ordinary functions, classes, loops, conditionals,
arrays and async operations remain available.

Only whole-clause `import type` declarations from `@crystal/sdk` and SDK type
queries are allowed. Specifier-only type imports are rejected because they may
retain an empty runtime import. Runtime imports, import assignments, re-exports,
dynamic import, `require`, `import.meta`, reference/library override directives,
decorators and TSX fail policy or syntax checks. A leading `@ts-nocheck` directive
is unsupported; local `@ts-ignore` and `@ts-expect-error` retain standard TypeScript
feedback behavior. Policy inspection still runs independently of suppressions.

The virtual host resolves only the trusted generated SDK and its own signature
helper's research-module reference. It has no filesystem or network fallback.
Adapters supply packaged TypeScript ES2022 transitive library declarations;
DOM/Node libraries and automatic type packages are unavailable. The compiler
uses strict checking, ESNext modules, ES2022 target, LF emission, source maps and
`noEmitOnError`. Results never contain JavaScript on a failing check.

Source input is bounded to 262144 UTF-8 bytes, rejects unpaired surrogates and is
checked before parsing. The caller must verify that the snapshot hash is the
SHA-256 of the exact source string before invoking the policy. The compiler copies
the source and identity once, checks and emits that same snapshot, carries its
document ID/revision/hash in every result and diagnostic, and embeds the exact
source in source-map content. The source snapshot type is a readonly alias of the
generated contract DTO. Position offsets are UTF-16 code units; line and
column numbers are one-based. These compiler result interfaces are internal and
do not revise the accepted serialized contract baseline. The controller will
project them into public Diagnostic/RunRecord DTOs in its later implementation.

On the approved hosted runner, materialize the SDK with the baseline-checked
contract generator, then run `node scripts/check-compiler-policy.mjs`. It performs
strict semantic checking of the policy implementation itself and a full compiler
corpus, writing only bounded `compiler-policy-evidence/report.json`. The same
checks are available with `node --test tests/compiler/research-policy.test.ts`.
Reports contain source/run identity, diagnostics and emission hashes, with no
emitted source. No fixture output is executed.

Compilation supplies language feedback, not isolation or authority. Casts and
`any` inside guest code remain possible. Worker limits, immutable SDK capability
checks, asynchronous operation supervision and the separate trusted guest launcher
must enforce runtime boundaries independently. Browser compiler adapters and
their parity checks follow in CD-012/CD-013.
