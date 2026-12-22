import { mountChainF } from './view.mjs';

async function request(path, signal, value) {
  const response = await fetch(path, value === undefined ? { signal } : {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value)
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error?.message ?? 'Local request failed.');
  return body;
}
mountChainF(document.getElementById('chain-f-root'), {
  prepareReplay: (project, signal) => request('/chain-f/prepare-replay', signal, { project }),
  choices: signal => request('/chain-f/cases', signal),
  run: (studyId, unknowns, signal) => request('/chain-f/run', signal, { studyId, unknowns }),
  inspect: (project, signal) => request('/chain-f/inspect', signal, { project }),
  compare: (value, signal) => request('/chain-f/compare', signal, value),
  inspectComparison: (project, signal) => request('/chain-f/inspect-comparison', signal, { project })
});
