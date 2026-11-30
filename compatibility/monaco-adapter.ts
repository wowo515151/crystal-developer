import * as monaco from 'monaco-editor/editor/editor.api';
import 'monaco-editor/languages/definitions/typescript/register';
import { typescriptVersion, getTypeScriptWorker, typescriptDefaults } from 'monaco-editor/languages/features/typescript/register';
import TypeScriptWorker from 'monaco-editor/languages/features/typescript/ts.worker?worker';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import { compilation, compilerOptions, fileName, type Adapter } from './shared';

export async function createAdapter(): Promise<Adapter> {
  (globalThis as any).MonacoEnvironment = {
    getWorker(_moduleId: string, label: string) {
      return label === 'typescript' || label === 'javascript' ? new TypeScriptWorker() : new EditorWorker();
    }
  };
  typescriptDefaults.setCompilerOptions(compilerOptions);
  typescriptDefaults.setDiagnosticsOptions({ noSemanticValidation: false, noSyntaxValidation: false });
  typescriptDefaults.setEagerModelSync(true);
  const uri = monaco.Uri.parse(fileName);
  const model = monaco.editor.createModel('', 'typescript', uri);
  model.setEOL(monaco.editor.EndOfLineSequence.LF);
  const editor = monaco.editor.create(document.querySelector('#editor') as HTMLElement, {
    model, minimap: { enabled: false }, automaticLayout: false, fontSize: 14
  });
  const getWorker = await getTypeScriptWorker();
  return {
    compilerVersion: typescriptVersion,
    async compile(source) {
      model.setValue(source);
      const worker = await getWorker(uri);
      const syntax = await worker.getSyntacticDiagnostics(fileName);
      const semantic = await worker.getSemanticDiagnostics(fileName);
      const emit = await worker.getEmitOutput(fileName);
      return compilation([...syntax, ...semantic], emit);
    },
    dispose() { editor.dispose(); model.dispose(); }
  };
}
