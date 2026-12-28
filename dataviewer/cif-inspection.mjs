import { fractionalToCartesian, inspectCifScalars, parseCIF } from './crystal/lattice.mjs';

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const PAGE_SIZE = 200;

async function sourceDigest(bytes) {
  if (!globalThis.crypto?.subtle) throw new Error('SHA-256 evidence hashing is unavailable.');
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, '0')).join('');
}

function inspectDecodedCif({ fileName, text, bytes }) {
  if (bytes.byteLength < 1 || bytes.byteLength > MAX_FILE_BYTES) {
    throw new Error('CIF input must be nonempty and no larger than 2 MiB.');
  }
  const parseText = text.replace(/^\uFEFF/u, '');
  const cellTags = ['_cell_length_a', '_cell_length_b', '_cell_length_c',
    '_cell_angle_alpha', '_cell_angle_beta', '_cell_angle_gamma'];
  const cellTokens = inspectCifScalars(parseText, cellTags);
  if (cellTokens.some(item => ['duplicate', 'looped'].includes(item.status))) {
    throw new Error('CIF cell scalars are duplicated or appear in a loop.');
  }
  const structure = parseCIF(parseText);
  const cellTokenLines = cellTokens.filter(item => item.status === 'unique').map(item => item.tag + ' ' + item.value);
  return Promise.resolve(sourceDigest(bytes)).then(sourceSHA256 => ({
    provenance: { kind: 'user-provided', fileName, rights: 'unassessed' },
    sourceText: text,
    sourceSHA256,
    sourceBytes: bytes.byteLength,
    cellTokenLines,
    orderedSites: structure.sourceSites.map((site, sourceIndex) => ({
      sourceIndex, element: site.element, fractional: [...site.fractional], occupancy: site.occupancy,
    })),
    structure,
  }));
}

function hasUnpairedSurrogate(text) {
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      index++;
    } else if (code >= 0xdc00 && code <= 0xdfff) return true;
  }
  return false;
}

/** Inspect bounded CIF text while retaining its exact UTF-8 source and site order. */
export async function inspectCifText(text, { fileName = 'provided.cif' } = {}) {
  if (typeof text !== 'string') throw new Error('CIF input must be text.');
  if (hasUnpairedSurrogate(text)) throw new Error('CIF text contains an unpaired UTF-16 surrogate.');
  const bytes = new TextEncoder().encode(text);
  return inspectDecodedCif({ fileName, text, bytes });
}

export async function inspectCifFile(file) {
  if (!file || typeof file.name !== 'string' || !/\.(?:cif|mmcif)$/iu.test(file.name)) {
    throw new Error('Choose a .cif or .mmcif file.');
  }
  if (!Number.isSafeInteger(file.size) || file.size < 1 || file.size > MAX_FILE_BYTES) {
    throw new Error('CIF file must be nonempty and no larger than 2 MiB.');
  }
  const bytes = await file.arrayBuffer();
  if (bytes.byteLength !== file.size) throw new Error('CIF file size changed while reading.');
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { throw new Error('CIF file must contain valid UTF-8 text.'); }
  return inspectDecodedCif({ fileName: file.name, text, bytes });
}

function mountInspection() {
  const element = id => document.getElementById(id);
  const input = element('cif-file'), status = element('status'), result = element('result');
  const details = element('details'), warnings = element('warnings'), sites = element('sites');
  const previous = element('previous'), next = element('next'), range = element('range');
  let request = 0, current = null, offset = 0;
  const appendText = (parent, tag, value) => {
    const node = document.createElement(tag);
    node.textContent = String(value);
    parent.append(node);
    return node;
  };
  const coordinates = values => values.join(', ');
  function showPage() {
    if (!current) return;
    const { cell, sites: parsed } = current.structure;
    sites.replaceChildren();
    const end = Math.min(offset + PAGE_SIZE, parsed.length);
    for (let index = offset; index < end; index++) {
      const site = parsed[index], row = document.createElement('tr');
      for (const value of [index + 1, site.element, coordinates(site.fractional), coordinates(fractionalToCartesian(cell, site.fractional))]) {
        appendText(row, 'td', value);
      }
      sites.append(row);
    }
    range.textContent = `${offset + 1}–${end} of ${parsed.length}`;
    previous.disabled = offset === 0;
    next.disabled = end === parsed.length;
  }
  previous.addEventListener('click', () => { if (offset > 0) { offset = Math.max(0, offset - PAGE_SIZE); showPage(); } });
  next.addEventListener('click', () => { if (current && offset + PAGE_SIZE < current.structure.sites.length) { offset += PAGE_SIZE; showPage(); } });
  input.addEventListener('change', async () => {
    const token = ++request, file = input.files?.[0];
    current = null; offset = 0; result.hidden = true;
    details.replaceChildren(); warnings.replaceChildren(); sites.replaceChildren();
    element('cell').textContent = '';
    if (!file) { status.textContent = 'No file selected.'; return; }
    status.textContent = 'Reading local file…';
    try {
      const inspected = await inspectCifFile(file);
      if (token !== request) return;
      current = inspected;
      const { provenance, structure } = inspected;
      for (const [label, value] of [
        ['File', provenance.fileName], ['Source', provenance.kind], ['Rights', provenance.rights],
        ['Listed asymmetric sites', structure.asymmetricSiteCount], ['Parsed sites', structure.sites.length],
      ]) {
        const row = document.createElement('div');
        appendText(row, 'dt', label); appendText(row, 'dd', value); details.append(row);
      }
      for (const warning of structure.warnings) appendText(warnings, 'li', warning);
      if (!structure.warnings.length) appendText(warnings, 'li', 'No parser warnings. This does not establish scientific validity.');
      element('cell').textContent = structure.cell.vectors.map(coordinates).join('\n');
      showPage(); result.hidden = false; status.textContent = 'Local file parsed.';
    } catch (error) {
      if (token !== request) return;
      current = null; result.hidden = true;
      status.textContent = `Unable to inspect file: ${error instanceof Error ? error.message : 'Unknown error'}`;
    }
  });
}

if (typeof document !== 'undefined') mountInspection();
