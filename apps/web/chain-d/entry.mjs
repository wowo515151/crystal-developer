import { mountChainD } from './view.mjs';
import { mountChainDCaptureSource } from './capture-source.mjs';

let view;
export const chainDSource = mountChainDCaptureSource(document.getElementById('chain-d-capture'), {
  onCaptureChange: cids => view?.setCaptureOptions(cids)
});
view = mountChainD(document.getElementById('chain-d-root'), { getCapture: cid => chainDSource.getCapture(cid) });
export const chainDView = view;
