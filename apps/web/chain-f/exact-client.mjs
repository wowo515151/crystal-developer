/** Connect only to the same-origin native host. Static builds have no exact runtime proof. */
export async function connectExactChainF() {
  const controller = new AbortController();
  let timer;
  try {
    // Bound both headers and body parsing so optional discovery cannot block workbench boot.
    const probe = (async () => {
      const response = await fetch('/chain-f/exact-capability', {
        redirect: 'error', cache: 'no-store', signal: controller.signal
      });
      return response.ok && (await response.json()).protocol === 'chain-f-exact-command@1';
    })();
    const timeout = new Promise(resolve => { timer = setTimeout(() => { controller.abort(); resolve(false); }, 1500); });
    if (!await Promise.race([probe, timeout])) return null;
    return async (command, signal) => {
      const reply = await fetch('/chain-f/exact-command', { method: 'POST', signal, redirect: 'error', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command) });
      const value = await reply.json();
      if (!reply.ok) throw Error('Exact replay unavailable or rejected.');
      return value;
    };
  } catch { return null; }
  finally { clearTimeout(timer); controller.abort(); }
}
