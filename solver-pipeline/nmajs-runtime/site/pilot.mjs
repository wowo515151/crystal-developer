import { createOwnedTimeout } from './owned-timeout.mjs';

const inputField = document.querySelector('#input');
const runButton = document.querySelector('#run');
const cancelButton = document.querySelector('#cancel');
const clearButton = document.querySelector('#clear');
const status = document.querySelector('#status');
const output = document.querySelector('#result');
const viewerNode = document.querySelector('#viewer');
let generation = 0;
let worker;
let viewer;
const workerTimeout = createOwnedTimeout();

function setRunning(value) {
  runButton.disabled = value;
  cancelButton.disabled = !value;
}

function validateInput(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Input must be a JSON object.');
  const points = value.coordinatesAngstrom;
  if (!Array.isArray(points) || points.length < 2 || points.length > 64) throw new Error('Provide between 2 and 64 coordinate triples.');
  if (!points.every(point => Array.isArray(point) && point.length === 3 && point.every(number => typeof number === 'number' && Number.isFinite(number)))) {
    throw new Error('Every coordinate must be a finite x, y, z triple.');
  }
  if (typeof value.cutoffAngstrom !== 'number' || !Number.isFinite(value.cutoffAngstrom) || value.cutoffAngstrom <= 0 || value.cutoffAngstrom > 100) {
    throw new Error('Cutoff must be finite and between 0 and 100 angstrom.');
  }
  if (!Number.isInteger(value.modeCount) || value.modeCount < 1 || value.modeCount >= points.length) {
    throw new Error('Mode count must be an integer from 1 to node count minus one.');
  }
  const name = typeof value.name === 'string' && /^[a-z0-9-]{1,48}$/iu.test(value.name) ? value.name : 'input-network';
  return { name, coordinatesAngstrom: points, cutoffAngstrom: value.cutoffAngstrom, modeCount: value.modeCount };
}

function drawResult(input, result) {
  if (!globalThis.$3Dmol) throw new Error('The pinned 3D viewer did not load.');
  if (!viewer) viewer = $3Dmol.createViewer(viewerNode, { backgroundColor: '#ffffff' });
  viewer.removeAllShapes();
  viewer.removeAllLabels();
  const max = Math.max(...result.relativeMeanSquareFluctuations, 1e-8);
  for (const [a, b] of result.contacts) {
    const start = input.coordinatesAngstrom[a];
    const end = input.coordinatesAngstrom[b];
    viewer.addLine({ start: { x: start[0], y: start[1], z: start[2] }, end: { x: end[0], y: end[1], z: end[2] }, color: '#6b7c93', linewidth: 3 });
  }
  input.coordinatesAngstrom.forEach((point, index) => {
    const level = result.relativeMeanSquareFluctuations[index] / max;
    viewer.addSphere({ center: { x: point[0], y: point[1], z: point[2] }, radius: 0.22 + 0.32 * Math.sqrt(level), color: `#${Math.round(50 + 180 * level).toString(16).padStart(2, '0')}65d5`, opacity: 0.92 });
    viewer.addLabel(String(index + 1), { position: { x: point[0], y: point[1], z: point[2] }, backgroundColor: '#172b4d', fontColor: '#ffffff', fontSize: 12 });
  });
  viewer.zoomTo();
  viewer.render();
}

runButton.addEventListener('click', () => {
  workerTimeout.clear();
  generation++;
  const thisGeneration = generation;
  worker?.terminate();
  worker = undefined;
  let input;
  try {
    if (inputField.value.length > 16_000) throw new Error('Input exceeds the 16 KB limit.');
    let parsed;
    try {
      parsed = JSON.parse(inputField.value);
    } catch {
      throw new Error('Input must be a JSON object.');
    }
    input = validateInput(parsed);
  } catch (error) {
    setRunning(false);
    status.textContent = error instanceof Error ? error.message : 'Invalid JSON input.';
    output.textContent = 'No result.';
    document.documentElement.dataset.calculation = 'failed';
    return;
  }
  output.textContent = 'Waiting for the browser-local nmaJS engine…';
  status.textContent = 'Loading pinned local WASM; coordinates remain in this browser.';
  document.documentElement.dataset.calculation = 'running';
  setRunning(true);
  worker = new Worker('./nmajs-worker.js');
  workerTimeout.start(thisGeneration, owner => {
    if (owner !== generation) return;
    generation++;
    worker?.terminate();
    worker = undefined;
    setRunning(false);
    status.textContent = 'Calculation exceeded the 30 second limit; worker terminated.';
    output.textContent = 'No result.';
    document.documentElement.dataset.calculation = 'failed';
  });
  let sent = false;
  worker.addEventListener('message', event => {
    if (thisGeneration !== generation) return;
    if (event.data?.type === 'ready' && !sent) {
      sent = true;
      worker?.postMessage({ type: 'run', requestId: thisGeneration, input });
    } else if (event.data?.type === 'result' && event.data.requestId === thisGeneration) {
      workerTimeout.clear(thisGeneration);
      try {
        drawResult(input, event.data.result);
        output.textContent = JSON.stringify(event.data.result, null, 2);
        status.textContent = 'GNM completed locally in the browser.';
        document.documentElement.dataset.calculation = 'passed';
      } catch (error) {
        status.textContent = error instanceof Error ? error.message : 'Viewer rendering failed.';
        document.documentElement.dataset.calculation = 'failed';
      } finally {
        setRunning(false);
        worker?.terminate();
        worker = undefined;
      }
    } else if (event.data?.type === 'error') {
      workerTimeout.clear(thisGeneration);
      status.textContent = String(event.data.message || 'nmaJS runtime failed.').slice(0, 240);
      output.textContent = 'No result.';
      document.documentElement.dataset.calculation = 'failed';
      setRunning(false);
      worker?.terminate();
      worker = undefined;
    }
  });
  worker.addEventListener('error', () => {
    if (thisGeneration !== generation) return;
    workerTimeout.clear(thisGeneration);
    status.textContent = 'The browser worker failed while initializing or calculating.';
    output.textContent = 'No result.';
    document.documentElement.dataset.calculation = 'failed';
    setRunning(false);
    worker?.terminate();
    worker = undefined;
  }, { once: true });
});

cancelButton.addEventListener('click', () => {
  workerTimeout.clear();
  generation++;
  worker?.terminate();
  worker = undefined;
  setRunning(false);
  status.textContent = 'Calculation cancelled; worker terminated.';
  document.documentElement.dataset.calculation = 'cancelled';
});

clearButton.addEventListener('click', () => {
  workerTimeout.clear();
  generation++;
  worker?.terminate();
  worker = undefined;
  setRunning(false);
  output.textContent = 'No result.';
  status.textContent = 'Cleared.';
  document.documentElement.dataset.calculation = 'cleared';
  if (viewer) { viewer.clear(); viewer.render(); }
});
