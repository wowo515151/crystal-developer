import { readFile, stat } from 'node:fs/promises';
import { compareMgoIndependentReference } from '../../../packages/chains/src/mgo-independent-reference.ts';
const paths = [
  new URL('../../../packages/ceramics/data/mgo-speziale-2001-eos.json', import.meta.url),
  new URL('../../../packages/ceramics/data/mgo-li-2006-independent.json', import.meta.url)
];
export async function compareNativeMgoIndependent(signal) {
  const texts = [];
  for (const [i, path] of paths.entries()) {
    if (signal?.aborted) throw Object.assign(Error('Cancelled.'), { code: 'CANCELLED' });
    try {
      const info = await stat(path);
      if (!info.isFile() || info.size !== [1477, 2144][i]) throw Error();
      texts.push(new TextDecoder('utf-8', { fatal: true }).decode(await readFile(path, { signal })));
    } catch {
      throw Object.assign(Error('Reference unavailable.'), { code: signal?.aborted ? 'CANCELLED' : 'COVERAGE_UNAVAILABLE' });
    }
  }
  return compareMgoIndependentReference(texts[0], texts[1], signal);
}
