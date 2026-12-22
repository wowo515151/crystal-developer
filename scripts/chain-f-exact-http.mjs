/** Same-origin, bounded data transport for the fixed native replay host. */
export async function handleExactChainF(request, response, host, exact) {
  if (!['/chain-f/exact-capability','/chain-f/exact-command'].includes(request.url)) return false;
  const send = (status, value) => {
    response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff' }); response.end(JSON.stringify(value)); return true;
  };
  if (!exact || request.headers.host !== host) return send(404, { error: 'UNAVAILABLE' });
  if (request.url === '/chain-f/exact-capability' && request.method === 'GET')
    return send(200, { protocol: 'chain-f-exact-command@1' });
  const controller = new AbortController();
  response.on('close', () => { if (!response.writableEnded) controller.abort(); });
  try {
    if (request.url !== '/chain-f/exact-command' || request.method !== 'POST' ||
      request.headers.origin !== 'http://' + host || request.headers['content-type']?.split(';')[0].trim() !== 'application/json') throw Error();
    let size = 0; const chunks = [];
    for await (const chunk of request) { size += chunk.length; if (size > 4194304) throw Error(); chunks.push(chunk); }
    const command = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
    return send(200, await exact.dispatch(command, controller.signal));
  } catch (error) {
    if (response.destroyed || response.headersSent) return true;
    const allowed = ['VERSION_UNAVAILABLE','PREVIEW_CHANGED','CAPSULE_INVALID','CAPSULE_DIGEST','CAPSULE_LIMIT',
      'STUDY_UNAVAILABLE','COMMAND_INVALID','RUNTIME_GRAPH_NOT_OBSERVED','RUNTIME_SOURCE_CHANGED','VERSION_CHANGED_DURING_RUN',
      'RESOURCE_LIMIT','CANCELLED','TIMED_OUT'];
    return send(400, { error: allowed.includes(error?.code) ? error.code : 'VALIDATION_FAILED' });
  }
}
