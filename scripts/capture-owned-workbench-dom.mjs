import { createHash } from 'node:crypto';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export function classifyOwnedProcessExit(status, expectedSignal = null) {
  const observed = status?.observed === true;
  const exitCode = status?.exitCode ?? null;
  const signalCode = status?.signalCode ?? null;
  const cleanExit = observed && exitCode === 0 && signalCode === null;
  const exactCleanupSignal = observed && exitCode === null &&
    (expectedSignal === 'SIGTERM' || expectedSignal === 'SIGKILL') && signalCode === expectedSignal;
  return { observed, exitCode, signalCode, acceptable: cleanExit || exactCleanupSignal };
}

// Chrome's --dump-dom stream carries the finished serialization before the
// process necessarily emits close. Resolve on the complete HTML sentinel and
// let the caller's bounded process-group cleanup handle Chrome itself.
export function captureOwnedWorkbenchDOM({ spawnProcess, chrome, args, requiredMarkers = [], onSpawn = () => {},
  onStage = () => {}, timeoutMs = 60000, postDOMExitGraceMs = 1500, maxBytes = 8 * 1024 * 1024 }) {
  let child;
  try {
    child = spawnProcess(chrome, args, { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch {
    onStage({ stage: 'spawn-error', stdoutBytes: 0, stderrBytes: 0, childExitCode: null, childSignal: null });
    return Promise.reject(new Error('Chrome spawn failed'));
  }
  onSpawn(child);
  return new Promise((resolve, reject) => {
    const chunks = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let settled = false;
    let candidateTimer;
    const lifecycle = { closeObserved: false, closeCode: null, closeSignal: null, graceExpired: false };
    const emit = (stage, extra = {}) => onStage({ stage, stdoutBytes, stderrBytes,
      childExitCode: child.exitCode ?? null, childSignal: child.signalCode ?? null, ...extra });
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(candidateTimer);
      fn(value);
    };
    emit('spawned');
    const timer = setTimeout(() => {
      emit('dom-timeout', { htmlComplete: false });
      finish(reject, new Error('Chrome DOM timeout'));
    }, timeoutMs);
    child.once('error', () => {
      emit('spawn-error');
      finish(reject, new Error('Chrome spawn failed'));
    });
    child.stderr.on('data', chunk => {
      stderrBytes = Math.min(maxBytes, stderrBytes + chunk.length);
    });
    child.stdout.on('data', chunk => {
      if (settled) return;
      clearTimeout(candidateTimer);
      stdoutBytes = Math.min(maxBytes + 1, stdoutBytes + chunk.length);
      if (stdoutBytes > maxBytes) {
        emit('dom-size-limit', { htmlComplete: false });
        finish(reject, new Error('DOM size limit'));
        return;
      }
      chunks.push(chunk);
      const bytes = Buffer.concat(chunks, stdoutBytes);
      const dom = bytes.toString('utf8');
      const suffix = dom.trimEnd().endsWith('</html>');
      const shapeMatches = requiredMarkers.every(marker => dom.includes(marker));
      if (suffix && shapeMatches) {
        emit('dom-suffix-candidate', { htmlComplete: true, shapeMatches: true,
          shapeMarkerCount: requiredMarkers.length, domSHA256: sha256(bytes) });
        if (child.exitCode !== null || child.signalCode !== null) {
          if (child.exitCode === 0 && child.signalCode === null) {
            lifecycle.closeObserved = true;
            lifecycle.closeCode = child.exitCode;
            emit('dom-process-exit-zero', { htmlComplete: true });
            finish(resolve, { child, dom, lifecycle });
          } else {
            emit('dom-process-exit-unexpected', { htmlComplete: true });
            finish(reject, new Error('Chrome exited unexpectedly after DOM'));
          }
          return;
        }
        candidateTimer = setTimeout(() => {
          lifecycle.graceExpired = true;
          emit('dom-complete-exit-grace-expired', { htmlComplete: true, shapeMatches: true,
            postDOMExitGraceMs });
          finish(resolve, { child, dom, lifecycle });
        }, postDOMExitGraceMs);
      } else if (dom.includes('</html>')) {
        emit('dom-suffix-not-ready', { htmlComplete: false, shapeMatches,
          shapeMarkerCount: requiredMarkers.length });
      }
    });
    child.once('close', (code, signal) => {
      lifecycle.closeObserved = true;
      lifecycle.closeCode = code ?? null;
      lifecycle.closeSignal = signal ?? null;
      emit(settled ? 'process-close-after-capture' : 'process-close', {
        closeCode: code ?? null, closeSignal: signal ?? null,
        htmlComplete: false
      });
      if (settled) return;
      clearTimeout(candidateTimer);
      const bytes = Buffer.concat(chunks, stdoutBytes);
      const dom = bytes.toString('utf8');
      const suffix = dom.trimEnd().endsWith('</html>');
      const shapeMatches = requiredMarkers.every(marker => dom.includes(marker));
      if (code === 0 && signal === null && suffix && shapeMatches) {
        emit('dom-process-close-zero', { htmlComplete: true, shapeMatches: true,
          shapeMarkerCount: requiredMarkers.length, domSHA256: sha256(bytes) });
        finish(resolve, { child, dom, lifecycle });
      } else if (signal !== null || (code !== 0 && code !== null)) {
        finish(reject, new Error('Chrome exited unexpectedly'));
      } else if (suffix && !shapeMatches) {
        finish(reject, new Error('Chrome DOM shape mismatch'));
      } else {
        finish(reject, new Error('Chrome closed before DOM completion'));
      }
    });
  });
}
