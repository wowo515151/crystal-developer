import path from 'node:path';
import base from '../apps/web/vite.config.mjs';

// Hosted-only loopback profile. The ordinary release configuration remains HTTPS-only.
const commit = process.env.GITHUB_SHA;
if (!/^[a-f0-9]{40}$/.test(commit ?? '')) throw new Error('Hosted source identity required');
export default {
  ...base,
  define: {
    __CRYSTAL_R1_ENABLED__: 'true', __CRYSTAL_ALLOW_LOOPBACK_TEST__: 'true',
    __CRYSTAL_RELEASE_IDENTITY__: JSON.stringify({ releaseId: 'hosted-candidate:' + commit,
      sourceCommit: commit, sdkVersion: '0.1.0', runtimeVersion: '0.32.0' }),
  },
  build: { ...base.build, outDir: path.resolve('.leg-workbench-dist'),
    rollupOptions: { input: { workbench: path.resolve('apps/web/index.html'),
      renderer: path.resolve('apps/web/leg-view-fixture.html') } } },
};
