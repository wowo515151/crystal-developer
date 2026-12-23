import { realpathSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/** Close started resources without replacing the first failure. */
export async function finishChainAWorkbench({ browser, server, serverStarted, timer, temp, runnerTemp, cleanup }, primaryFailure) {
  let failure;
  const attempt = async action => {
    try { await action(); } catch (error) { failure ??= error; }
  };
  clearTimeout(timer);
  if (browser?.pid) await attempt(async () => {
    try { process.kill(-browser.pid, 'SIGKILL'); cleanup.groupSignal = 'sent'; }
    catch (error) { cleanup.groupSignal = error.code === 'ESRCH' ? 'group-absent' : 'failed'; }
    if (browser.exitCode === null && browser.signalCode === null)
      await new Promise(resolveWait => {
        const limit = setTimeout(resolveWait, 2000);
        browser.once('exit', () => { clearTimeout(limit); resolveWait(); });
      });
    cleanup.browserExitObserved = browser.exitCode !== null || browser.signalCode !== null;
    if (!cleanup.browserExitObserved || cleanup.groupSignal === 'failed') throw Error('CLEANUP');
  });
  if (serverStarted) await attempt(async () => {
    if (!server?.listening) throw Error('CLEANUP');
    server.closeAllConnections();
    await new Promise(resolveWait => {
      const limit = setTimeout(resolveWait, 2000);
      server.close(() => { cleanup.serverClosed = true; clearTimeout(limit); resolveWait(); });
    });
    if (!cleanup.serverClosed) throw Error('CLEANUP');
  });
  await attempt(() => {
    const actual = realpathSync(temp), parent = realpathSync(runnerTemp);
    if (dirname(actual) !== parent || !actual.startsWith(resolve(parent, 'chain-a-genuine-'))) throw Error('TEMP_CONTAINMENT');
    rmSync(actual, { recursive: true, force: true }); cleanup.tempRemoved = true;
  });
  if (failure) {
    cleanup.failed = true;
    if (!primaryFailure) throw failure;
  }
}
