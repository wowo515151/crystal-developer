/** Connect only to the same-origin native host. Static builds have no exact runtime proof. */
export async function connectExactChainF() {
  try {
    const response = await fetch('/chain-f/exact-capability', { redirect: 'error', cache: 'no-store' });
    if (!response.ok || (await response.json()).protocol !== 'chain-f-exact-command@1') return null;
    return async (command, signal) => {
      const reply = await fetch('/chain-f/exact-command', { method: 'POST', signal, redirect: 'error', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command) });
      const value = await reply.json();
      if (!reply.ok) throw Error('Exact replay unavailable or rejected.');
      return value;
    };
  } catch { return null; }
}
