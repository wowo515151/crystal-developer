const safePath = value => typeof value === 'string' && /^[A-Za-z0-9_./-]+$/.test(value) &&
  value.split('/').every(part => part && part !== '.' && part !== '..');

function addItem(target, value, label) {
  if (!value || typeof value !== 'object' || !safePath(value.path))
    throw new Error(`WORKBENCH_MEMBER_PATH: ${label}`);
  target.push(value);
}

export function ownedWorkbenchMemberDefinitions(manifest) {
  if (manifest?.version !== 1 || !Array.isArray(manifest.modules) || !manifest.modules.length)
    throw new Error('WORKBENCH_MANIFEST_SCHEMA');
  const result = [];
  for (const key of ['modules','assets','browserWorkers','notices']) {
    if (manifest[key] !== undefined && !Array.isArray(manifest[key])) throw new Error(`WORKBENCH_${key}_SCHEMA`);
    for (const item of manifest[key] ?? []) addItem(result, item, key);
  }
  for (const key of ['entry','html','style']) if (manifest[key]) addItem(result, manifest[key], key);
  for (const [key, item] of Object.entries(manifest.standalone ?? {})) addItem(result, item, `standalone.${key}`);
  if (manifest.standaloneChainB !== undefined) {
    const chainB = manifest.standaloneChainB;
    const items = Array.isArray(chainB) ? chainB : chainB && typeof chainB === 'object' ? Object.values(chainB) : null;
    if (!items?.length) throw new Error('WORKBENCH_STANDALONE_CHAIN_B_HTML');
    for (const item of items) addItem(result, item, 'standaloneChainB');
    if (!items.some(item => item.path === 'apps/web/chain-b/index.html'))
      throw new Error('WORKBENCH_STANDALONE_CHAIN_B_HTML');
  }
  const paths = result.map(item => item.path);
  if (new Set(paths).size !== paths.length) throw new Error('WORKBENCH_MEMBER_MALFORMED_OR_DUPLICATE');
  return result;
}

export function ownedWorkbenchMemberPaths(manifest) {
  return ownedWorkbenchMemberDefinitions(manifest).map(item => item.path);
}
