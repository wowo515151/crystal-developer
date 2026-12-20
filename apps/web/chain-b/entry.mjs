import { mountCapturedChainB } from './view.mjs';
import { mountChainDCaptureSource } from '../chain-d/capture-source.mjs';
let view;
export const chainBSource = mountChainDCaptureSource(document.getElementById('chain-b-capture'), {
  onCaptureChange: cids => view?.setCaptureOptions(cids)
});
view = mountCapturedChainB(document.getElementById('chain-b-root'), { getCapture: cid => chainBSource.getCapture(cid) });
export const chainBView = view;
