const labels = Object.freeze({
  'water-b3lyp-631gstar': 'Water archived fields',
  'methane-b3lyp-631gstar': 'Methane archived fields',
  'ammonia-b3lyp-631gstar': 'Ammonia archived fields',
  'carbon-dioxide-b3lyp-631gstar': 'Carbon dioxide archived fields',
  'benzene-b3lyp-631gstar': 'Benzene archived fields',
  'hydrogen-b3lyp-631gstar': 'Hydrogen archived fields',
  'diamond-lda-gth-szv': 'Diamond archived fields',
  'materialscloud-nio-down-projectors': 'NiO spin-down projector',
});

export function publicUnavailableEntries(manifest) {
  const availability = manifest?.publicAvailability;
  if (availability === undefined) return [];
  if (availability?.profile !== 'al-only-v1' || !Array.isArray(availability.withheld)) {
    throw new Error('Public field availability metadata is invalid.');
  }
  const entries = availability.withheld;
  if (entries.length !== Object.keys(labels).length || new Set(entries.map(item => item?.id)).size !== entries.length
    || entries.some(item => !Object.hasOwn(labels, item?.id) || item.status !== 'unavailable'
      || manifest.datasets.some(dataset => dataset.id === item.id))) {
    throw new Error('Public field availability metadata conflicts with the published inventory.');
  }
  return entries.map(item => ({ id: item.id, label: labels[item.id],
    reason: item.id === 'materialscloud-nio-down-projectors' ? 'Source eligibility review is pending.'
      : 'Raw-data republication rights have not been established.' }));
}

export function renderPublicAvailability(manifest, panel, list) {
  const entries = publicUnavailableEntries(manifest);
  list.replaceChildren();
  for (const entry of entries) {
    const item = list.ownerDocument.createElement('li');
    item.dataset.withheldId = entry.id;
    item.textContent = `${entry.label} · Unavailable. ${entry.reason}`;
    list.append(item);
  }
  panel.hidden = entries.length === 0;
}
