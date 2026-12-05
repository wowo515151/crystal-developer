// Assemble a private, minimal static site for the hosted solver pilot.
// The pinned OCL browser assets must already have been staged by the guarded
// hosted acquisition step. This script never downloads or executes packages.
import assert from 'node:assert/strict';
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';

assertHostedEnvironment();
const root = path.resolve('dist');
const solverRoot = path.join(root, 'dataviewer/solvers');
const assetsRoot = path.join(root, 'assets');
const sourceSolverRoot = path.resolve('dataviewer/solvers');
const viewerPath = path.resolve('node_modules/3dmol/build/3Dmol-min.js');

const viewerPackage = JSON.parse(readFileSync(path.resolve('node_modules/3dmol/package.json'), 'utf8'));
assert.equal(viewerPackage.name, '3dmol');
assert.equal(viewerPackage.version, '3.0.0', 'pilot requires the existing exact 3dmol lock pin');
assert.ok(existsSync(sourceSolverRoot) && lstatSync(sourceSolverRoot).isDirectory() && !lstatSync(sourceSolverRoot).isSymbolicLink());
assert.ok(existsSync(viewerPath) && lstatSync(viewerPath).isFile() && !lstatSync(viewerPath).isSymbolicLink());
assert.ok(existsSync(path.join(root, 'assets/solvers/packages.json')), 'guarded OCL package staging must precede site assembly');

mkdirSync(solverRoot, { recursive: true });
mkdirSync(assetsRoot, { recursive: true });
cpSync(sourceSolverRoot, solverRoot, { recursive: true, dereference: false, errorOnExist: false, force: false });
cpSync(viewerPath, path.join(assetsRoot, 'dataviewer-3dmol.js'), { errorOnExist: true, force: false });
writeFileSync(path.join(root, 'index.html'), '<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0; url=dataviewer/solvers/?solver=openchemlib-mmff94"><title>Private solver pilot</title><a href="dataviewer/solvers/?solver=openchemlib-mmff94">Open molecular solver pilot</a>\n', { flag: 'wx' });
console.log(JSON.stringify({ state: 'private-solver-pilot-site-assembled', files: 'solver shell + pinned OCL assets + existing pinned 3dmol only' }));
