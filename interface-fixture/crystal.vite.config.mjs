import path from 'node:path';
import application from './vite.config.mjs';

export default { ...application, root: path.resolve('interface-fixture'), publicDir: false,
  build: { ...application.build, outDir: path.resolve('.interface-crystal-dist'),
    rollupOptions: { input: path.resolve('interface-fixture/crystal.html') } } };
