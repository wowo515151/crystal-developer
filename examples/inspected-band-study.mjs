import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { inspectMaterialsProjectBands } from '../packages/sdk/src/materials-project-bands.mjs';

const root = new URL('./', import.meta.url);
const hash = text => createHash('sha256').update(text).digest('hex');

// Both requests come from the documented fabricated fixture. The second
// projection-free request is an energy-only sibling with its own exact-byte
// digest and independently retained source/method/rights pins.
export async function loadInspectedBandStudy() {
  const slicePath = fileURLToPath(new URL('materials-project-bands-synthetic-slice.json', root));
  const receiptPath = fileURLToPath(new URL('materials-project-bands-synthetic-receipt.json', root));
  const sourceText = await readFile(slicePath, 'utf8');
  const receipt = JSON.parse(await readFile(receiptPath, 'utf8'));
  const base = JSON.parse(sourceText);
  const energy = structuredClone(base);
  energy.orbitals = null;
  energy.projections = null;
  energy.sourceIndices.orbitals = null;
  delete energy.projectorDefinition;
  const energyText = JSON.stringify(energy);
  const energyRequest = {
    expected: {
      materialId: energy.materialId,
      taskId: energy.taskId,
      structureSHA256: energy.structureSHA256,
      exportSHA256: hash(energyText),
      methodSHA256: energy.methodSHA256,
      sourceSHA256: energy.sourceSHA256,
      rightsSHA256: energy.rightsSHA256,
      sourcePoint: {
        spin: 'nonpolarized', sampling: 'line', bandIndex: 14, kIndex: 58,
        kFractional: [0, 0, 0], energyEV: 2, energyZero: 'original-file-zero'
      }
    },
    sourceText: energyText,
    selection: { spin: 'nonpolarized', bandIndex: 1, kIndex: 2, siteId: null, orbital: null }
  };
  const projectionRequest = { ...receipt, sourceText };
  const projectInput = async (request, signal) => {
    const value = await inspectMaterialsProjectBands(request, signal);
    return {
      identity: value.identity,
      exportSHA256: value.exportSHA256,
      inspectionSHA256: value.inspectionSHA256,
      sourcePosition: value.sourcePosition,
      kFractional: value.kFractional,
      energyEV: value.energyEV,
      projection: value.projection,
      projectionGap: value.projectionGap,
      normalized: value.normalized,
      sourceVerified: value.sourceVerified,
      rightsVerified: value.rightsVerified,
      motionQualified: value.motionQualified,
      scope: value.scope
    };
  };
  return Object.freeze({
    fixture: Object.freeze({ slicePath, receiptPath }),
    requests: Object.freeze({ projection: projectionRequest, energy: energyRequest }),
    projectInput
  });
}
