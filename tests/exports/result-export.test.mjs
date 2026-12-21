import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { after } from 'node:test';
import { generateNativeContracts } from '../../scripts/generate-contracts-native.mjs';
// Use genuine isolated first-party validators without changing generated defaults.
const temporary = mkdtempSync(path.join(tmpdir(), 'crystal-export-native-'));
const validator = path.join(temporary, 'validators.mjs');
writeFileSync(validator, generateNativeContracts()['packages/contracts/generated/validators.mjs'], { flag: 'wx' });
const contracts = await import(pathToFileURL(validator).href);
after(() => { unlinkSync(validator); rmdirSync(temporary); });
import { registerResultExportCases } from './result-export-cases.mjs';
registerResultExportCases(contracts);
