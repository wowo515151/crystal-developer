const MAX_RETRY_DISPLAY_MS = 24 * 60 * 60 * 1000;

export function searchableSources(sources = []) {
  return sources.filter(source => source && source.supported !== false && source.available !== false);
}

const AVAILABILITY_LABELS = new Map([
  ['live-provider', 'Live provider'],
  ['service-mediated-live', 'Live via project service'],
  ['retained-local', 'Retained local records'],
  ['unavailable-provider', 'Currently unavailable'],
]);

export function sourceAvailabilityLabel(source) {
  if (!source || typeof source !== 'object') return 'Source status unknown';
  if (source.supported === false) return 'Not implemented';
  if (source.available === false) return 'Currently unavailable';
  if (source.available !== true) return 'Availability unverified';

  if (source.availabilityMode !== undefined) {
    if (source.availabilityMode === 'unavailable-provider') return 'Availability metadata inconsistent';
    return AVAILABILITY_LABELS.get(source.availabilityMode) || 'Connection type unverified';
  }
  const endpoint = String(source?.endpoint || '');
  if (endpoint.startsWith('./')) return 'Retained local records';
  if (endpoint.startsWith('Approved fixed-origin')) return 'Live via project service';
  if (/^https:\/\//i.test(endpoint)) return 'Live provider';
  return 'Connection type unverified';
}

function listValue(value) {
  const values = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  return values.map(item => typeof item === 'string' ? item : item && typeof item === 'object' ? item.query || item.value || item.label : '')
    .filter(item => typeof item === 'string' && item.trim()).map(item => item.trim());
}

export function sourceQueryHint(source, broadText = false) {
  if (!source) return broadText
    ? 'Search all available sources. Related full-text mentions are opt-in and shown separately.'
    : 'Exact chemical identity is the default. Choose a provider to see its supported query types and examples.';
  const id = String(source.id || '').toLowerCase();
  let queryTypes = listValue(source.queryTypes);
  let examples = listValue(source.examples);
  if (!queryTypes.length && id === 'pubchem') queryTypes = ['compound name', 'molecular formula', 'CID'];
  if (!examples.length && id === 'pubchem') examples = ['water', 'H2O', '2244'];
  if (!queryTypes.length && id === 'rcsb-pdb') queryTypes = ['PDB entry ID in exact mode', 'full-text mentions in opt-in related mode'];
  if (!examples.length && id === 'rcsb-pdb') examples = ['1CRN'];
  if (id === 'nomad-molecular-levels') {
    if (!queryTypes.length) queryTypes = ['exact molecular formula', 'exact NOMAD entry ID'];
    if (!examples.length) examples = ['H2O', 'C6H6', 'C8H10N4O2'];
  }
  if (id === 'cafes-qm9-spatial') {
    if (!queryTypes.length) queryTypes = ['exact molecular formula', 'exact qm9_###### source ID'];
    if (!examples.length) examples = ['CH4', 'H3N', 'qm9_000001'];
  }
  if (!queryTypes.length && id.startsWith('optimade-')) queryTypes = ['exact reduced chemical formula', 'named phase only where validated for this provider'];
  if (!examples.length && id.startsWith('optimade-')) examples = ['Si', 'SiO2'];
  const parts = [];
  if (queryTypes.length) parts.push(`Accepts: ${queryTypes.join(', ')}.`);
  if (examples.length) parts.push(`Examples: ${examples.join(', ')}.`);
  if (id === 'rcsb-pdb') parts.push(broadText
    ? 'Full-text mentions are listed separately as related results.'
    : 'To search macromolecular text mentions, switch to full-text mode; exact mode requires a PDB ID.');
  else if (broadText) parts.push('Related full-text mentions appear separately from exact identity results.');
  if (id === 'nomad-molecular-levels') parts.push('Search an exact molecular formula or NOMAD entry ID (names are not indexed). Formula matches do not identify an isomer. Loads read calculation[0] at one source k-point and require its referenced system to be classified as molecule / cluster; displayed values are source energy levels, not spatial orbitals.');
  if (id === 'cafes-qm9-spatial') parts.push('Search exact element counts or a qm9_###### source ID; names are not indexed. A formula can return different source molecules/isomers. Results use the exact selected QM9 frame and the locally retained subset only.');
  return parts.join(' ') || (broadText
    ? 'Related full-text mentions appear separately from exact identity results.'
    : 'Use an exact name, formula, or provider identifier supported by this source.');
}

export function formatRetryDelay(milliseconds) {
  if (!Number.isFinite(milliseconds) || milliseconds < 0) return '';
  if (milliseconds === 0) return 'Retry is permitted now.';
  if (milliseconds >= MAX_RETRY_DISPLAY_MS) return 'Retry after 24 hours or later.';
  const seconds = Math.ceil(milliseconds / 1000);
  if (seconds < 60) return `Retry after about ${seconds} second${seconds === 1 ? '' : 's'}.`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `Retry after about ${minutes} minute${minutes === 1 ? '' : 's'}.`;
  const hours = Math.ceil(minutes / 60);
  return `Retry after about ${hours} hour${hours === 1 ? '' : 's'}.`;
}

function failureParts(item) {
  // Aggregate failures commonly wrap the actual provider error under `error`.
  // A typed outer DataSourceError, however, may intentionally refine its
  // cause (for example, a 2D/3D representation failure wrapping an HTTP 404).
  // Keep that outer classification instead of accidentally downgrading it.
  const error = item?.error ?? (item?.kind ? item : item?.cause ?? item);
  return {
    error,
    sourceId: item?.source ?? item?.sourceId ?? error?.source ?? null,
    kind: error?.kind ?? item?.kind ?? 'unknown',
    retryAfterMs: error?.retryAfterMs ?? item?.retryAfterMs ?? null,
    message: typeof error === 'string' ? error : error?.message ?? item?.message ?? '',
  };
}

function sourceName(sourceId, sources) {
  const value = sources.find(source => source.id === sourceId)?.name;
  return typeof value === 'string' && value.trim() ? value.trim() : typeof sourceId === 'string' ? sourceId : 'Data source';
}

export function formatSourceFailure(item, sources = []) {
  const failure = failureParts(item);
  const name = sourceName(failure.sourceId, sources);
  const retry = formatRetryDelay(failure.retryAfterMs);
  let reason;
  switch (failure.kind) {
    case 'rate-limit': reason = `The provider rate-limited this request. No automatic retry was made.${retry ? ` ${retry}` : ' Wait before retrying.'} You can narrow the search to this source or try later.`; break;
    case 'temporarily-unavailable': reason = `The provider is temporarily unavailable. ${retry || 'Try again later.'} You can search another available source.`; break;
    case 'authentication': reason = 'The provider requested authentication; this viewer does not collect credentials. Choose a public source or review the provider’s access guidance.'; break;
    case 'access-denied': reason = 'The provider denied access; the response does not identify the underlying access policy. Try another available source or review the provider’s access terms.'; break;
    case 'not-found': reason = 'The provider reported that the record or endpoint was not found. Check the query or identifier, then try another source.'; break;
    case 'missing-conformer': reason = 'PubChem has no 3D conformer and no usable 2D depiction for this compound. Try another CID or a different source.'; break;
    case 'network': reason = 'The browser request failed; connectivity and CORS causes cannot be distinguished. Try another source.'; break;
    case 'timeout': reason = 'The request timed out. Try again later or use another source.'; break;
    case 'aborted': reason = 'The request was cancelled.'; break;
    case 'unsupported-queryintent': reason = `This source cannot answer the requested query type. ${text(failure.message) || 'Use one of the query types and examples shown above.'}`; break;
    default: reason = text(failure.message) || 'The source request failed. Try another source.';
  }
  if (retry && !reason.includes(retry)) reason += ` ${retry}`;
  return `${name}: ${reason}`;
}

function text(value) { return typeof value === 'string' ? value.trim() : ''; }

export function formatSourceFailures(errors, sources = [], maxShown = 3) {
  const list = Array.isArray(errors) ? errors : [];
  const shown = list.slice(0, Math.max(0, Math.min(6, maxShown))).map(item => formatSourceFailure(item, sources));
  const remainder = list.length - shown.length;
  return { messages: shown, remainder, text: [...shown, ...(remainder > 0 ? [`${remainder} more source error${remainder === 1 ? '' : 's'} not shown.`] : [])].join(' ') };
}
