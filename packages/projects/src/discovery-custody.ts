import { canonical, freeze, hash, object, parseJSON } from '../../imports/src/json.ts';
import { sha256Text } from '../../chains/src/sha256.ts';

const format = 'generated-discovery-source-inventory@1';
const digest = (value: unknown) => sha256Text(canonical(value));
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function files(value: unknown): Record<string, string> {
  const entries = isRecord(value) ? Object.entries(value) : [];
  if (!entries.length || entries.length > 128) throw Error('INVALID_MEMBER_COUNT');
  for (const [path, pin] of entries) {
    if (!/^(packages|apps\/headless\/src)\/[a-zA-Z0-9_./-]+\.(ts|mjs)$/.test(path) ||
        path.split('/').some(part => !part || part === '.' || part.includes('..'))) throw Error('INVALID_MEMBER');
    hash(pin);
  }
  return value as Record<string, string>;
}

function inventory(value: unknown) {
  const manifest = object(value, ['format', 'files']);
  if (manifest.format !== format) throw Error('UNKNOWN_SOURCE_FORMAT');
  return { format, files: files(manifest.files) };
}

// The caller supplies observations separately. Nothing in the archive is a custody pin.
export function discoveryObservation(text?: string) {
  if (text === undefined) return null;
  const row = object(parseJSON(text), ['schema', 'archiveSHA256', 'recordedSessionSHA256',
    'currentSessionSHA256', 'current', 'rawFiles', 'projectedFiles', 'currentRequestSHA256'], ['projectedFiles','currentRequestSHA256']);
  if (row.schema !== 'discovery-source-observation@1') throw Error('UNKNOWN_OBSERVATION');
  for (const key of ['archiveSHA256','recordedSessionSHA256','currentSessionSHA256']) hash(row[key]);
  const request = row.currentRequestSHA256;
  if (request !== undefined) hash(request);
  return { currentRequestSHA256: typeof request === 'string' ? request : null, archiveSHA256: row.archiveSHA256, recordedSessionSHA256: row.recordedSessionSHA256,
    currentSessionSHA256: row.currentSessionSHA256, current: inventory(row.current),
    raw: files(row.rawFiles), projected: row.projectedFiles === undefined ? {} : files(row.projectedFiles) };
}

type Observation = ReturnType<typeof discoveryObservation>;
const session = 'apps/headless/src/project-session.ts';

/** Compare declarations only. Never resolve the paths, read host files, or fold line endings. */
export async function compareDiscoverySource(value: unknown, observed: Observation, rawArchiveSHA256: string) {
  const reasons = ['historical-declaration-only', 'rights-unverified', 'runtime-unverified', 'migration-unqualified'];
  const custody = !observed ? 'missing' : observed.archiveSHA256 === rawArchiveSHA256 ? 'caller-pin-matched' : 'caller-pin-mismatch';
  if (custody !== 'caller-pin-matched') reasons.push('archive-custody-' + (observed ? 'mismatch' : 'missing'));
  const selected = !observed ? 'missing' :
    observed.recordedSessionSHA256 === observed.currentSessionSHA256 ? 'declared-same' : 'changed';
  if (selected !== 'declared-same') reasons.push('selection-session-' + selected);
  const currentSHA256 = observed ? await digest(observed.current) : null;
  const base = { authority: 'none', resumeAllowed: false, cacheReuseAllowed: false, rightsGranted: false,
    custody, selectionSession: selected, currentSHA256, reasons };
  let prior;
  try {
    if (isRecord(value) && Object.hasOwn(value, 'manifest')) {
      prior = inventory(value.manifest);
      object(value, ['format','manifest','sha256','runtime'], ['runtime']);
      if (value.format !== format || value.sha256 !== await digest(prior)) throw Error('INVENTORY_MISMATCH');
    } else prior = inventory(value);
  } catch {
    reasons.push('invalid-or-unsupported-source');
    return freeze({ ...base, declaredSHA256: null, members: [] });
  }
  const declaredSHA256 = await digest(prior);
  if (!observed) reasons.push('current-inventory-missing');
  else if (currentSHA256 !== declaredSHA256) reasons.push('source-version-changed');
  if (observed?.projected && Object.keys(observed.projected).length) reasons.push('projection-is-diagnostic');
  const names = new Set([...Object.keys(prior.files), ...Object.keys(observed?.current.files ?? {}),
    ...Object.keys(observed?.raw ?? {}), ...Object.keys(observed?.projected ?? {})]);
  const members = [...names].sort().map(path => {
    const declared = prior.files[path] ?? null, current = observed?.current.files[path] ?? null;
    const raw = observed?.raw[path] ?? null, projected = observed?.projected[path] ?? null;
    const issues: string[] = [];
    if (!declared) issues.push('undeclared-member');
    if (!current) issues.push('current-member-missing');
    if (!raw) issues.push('raw-member-missing');
    if (declared && current && declared !== current) issues.push('declaration-drift');
    if (raw && declared && raw !== declared) issues.push('archive-raw-mismatch');
    if (raw && current && raw !== current) issues.push('current-raw-mismatch');
    if (raw && projected && raw !== projected && (projected === declared || projected === current))
      issues.push('projection-only-match');
    if (projected && !raw) issues.push('projection-without-raw');
    if (path === session && issues.length) issues.push('project-session-drift');
    return { path, declared, current, raw, projected, issues };
  });
  if (members.some(member => member.issues.length)) reasons.push('source-members-unresolved');
  return freeze({ ...base, declaredSHA256, members });
}


/** Structured declarations in the source snapshot and inputs. Never evaluate source code. */
export function discoveryDeclaration(value: unknown): unknown {
  const declarations: unknown[] = [];
  let migration = false;
  function collect(item: unknown, inDocument = false) {
    if (Array.isArray(item)) { for (const member of item) collect(member, inDocument); return; }
    if (typeof item === 'string' && !inDocument && ['{','['].includes(item.trimStart()[0]) &&
        /discovery|[Ii]nventory|[Mm]igration|\\u/.test(item)) {
      try { collect(parseJSON(item), true); } catch { migration = true; }
      return;
    }
    if (!isRecord(item)) return;
    if (typeof item.format === 'string' && item.format.startsWith('generated-discovery-source-inventory@')) {
      declarations.push(item);
      return;
    }
    if (item.kind === 'generated-discovery-evidence') {
      declarations.push(isRecord(item.dependencies) ? item.dependencies.source : {});
      return;
    }
    for (const [key, child] of Object.entries(item)) {
      if (key === 'discoveryInventory') declarations.push(child);
      else if (['sourceInventorySHA256','sourceMigration','byteMigration'].includes(key)) migration = true;
      else collect(child, inDocument);
    }
  }
  collect(value);
  if (!declarations.length && !migration) return null;
  return declarations.length === 1 && !migration ? declarations[0] ?? {} : {};
}
