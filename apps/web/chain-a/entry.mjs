import { mountChainA } from './view.mjs';

const view = mountChainA(document.getElementById('chain-a-root'), { portable: 'file' });
try {
  const response = await fetch('/retained-cohort.json');
  if (!response.ok) throw Error('Retained cohort unavailable');
  view.setCapture(await response.json());
} catch (error) { view.setCapture(null, error.message); }
