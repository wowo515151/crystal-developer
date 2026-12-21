import { test } from 'node:test';
import { checkGeneratedDiscoveryExample } from './generated-discovery-example-checks.mjs';

test('native discovery example retains missing evidence through inert custody', () => checkGeneratedDiscoveryExample());
