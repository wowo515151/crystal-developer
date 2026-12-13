import { readFileSync } from 'node:fs';
import { createContext, runInContext, SourceTextModule, SyntheticModule } from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/molstar-tmalign-runtime-fixtures.json', import.meta.url), 'utf8'));
export const input = Object.freeze({
  referenceCoordinatesAngstrom: Object.freeze(fixture.cases[0].reference.coordinatesAngstrom),
  movingCoordinatesAngstrom: Object.freeze(fixture.cases[0].moving.coordinatesAngstrom),
});
export const transform = Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 0, 1]);
export const pairs = Object.freeze([[0, 45], [2, 0]]);

export async function calculate() {
  const count = { calls: 0, transforms: 0 }, messages = [], listeners = new Map();
  const TMAlign = {
    Positions: { empty: size => ({ x: new Float64Array(size), y: new Float64Array(size), z: new Float64Array(size) }) },
    async compute({ a, b }) {
      count.calls += 1;
      if (a.x.length !== 46 || b.x.length !== 46) throw new Error('unexpected owned fixture point count');
      return { tmScoreA: 0.5, tmScoreB: 0.4, rmsd: 0.25, alignedLength: pairs.length,
        alignmentA: pairs.map(pair => pair[0]), alignmentB: pairs.map(pair => pair[1]), bTransform: transform };
    },
  };
  const Vec3 = { transformMat4(out, point, matrix) {
    count.transforms += 1;
    out[0] = point[0] * matrix[0] + point[1] * matrix[4] + point[2] * matrix[8] + matrix[12];
    out[1] = point[0] * matrix[1] + point[1] * matrix[5] + point[2] * matrix[9] + matrix[13];
    out[2] = point[0] * matrix[2] + point[1] * matrix[6] + point[2] * matrix[10] + matrix[14];
  } };
  const context = createContext({ TextEncoder,
    self: {
      addEventListener(name, listener) { const rows = listeners.get(name) || []; rows.push(listener); listeners.set(name, rows); },
      postMessage(message) { messages.push(structuredClone(message)); },
    },
  });
  const workerPath = fileURLToPath(new URL('../dataviewer/solvers/adapters/molstar-tmalign-worker.mjs', import.meta.url));
  const workerSource = readFileSync(workerPath, 'utf8');
  const workerModule = new SourceTextModule(workerSource, { context, identifier: pathToFileURL(workerPath).href });
  const linker = async (specifier, referencingModule) => {
    if (specifier === '../../../assets/solvers/molstar-5.13.0/lib/mol-math/linear-algebra/3d/tm-align.js') {
      return new SyntheticModule(['TMAlign'], function () { this.setExport('TMAlign', TMAlign); }, { context });
    }
    if (specifier === '../../../assets/solvers/molstar-5.13.0/lib/mol-math/linear-algebra/3d/vec3.js') {
      return new SyntheticModule(['Vec3'], function () { this.setExport('Vec3', Vec3); }, { context });
    }
    if (specifier === './molstar-tmalign-contract.mjs' || specifier === './molstar-view-contract.mjs') {
      const path = fileURLToPath(new URL(specifier, referencingModule.identifier));
      return new SourceTextModule(readFileSync(path, 'utf8'), { context, identifier: path });
    }
    throw new Error(`Unapproved candidate worker import: ${specifier}`);
  };
  await workerModule.link(linker);
  await workerModule.evaluate();
  context.__inputJson = JSON.stringify(input);
  const eventData = runInContext('JSON.parse(__inputJson)', context);
  for (const listener of listeners.get('message') || []) await listener({ data: { type: 'run', requestId: 1, input: eventData } });
  if (messages.length !== 1 || messages[0].type !== 'result') throw new Error(`candidate production worker failed: ${messages[0]?.message}`);
  return { count, result: messages[0].result };
}
