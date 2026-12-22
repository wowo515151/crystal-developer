/** Fixed native replay console controls. The host supplies the closed dispatcher. */
export function mountExactReplayConsole(root, command) {
  root.innerHTML = `<fieldset><legend>Exact-version replay commands</legend>
    <p>Prepare never runs a study. Recalculate requires the matching preview and an explicit submission.</p>
    <label>Command JSON <textarea data-command rows="8" cols="80" spellcheck="false">{"method":"create","studyId":"synthetic:reference:pellet-a","unknowns":[]}</textarea></label>
    <button data-submit type="button">Submit command</button>
    <label>Response JSON <textarea data-response rows="8" cols="80" readonly></textarea></label>
    <p data-status role="status"></p></fieldset>`;
  const input = root.querySelector('[data-command]'), button = root.querySelector('[data-submit]');
  const response = root.querySelector('[data-response]'), status = root.querySelector('[data-status]');
  const listeners = new AbortController(); let pending = null, generation = 0;
  input.addEventListener('input', () => { ++generation; pending?.abort(); pending = null; button.disabled = false;
    status.textContent = 'Command changed. Submit explicitly.'; }, { signal: listeners.signal });
  button.addEventListener('click', async () => {
    const text = input.value, token = ++generation, controller = new AbortController();
    pending?.abort(); pending = controller; button.disabled = true; status.textContent = 'Submitting fixed command.';
    try {
      if (new TextEncoder().encode(text).length > 4194304) throw Error('Limit');
      const result = await command(JSON.parse(text), controller.signal);
      if (token !== generation) return;
      response.value = JSON.stringify(result, null, 2); status.textContent = 'Command completed.';
    } catch { if (token === generation) status.textContent = 'Command rejected. Prior response retained.'; }
    finally { if (token === generation) { pending = null; button.disabled = false; } }
  }, { signal: listeners.signal });
  return () => { ++generation; pending?.abort(); listeners.abort(); root.replaceChildren(); };
}
