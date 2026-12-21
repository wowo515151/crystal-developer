import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = path.dirname(fileURLToPath(import.meta.url));
export default { root, base: '/crystal-developer/', worker: { format: 'es' },
  build: { outDir: path.resolve(root, '../../../.sdk-browser-dist'), emptyOutDir: false, assetsInlineLimit: 0, sourcemap: false } };
