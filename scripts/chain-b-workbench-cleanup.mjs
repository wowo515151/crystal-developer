import { existsSync, realpathSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/** Attempt every owned cleanup without masking an earlier failure. */
export async function finishChainBWorkbench({ browser, server, serverStarted, timer, temp, runnerTemp,
  assets, evidence, stagingStarted, cleanup }, primaryFailure) {
  let failure;
  const attempt = async action => {
    try { await action(); } catch (error) { failure ??= error; }
  };
  clearTimeout(timer);
  if (browser?.pid) await attempt(async () => {
    try { process.kill(-browser.pid, 'SIGKILL'); cleanup.groupSignal = 'sent'; }
    catch (error) { cleanup.groupSignal = error.code === 'ESRCH' ? 'group-absent' : 'failed'; }
    if (browser.exitCode === null && browser.signalCode === null)
      await new Promise(done => {
        const limit = setTimeout(done, 2000);
        browser.once('exit', () => { clearTimeout(limit); done(); });
      });
    cleanup.browserExitObserved = browser.exitCode !== null || browser.signalCode !== null;
    if (!cleanup.browserExitObserved || cleanup.groupSignal === 'failed') throw Error('CLEANUP');
  });
  if (serverStarted) await attempt(async () => {
    if (!server?.listening) throw Error('CLEANUP');
    server.closeAllConnections();
    await new Promise(done => {
      const limit = setTimeout(done, 2000);
      server.close(() => { cleanup.serverClosed = true; clearTimeout(limit); done(); });
    });
    if (!cleanup.serverClosed) throw Error('CLEANUP');
  });
  if (temp) await attempt(() => {
    const actual = realpathSync(temp), parent = realpathSync(runnerTemp);
    if (dirname(actual) !== parent || !actual.startsWith(resolve(parent, 'genuine-chain-b-'))) throw Error('TEMP_CONTAINMENT');
    rmSync(actual, { recursive:true, force:true }); cleanup.tempRemoved = true;
  });
  if (stagingStarted) {
    for (const [target, expected, code] of [[assets, resolve('assets/solvers'), 'ASSET_CONTAINMENT'],
      [evidence, resolve('dataviewer-evidence/solver-packages.json'), 'EVIDENCE_CONTAINMENT']]) await attempt(() => {
      if (existsSync(target)) {
        if (target !== expected || realpathSync(target) !== expected) throw Error(code);
        rmSync(target, { recursive:true, force:true });
      }
    });
  }
  if (failure) {
    cleanup.failed = true;
    if (!primaryFailure) throw failure;
  }
}
