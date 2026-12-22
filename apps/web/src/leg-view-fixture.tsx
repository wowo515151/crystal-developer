// Hosted test entry only. The release entry list does not include this file.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { ScientificView } from './scientific-views.tsx';
import type { ArtifactSummary, JsonValue } from '../../../packages/contracts/generated/dtos.js';

declare global {
  interface Window { renderHostedLegView?: (descriptor: JsonValue, summary: ArtifactSummary) => void }
}
const element = document.getElementById('root');
if (!element) throw new Error('Missing hosted fixture root');
const root = createRoot(element);
window.renderHostedLegView = (descriptor, summary) => {
  root.render(<ScientificView key={summary.id} descriptor={descriptor} summary={summary}/>);
};
