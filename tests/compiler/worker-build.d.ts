import type { ImportGlobFunction } from 'vite/types/importGlob.d.ts';

// Dedicated Workers use Vite's documented glob transform, without importing
// window-only Worker/SharedWorker constructor declarations from vite/client.
declare global { interface ImportMeta { glob: ImportGlobFunction } }
