import { inspectWannier90HrNative } from '../../../packages/sdk/src/wannier90-hr-review-native.mjs';

export function mountWannier90HrReview(root) {
  if (!root) return;
  root.innerHTML = `<h2>Wannier90 real-space matrix intake</h2>
    <p>Paste supplied hr.dat text and its exact review binding. This checks source digest, original matrix axes, coverage, Hermiticity and declared degeneracy treatment. It does not grant rights, apply wsvec, interpolate or run a solver.</p>
    <label>hr.dat text <textarea data-w90="source" rows="10" maxlength="16777216" spellcheck="false"></textarea></label>
    <label>Digest-pinned binding JSON <textarea data-w90="binding" rows="7" maxlength="65536" spellcheck="false"></textarea></label>
    <label>Optional explicitly normalized wsvec JSON <textarea data-w90="wsvec" rows="5" maxlength="1048576" spellcheck="false"></textarea></label>
    <button type="button" data-w90="inspect">Inspect supplied matrix</button>
    <button type="button" data-w90="clear">Clear</button>
    <p role="status" data-w90="status">No matrix inspected.</p><pre data-w90="output"></pre>`;
  const source = root.querySelector('[data-w90="source"]'), binding = root.querySelector('[data-w90="binding"]'),
    wsvec = root.querySelector('[data-w90="wsvec"]'), status = root.querySelector('[data-w90="status"]'),
    output = root.querySelector('[data-w90="output"]');
  let controller;
  const clear = message => { controller?.abort(); controller = null; output.textContent = ''; status.textContent = message; };
  root.querySelector('[data-w90="clear"]').onclick = () => { source.value = binding.value = wsvec.value = ''; clear('Inputs cleared.'); };
  root.querySelector('[data-w90="inspect"]').onclick = async () => {
    clear('Checking supplied bytes and declarations…');
    const task = new AbortController(); controller = task;
    try {
      if (new TextEncoder().encode(source.value).length > 16 * 1024 * 1024) throw Error('Source exceeds 16 MiB.');
      const value = await inspectWannier90HrNative({ text: source.value, binding: JSON.parse(binding.value),
        ...(wsvec.value.trim() ? { wsvec: JSON.parse(wsvec.value) } : {}) }, task.signal);
      if (controller !== task) return;
      output.textContent = JSON.stringify(value, null, 2); status.textContent = 'Read-only matrix evidence inspected; rights and model qualification remain unverified.';
    } catch (error) {
      if (controller !== task) return;
      status.textContent = `Withheld (${error?.code ?? 'INVALID_INPUT'}).`;
    }
  };
  return () => clear('Inspection cleared.');
}
