export const fileName = 'file:///research.ts';
export const compilerOptions = {
  strict: true,
  noEmitOnError: true,
  target: 9, // ES2022 in the pinned TypeScript 5.9.3 API.
  module: 99, // ESNext.
  moduleResolution: 1, // Classic; this corpus has no package/runtime imports.
  sourceMap: true,
  newLine: 1, // NewLineKind.LineFeed in the pinned TypeScript API.
  lib: ['lib.es2022.d.ts'],
  types: [],
  allowNonTsExtensions: true
};
export interface Diagnostic {
  code: number;
  start?: number;
  length?: number;
  category: number;
  message: string;
}
export interface Compilation {
  diagnostics: Diagnostic[];
  js: string | null;
  map: string | null;
}
export interface Adapter {
  compilerVersion: string;
  compile(source: string): Promise<Compilation>;
  dispose(): void;
}
function flatten(message: any, indent = 0): string {
  if (typeof message === 'string') return message;
  if (!message) return '';
  return message.messageText + (message.next ?? []).map((next: any) => '\n' + '  '.repeat(indent + 1) + flatten(next, indent + 1)).join('');
}
export function diagnostics(values: any[]): Diagnostic[] {
  return values.map(item => ({
    code: item.code,
    ...(typeof item.start === 'number' ? { start: item.start } : {}),
    ...(typeof item.length === 'number' ? { length: item.length } : {}),
    category: item.category,
    message: flatten(item.messageText ?? item.message ?? '')
  })).sort((a, b) => (a.start ?? -1) - (b.start ?? -1) || a.code - b.code || a.category - b.category || a.message.localeCompare(b.message));
}
export function compilation(errors: any[], emit: any): Compilation {
  return {
    diagnostics: diagnostics(errors),
    js: emit.outputFiles.find((item: any) => item.name.endsWith('.js'))?.text ?? null,
    map: emit.outputFiles.find((item: any) => item.name.endsWith('.js.map'))?.text ?? null
  };
}
