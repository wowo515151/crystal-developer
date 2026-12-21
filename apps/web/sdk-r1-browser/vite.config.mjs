import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = path.dirname(fileURLToPath(import.meta.url));
export default { root, publicDir: false, base: '/crystal-developer/', worker: { format: 'es' },
  build: { outDir: path.resolve(root, '../../../.sdk-r1-browser-dist'), emptyOutDir: false, assetsInlineLimit: 0, sourcemap: false } };
