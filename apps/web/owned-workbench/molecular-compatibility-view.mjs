import catalogueText from '../../../packages/data/src/pubchem-usability-catalogue.json' with { type: 'json' };
import { createPubChemUsabilityCatalogue } from '../../../packages/sdk/src/pubchem-usability-catalogue.mjs';

const service = createPubChemUsabilityCatalogue({ readCatalogueText: async () => JSON.stringify(catalogueText, null, 2) + '\n' });
const labels = Object.freeze({
  QUERY_HELD_OUT: 'Held out; not searched or scored.',
  NO_CANDIDATE: 'Search returned no candidate.',
  NO_RETAINED_FOLLOWUP: 'Candidate observed; no retained item followup.',
  SOURCE_RIGHTS_UNASSESSED: 'Item-specific rights evidence is absent; reuse remains withheld.',
  REQUIRED_DIMENSION_UNAVAILABLE: 'Required source dimension is unavailable.',
  RETAINED_SDF_BODY_ABSENT: 'Retained SDF body is unavailable.',
  RETAINED_ISOMERIC_SMILES_ABSENT: 'Retained isomeric SMILES is unavailable.',
  SOURCE_RECORD_UNAVAILABLE: 'No matching source summary is retained.'
});

export function mountMolecularCompatibility(host) {
  const field = key => host.querySelector('[data-molecular="' + key + '"]');
  let generation = 0;
  function clear(message = 'Filters changed. Inspect choices again.') {
    generation++;
    field('output').hidden = true;
    field('summary').textContent = '';
    field('rows').replaceChildren();
    field('status').textContent = message;
  }
  function currentFilter() {
    const group = field('group').value;
    const challengeTag = field('challenge').value;
    const methodId = field('method').value;
    const direction = field('direction').value;
    return { ...(group ? { group } : {}), ...(challengeTag ? { challengeTag } : {}),
      ...(methodId ? { methodId } : {}), direction };
  }
  function displayRow(row, group, ticket) {
    const tr = host.ownerDocument.createElement('tr');
    const values = [row.group ?? group, String(row.position), row.challengeTag,
      row.searched ? 'searched' : 'not searched', row.candidate ? 'candidate' : 'no candidate',
      row.followedUp ? 'followed up' : 'no followup', row.dimension === null ? 'unknown' : String(row.dimension) + 'D',
      labels[row.firstFailure] ?? 'No blocking prerequisite reported.',
      row.methodChecks.length ? row.methodChecks.map(check => check.methodId + ': ' +
        (check.firstFailure === null ? 'eligible' : check.firstFailure)).join(' · ') : 'No item followup; methods not inspected.'];
    for (const value of values) {
      const td = host.ownerDocument.createElement('td'); td.textContent = value; tr.append(td);
    }
    const detailCell = host.ownerDocument.createElement('td');
    const button = host.ownerDocument.createElement('button');
    button.type = 'button'; button.textContent = 'Explain hold';
    button.addEventListener('click', async () => {
      if (ticket !== generation) return;
      button.disabled = true;
      try {
        const detail = await service.inspect({ group, position: row.position });
        if (ticket !== generation) return;
        let output = tr.querySelector('output');
        if (!output) { output = host.ownerDocument.createElement('output'); tr.append(output); }
        output.textContent = detail.holdDetails.explanation;
      } catch {
        if (ticket === generation) field('status').textContent = 'Hold details unavailable; refresh the filtered choice list.';
      } finally { if (ticket === generation) button.disabled = false; }
    });
    detailCell.append(button); tr.append(detailCell);
    return tr;
  }
  async function inspect() {
    const ticket = ++generation;
    field('output').hidden = true;
    field('rows').replaceChildren();
    field('status').textContent = 'Checking pinned, non-identifying compatibility choices.';
    try {
      const result = await service.list(currentFilter());
      if (ticket !== generation) return;
      const body = host.ownerDocument.createDocumentFragment();
      const selectedGroup = field('group').value;
      for (const row of result.rows) body.append(displayRow(row, row.group, ticket));
      field('rows').replaceChildren(body);
      const counts = result.accounting;
      field('summary').textContent = result.direction + ' · ' + counts.requestedRows + ' rows · ' +
        counts.candidateRows + ' candidates · ' + counts.followedUpRows + ' followups · ' +
        counts.rightsPermittedRows + ' with rights permission · ' + counts.methodEligibleRows + ' method eligible. No provider, parser, solver or execution method ran.';
      field('output').hidden = false;
      field('status').textContent = 'Pinned choices inspected. Query text and source identifiers are not displayed.';
    } catch (error) {
      if (ticket === generation) field('status').textContent = error?.code === 'DATA_DIGEST'
        ? 'Pinned choice data failed its digest check.' : 'Compatibility choices unavailable.';
    }
  }
  for (const key of ['group', 'challenge', 'method', 'direction'])
    field(key).addEventListener('change', () => clear());
  field('inspect').addEventListener('click', inspect);
  field('clear').addEventListener('click', () => {
    for (const key of ['group', 'challenge', 'method']) field(key).value = '';
    field('direction').value = 'record-first';
    clear('Filters and results cleared.');
  });
  return Object.freeze({ clear: () => clear('View cleared.') });
}
