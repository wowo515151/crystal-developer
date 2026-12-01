import type * as TypeScript from 'typescript';
import type { SourceSnapshot } from '../../contracts/generated/dtos.js';

/** Inject the selected compiler; this module never loads another compiler. */
export type ResearchTypeScript = typeof TypeScript;

export type ResearchSourceSnapshot = Readonly<SourceSnapshot>;

export interface ResearchPosition {
  readonly offset: number;
  readonly line: number;
  readonly column: number;
}

export interface ResearchDiagnostic {
  readonly category: 'syntax' | 'type' | 'import-policy' | 'resource';
  readonly severity: 'error' | 'warning' | 'info';
  readonly code: string | number;
  readonly message: string;
  readonly fileName: string;
  readonly documentId: string;
  readonly revision: number;
  readonly hash: string;
  readonly start?: ResearchPosition;
  readonly end?: ResearchPosition;
}

export interface ResearchPolicyResult {
  readonly documentId: string;
  readonly revision: number;
  readonly hash: string;
  readonly accepted: boolean;
  readonly diagnostics: readonly ResearchDiagnostic[];
}

export interface ResearchCompileRequest {
  readonly snapshot: ResearchSourceSnapshot;
  readonly sdkDeclarations: string;
  /** Trusted, packaged TypeScript ES2022 transitive libs, keyed by basename. No filesystem fallback. */
  readonly libraries: ReadonlyMap<string, string>;
}

export interface ResearchCompilationResult extends ResearchPolicyResult {
  readonly compilerVersion: string;
  readonly emitted?: { readonly javascript: string; readonly sourceMap: string };
}

export const researchVirtualFiles = Object.freeze({
  research: '/research.ts', sdk: '/crystal-sdk.d.ts', signature: '/__crystal_entry_check.ts',
});
const { research: researchFile, sdk: sdkFile, signature: signatureFile } = researchVirtualFiles;
const sourceLimit = 262144;
const diagnosticLimit = 200;

/** No DOM, Node types, external resolution, automatic type packages or output execution. */
export const researchCompilerSettings = Object.freeze({
  target: 9, module: 99, moduleResolution: 1, newLine: 1,
  strict: true, sourceMap: true, inlineSources: true, noEmitOnError: true,
  lib: ['lib.es2022.d.ts'], types: [], typeRoots: [], skipLibCheck: false,
  allowJs: false, resolveJsonModule: false, verbatimModuleSyntax: true,
  experimentalDecorators: false, emitDecoratorMetadata: false, forceConsistentCasingInFileNames: true,
}) satisfies Readonly<TypeScript.CompilerOptions>;

export function researchCompilerOptions(ts: ResearchTypeScript): TypeScript.CompilerOptions {
  if (ts.ScriptTarget.ES2022 !== 9 || ts.ModuleKind.ESNext !== 99 || ts.ModuleResolutionKind.Classic !== 1 || ts.NewLineKind.LineFeed !== 1)
    throw new Error('Selected compiler enums differ from the pinned research settings');
  return {
    ...researchCompilerSettings, lib: ['lib.es2022.d.ts'], types: [], typeRoots: [],
  };
}

function identity(snapshot: ResearchSourceSnapshot) {
  return { documentId: snapshot.documentId, revision: snapshot.revision, hash: snapshot.hash };
}

function position(file: TypeScript.SourceFile, offset: number): ResearchPosition {
  const bounded = Math.max(0, Math.min(offset, file.text.length));
  const location = file.getLineAndCharacterOfPosition(bounded);
  return { offset: bounded, line: location.line + 1, column: location.character + 1 };
}

export function researchSourceProblem(source: string): string | undefined {
  if (source.length > sourceLimit) return 'research.ts exceeds 262144 UTF-8 bytes.';
  let bytes = 0;
  for (let index = 0; index < source.length; index++) {
    const unit = source.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = source.charCodeAt(++index);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return 'research.ts contains an unpaired Unicode surrogate.';
      bytes += 4;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) return 'research.ts contains an unpaired Unicode surrogate.';
    else bytes += unit <= 0x7f ? 1 : unit <= 0x7ff ? 2 : 3;
    if (bytes > sourceLimit) return 'research.ts exceeds 262144 UTF-8 bytes.';
  }
  return undefined;
}

function analyze(ts: ResearchTypeScript, input: ResearchSourceSnapshot) {
  // Copy the exact immutable string and identity before any adapter callbacks run.
  const snapshot = { ...input };
  if (!Number.isSafeInteger(snapshot.revision) || snapshot.revision < 0 ||
    typeof snapshot.documentId !== 'string' || !/^[a-f0-9]{64}$/.test(snapshot.hash) || typeof snapshot.source !== 'string')
    throw new TypeError('Invalid research source snapshot identity');
  const diagnostics: ResearchDiagnostic[] = [];
  const sourceError = researchSourceProblem(snapshot.source);
  // Reject oversized or invalid UTF-8 text before giving it to the parser.
  const sourceFile = ts.createSourceFile(researchFile, sourceError ? '' : snapshot.source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  const add = (code: string, message: string, node?: TypeScript.Node, category: ResearchDiagnostic['category'] = 'import-policy') => {
    if (diagnostics.length >= diagnosticLimit) return;
    diagnostics.push({ ...identity(snapshot), fileName: 'research.ts', severity: 'error', category, code, message,
      ...(node ? { start: position(sourceFile, node.getStart(sourceFile)), end: position(sourceFile, node.getEnd()) } : {}) });
  };
  if (sourceError) {
    add('SOURCE_LIMIT', sourceError, undefined, 'resource');
    return { snapshot, sourceFile, diagnostics, entry: undefined };
  }
  if (sourceFile.referencedFiles.length || sourceFile.typeReferenceDirectives.length || sourceFile.libReferenceDirectives.length || sourceFile.hasNoDefaultLib)
    add('REFERENCE_POLICY', 'Reference directives and library overrides are unsupported.');

  // Inspect real comment tokens so a string containing this text remains ordinary data.
  const scanner = ts.createScanner(ts.ScriptTarget.ES2022, false, ts.LanguageVariant.Standard, snapshot.source);
  for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
    if (token === ts.SyntaxKind.SingleLineCommentTrivia || token === ts.SyntaxKind.MultiLineCommentTrivia) {
      if (/@ts-nocheck\b/.test(scanner.getTokenText()))
        add('CHECKING_POLICY', 'Whole-file @ts-nocheck disables required semantic checking and is unsupported.');
    } else if (token !== ts.SyntaxKind.WhitespaceTrivia && token !== ts.SyntaxKind.NewLineTrivia && token !== ts.SyntaxKind.ShebangTrivia) break;
  }

  let entry: TypeScript.FunctionDeclaration | undefined;
  const defaults: TypeScript.Statement[] = [];
  for (const statement of sourceFile.statements) {
    if (ts.canHaveModifiers(statement) && ts.getModifiers(statement)?.some(modifier => modifier.kind === ts.SyntaxKind.DefaultKeyword)) defaults.push(statement);
  }
  if (defaults.length !== 1 || !ts.isFunctionDeclaration(defaults[0])) {
    add('ENTRYPOINT_POLICY', 'Export exactly one top-level default async function main(ctx).', defaults[0]);
  } else {
    const candidate = defaults[0];
    const modifiers = ts.getModifiers(candidate) ?? [];
    const parameter = candidate.parameters[0];
    if (candidate.name?.text !== 'main' || !candidate.body || candidate.asteriskToken ||
      !modifiers.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword) ||
      !modifiers.some(modifier => modifier.kind === ts.SyntaxKind.AsyncKeyword) || candidate.typeParameters?.length ||
      candidate.parameters.length !== 1 || !parameter ||
      parameter.questionToken || parameter.dotDotDotToken || parameter.initializer) {
      add('ENTRYPOINT_POLICY', 'Entrypoint must be a nongeneric, nongenerator default async function main with exactly one required StudyContext parameter.', candidate);
    } else entry = candidate;
  }

  const sdkModule = (node: TypeScript.Node | undefined): boolean => !!node && ts.isStringLiteral(node) && node.text === '@crystal/sdk';
  const unwrap = (input: TypeScript.Expression): TypeScript.Expression => {
    let expression = input;
    while (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression) || ts.isTypeAssertionExpression(expression) ||
      ts.isNonNullExpression(expression) || ts.isSatisfiesExpression(expression)) expression = expression.expression;
    return expression;
  };
  const visit = (node: TypeScript.Node): void => {
    if (ts.isImportDeclaration(node)) {
      if (!node.importClause?.isTypeOnly || !sdkModule(node.moduleSpecifier) || node.attributes)
        add('IMPORT_POLICY', 'Only whole-clause import type declarations from @crystal/sdk are supported.', node);
    } else if (ts.isImportEqualsDeclaration(node) || ts.isExportDeclaration(node) || ts.isExportAssignment(node)) {
      add('IMPORT_POLICY', 'Import assignments, export assignments and re-exports are unsupported.', node);
    } else if (ts.isImportTypeNode(node)) {
      const argument = node.argument;
      if (!ts.isLiteralTypeNode(argument) || !sdkModule(argument.literal) || node.attributes)
        add('IMPORT_POLICY', 'Only @crystal/sdk may be referenced by a type import.', node);
    } else if (ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword) {
      add('IMPORT_POLICY', 'import.meta is unsupported in the single research module.', node);
    } else if (ts.isCallExpression(node)) {
      const expression = unwrap(node.expression);
      if (expression.kind === ts.SyntaxKind.ImportKeyword || ts.isIdentifier(expression) && expression.text === 'require' ||
        ts.isPropertyAccessExpression(expression) && expression.name.text === 'require' ||
        ts.isElementAccessExpression(expression) && expression.argumentExpression && ts.isStringLiteral(expression.argumentExpression) && expression.argumentExpression.text === 'require')
        add('IMPORT_POLICY', 'Dynamic imports and require calls are unsupported.', node);
    }
    if (ts.canHaveDecorators(node) && ts.getDecorators(node)?.length)
      add('LANGUAGE_POLICY', 'Decorators are unsupported.', node);
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node))
      add('LANGUAGE_POLICY', 'TSX is unsupported in research.ts.', node);
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return { snapshot, sourceFile, diagnostics, entry };
}

export function inspectResearchSource(ts: ResearchTypeScript, snapshot: ResearchSourceSnapshot): ResearchPolicyResult {
  const analyzed = analyze(ts, snapshot);
  return { ...identity(analyzed.snapshot), accepted: analyzed.diagnostics.length === 0, diagnostics: analyzed.diagnostics };
}

// Separate trusted module, never appended to research.ts and never emitted or evaluated.
// Equality also rejects any/unknown/never and narrower or optional context/return types.
export const researchSignatureCheck = `import type main from './research';
import type { StudyContext } from '@crystal/sdk';
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
type Assert<T extends true> = T;
type ContextCheck = Assert<Equal<Parameters<typeof main>, [StudyContext]>>;
type ReturnCheck = Assert<Equal<ReturnType<typeof main>, Promise<void>>>;
`;

function libraryName(name: string): boolean {
  return /^lib\.(?:es(?:5|6|20(?:15|16|17|18|19|20|21|22))(?:\.[a-z0-9]+)*|decorators(?:\.legacy)?)\.d\.ts$/.test(name) && !name.includes('.full.');
}

/** Compile only in the selected compiler realm. Returned JS is inert text for a separate guest launcher. */
export function compileResearch(ts: ResearchTypeScript, request: ResearchCompileRequest): ResearchCompilationResult {
  const analyzed = analyze(ts, request.snapshot);
  const { snapshot, sourceFile, entry } = analyzed;
  const diagnostics = [...analyzed.diagnostics];
  const result = (emitted?: ResearchCompilationResult['emitted']): ResearchCompilationResult => ({
    ...identity(snapshot), compilerVersion: ts.version, accepted: !!emitted,
    diagnostics: diagnostics.slice(0, diagnosticLimit), ...(emitted ? { emitted } : {}),
  });
  if (diagnostics.length) return result();
  const files = new Map<string, string>([[researchFile, snapshot.source], [sdkFile, request.sdkDeclarations], [signatureFile, researchSignatureCheck]]);
  if (!request.libraries.has('lib.es2022.d.ts') || request.libraries.size > 100) throw new TypeError('Packaged ES2022 library declarations are required');
  let libraryBytes = 0;
  for (const [name, source] of request.libraries) {
    if (!libraryName(name) || typeof source !== 'string') throw new TypeError('Unsupported compiler library: ' + name);
    libraryBytes += source.length;
    if (libraryBytes > 8 * 1024 * 1024) throw new RangeError('Compiler library size limit exceeded');
    files.set('/' + name, source);
  }
  const normalize = (name: string): string => '/' + name.replaceAll('\\', '/').split('/').filter(part => part && part !== '.').join('/');
  const host: TypeScript.CompilerHost = {
    getSourceFile: (name, languageVersion) => {
      const normalized = normalize(name);
      if (normalized === researchFile) return sourceFile;
      const text = files.get(normalized);
      return text === undefined ? undefined : ts.createSourceFile(normalized, text, languageVersion, true, ts.ScriptKind.TS);
    },
    getDefaultLibFileName: () => '/lib.es2022.d.ts', getDefaultLibLocation: () => '/',
    writeFile: () => { throw new Error('Emission requires the explicit research-only output callback'); },
    getCurrentDirectory: () => '/', getCanonicalFileName: normalize, useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n', fileExists: name => files.has(normalize(name)), readFile: name => files.get(normalize(name)),
    resolveModuleNames: (names, containingFile) => names.map(name => name === '@crystal/sdk'
      ? { resolvedFileName: sdkFile, extension: ts.Extension.Dts, isExternalLibraryImport: true }
      : name === './research' && normalize(containingFile) === signatureFile
        ? { resolvedFileName: researchFile, extension: ts.Extension.Ts }
        : undefined),
    resolveTypeReferenceDirectives: names => names.map(() => undefined),
  };
  const program = ts.createProgram([researchFile, sdkFile, signatureFile], researchCompilerOptions(ts), host);
  const convert = (diagnostic: TypeScript.Diagnostic, category: ResearchDiagnostic['category']): ResearchDiagnostic => {
    const helper = diagnostic.file?.fileName === signatureFile;
    const file = helper ? sourceFile : diagnostic.file;
    const start = helper ? entry?.getStart(sourceFile) : diagnostic.start;
    const end = helper ? entry?.getEnd() : start === undefined ? undefined : start + (diagnostic.length ?? 0);
    return { ...identity(snapshot), category, severity: diagnostic.category === ts.DiagnosticCategory.Error ? 'error'
      : diagnostic.category === ts.DiagnosticCategory.Warning ? 'warning' : 'info',
      code: helper ? 'ENTRY_SIGNATURE' : diagnostic.code,
      message: (helper ? 'Entrypoint must accept StudyContext exactly and return Promise<void>. ' : '') + ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n').slice(0, 4096),
      fileName: helper ? 'research.ts' : (diagnostic.file?.fileName ?? 'research.ts').replace(/^\//, ''),
      ...(file && start !== undefined ? { start: position(file, start), end: position(file, end ?? start) } : {}),
    };
  };
  const syntax = program.getSyntacticDiagnostics();
  diagnostics.push(...syntax.map(item => convert(item, 'syntax')));
  const others = [...program.getOptionsDiagnostics(), ...program.getGlobalDiagnostics(), ...program.getSemanticDiagnostics()];
  diagnostics.push(...others.map(item => convert(item, 'type')));
  if (diagnostics.some(item => item.severity === 'error')) return result();
  let javascript: string | undefined, sourceMap: string | undefined;
  const emission = program.emit(sourceFile, (name, text) => {
    if (name === '/research.js') javascript = text;
    else if (name === '/research.js.map') sourceMap = text;
    else throw new Error('Unexpected research compiler output: ' + name);
  });
  diagnostics.push(...emission.diagnostics.map(item => convert(item, 'type')));
  if (emission.emitSkipped || javascript === undefined || sourceMap === undefined || diagnostics.some(item => item.severity === 'error')) return result();
  return result({ javascript, sourceMap });
}
