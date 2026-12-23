// Hosted parity harness only. The normal entry owns acquisition and the view.
globalThis.fetch = parent.fetch.bind(parent);
URL.createObjectURL = value => parent.URL.createObjectURL(value);
document.addEventListener('click', event => {
  if (event.target instanceof HTMLAnchorElement && event.target.hasAttribute('download')) event.preventDefault();
}, true);
const { view } = await import('./entry.mjs');
window.retainedChainACohort = () => view.retainedCohort();
