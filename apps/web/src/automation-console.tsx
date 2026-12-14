import React, { useEffect, useRef, useState } from 'react';
import type { WorkbenchSnapshot } from '../../headless/src/workbench-session.ts';
import type { AutomationResponse, InPageAutomation } from '../../headless/src/automation.ts';
import { automationMethods } from '../../headless/src/automation.ts';
import type { HostCommand, JsonRecord } from '../../../packages/contracts/generated/dtos.js';
import { ConsoleJSONError, consoleLimits, consoleResponseText, parseConsoleJSON } from './console-json.ts';
import './automation-console.css';

function request(method: HostCommand['method'], arguments_: JsonRecord = {}): string {
  return JSON.stringify({ protocolVersion: 1, requestId: 'console:' + crypto.randomUUID(), method, arguments: arguments_ }, null, 2);
}
function template(method: HostCommand['method'], snapshot: WorkbenchSnapshot): string {
  const run = { runId: 'run:replace-with-returned-id' };
  const revisions = { sourceRevision: snapshot.revision, inputRevision: snapshot.inputRevision ?? 1 };
  const args: Partial<Record<HostCommand['method'], JsonRecord>> = {
    getApiReference: { section: 'host' }, setSource: { expectedRevision: snapshot.revision, source: snapshot.source },
    setInputs: { expectedRevision: snapshot.inputRevision ?? 1, inputs: { costScenarios: {} } },
    validate: revisions, submitRun: { ...revisions, idempotencyKey: 'console-run:' + crypto.randomUUID(), mode: snapshot.mode === 'headless' ? 'headless' : 'visual' },
    getRun: run, cancelRun: run, listArtifacts: run, readEvents: { ...run, after: 0, limit: 20 },
    readArtifact: { ...run, artifactId: 'artifact:replace-with-listed-id', offset: 0, limit: 50 }, importProject: { data: {} },
  };
  return request(method, args[method]);
}

export default function AutomationConsole({ api, snapshot }: { api?: InPageAutomation; snapshot: WorkbenchSnapshot }) {
  const [input, setInput] = useState(() => request('getCapabilities'));
  const [output, setOutput] = useState('');
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [responseSequence, setResponseSequence] = useState(0);
  const response = useRef<HTMLTextAreaElement>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const execute = async () => {
    if (!api || pending) return;
    const text = input; setPending(true); setOutput(''); setMessage('Running local command…');
    let result: AutomationResponse;
    try { result = await api.dispatch(parseConsoleJSON(text)); }
    catch (error) {
      result = { protocolVersion: 1, requestId: 'invalid-request', ok: false, error: {
        code: error instanceof ConsoleJSONError ? error.code : 'INTERNAL_ERROR',
        message: error instanceof ConsoleJSONError ? error.message : 'The local console operation failed.', diagnostics: [],
      } };
    }
    let formatted: string;
    try { formatted = consoleResponseText(result); }
    catch {
      result = { protocolVersion: 1, requestId: 'invalid-request', ok: false, error: { code: 'RESOURCE_LIMIT', message: 'The response exceeds the console display bounds.', diagnostics: [] } };
      formatted = JSON.stringify(result, null, 2);
    }
    if (alive.current) { setOutput(formatted); setResponseSequence(value => value + 1); setPending(false); setMessage(result.ok ? 'Command completed. Inspect its bounded JSON response.' : `Command rejected: ${result.error?.code ?? 'INTERNAL_ERROR'}.`); }
  };
  const copy = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(output); if (alive.current) setMessage('JSON response copied.');
    } catch { if (alive.current) { response.current?.focus(); response.current?.select(); setMessage('Clipboard access is unavailable. The response is selected; copy with your keyboard or touch selection menu.'); } }
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([output], { type: 'application/json' }));
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'crystal-command-response.json'; anchor.click();
    requestAnimationFrame(() => URL.revokeObjectURL(url)); setMessage('JSON response downloaded.');
  };
  return <section id="json-console" className="panel automation-console" aria-labelledby="json-console-heading" data-testid="json-console">
    <div className="panel-heading"><h2 id="json-console-heading">JSON command console</h2><span className="badge">Protocol 1 · local page</span></div>
    <div className="console-body">
      <p>Use the same checked source, inputs and Run controller as the workbench. Requests are JSON data. Source executes only after an explicit Run or submitRun command.</p>
      <div className="console-starters"><button onClick={() => setInput(request('getCapabilities'))} disabled={pending}>Prepare getCapabilities</button><button onClick={() => setInput(request('getApiReference', { section: 'host' }))} disabled={pending}>Prepare getApiReference</button>
        <label>Request template<select aria-label="Console request template" defaultValue="" disabled={pending} onChange={event => {
          const method = event.currentTarget.value as HostCommand['method'];
          if (automationMethods.includes(method)) { setInput(template(method, snapshot)); setMessage('Template prepared. Replace placeholder IDs/inputs using earlier responses, then Run command.'); }
          event.currentTarget.value = '';
        }}><option value="">Choose an inert template</option>{automationMethods.map(method => <option key={method} value={method}>{method}</option>)}</select></label>
      </div>
      <details><summary>Discover, configure, validate, run and inspect</summary><ol>
        <li>Run getCapabilities and getApiReference to discover the current local profile and schemas. See <a href="docs/agent-guide.txt">For agents</a> for versioned documentation.</li>
        <li>Run getSource/getInputs. Keep their exact revisions. setSource and setInputs require expectedRevision; templates do not automatically execute.</li>
        <li>Run validate with sourceRevision/inputRevision. Then submitRun with those revisions, a new idempotencyKey and mode visual or headless. Reuse a key only for the same immutable submission.</li>
        <li>Poll getRun using the returned runId. Use cancelRun to stop it, readEvents for bounded cursor-based events, then listArtifacts and readArtifact with the listed ID and page bounds.</li>
        <li>exportProject returns a staged artifact summary. Read all returned runId/id chunks and parse the complete envelope. Preserve its crystal-project-text text exactly; importProject accepts that unchanged envelope as a separate project and leaves the active project in place. It preserves records, but project-bound study-process links, phase/form observations, transport observations, and external-structure references stay tied to the originating project; this command does not relink them. The shared-material study may resolve only when its exact pinned catalogue is registered locally. Imported source is not executed. R2/campaign operations remain unavailable.</li>
        <li>exportResearchPackage stages a bounded inert JSON package. For controller import, validate its exact UTF-8 bytes, stageImport with SHA-256 and byte count, append contiguous writeImportChunk text at UTF-16 offsets, then call importResearchPackage. The visible package file control also accepts bounded .crystal.zip files, validates and reconstructs the same canonical JSON package, then uses that same inert staging/import path. The new project is separate and imported source is never executed.</li>
      </ol></details>
      <label htmlFor="console-request">JSON request</label>
      <textarea id="console-request" aria-label="JSON request" value={input} maxLength={consoleLimits.requestBytes} spellCheck={false} autoCapitalize="off" autoCorrect="off" onChange={event => setInput(event.currentTarget.value)}/>
      <div className="console-run"><button className="primary" onClick={() => void execute()} disabled={!api || pending}>Run command</button><span>{new TextEncoder().encode(input).length.toLocaleString()} / {consoleLimits.requestBytes.toLocaleString()} request bytes</span></div>
      <p className="console-status" role="status">{!api ? 'Preparing the same-session local automation interface…' : message || 'Local commands are ready. No request has been submitted.'}</p>
      <label htmlFor="console-response">JSON response <span className="fineprint">· response {responseSequence}</span></label>
      <textarea ref={response} id="console-response" aria-label="JSON response" data-response-sequence={responseSequence} value={output} readOnly spellCheck={false}/>
      <div className="console-actions"><button onClick={() => void copy()} disabled={!output}>Copy JSON response</button><button onClick={download} disabled={!output}>Download JSON response</button></div>
      <p className="fineprint">Request limit 1 MiB; response value limit 1 MiB. Artifact and event pages have additional native bounds. This is a same-page interface, not a remote HTTP or MCP service.</p>
    </div>
  </section>;
}
