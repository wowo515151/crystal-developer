let nextId = 0;

/** Associate only project-input validation failures with the editable text. */
export function bindProjectFeedback(input, message, signal, onEdit) {
  let id;
  do { id = 'project-feedback-' + (++nextId); } while (input.ownerDocument.getElementById(id));
  message.id = id;
  input.setAttribute('aria-describedby', id);
  function clear() { input.removeAttribute('aria-invalid'); message.textContent = ''; }
  input.addEventListener('input', () => { clear(); onEdit(); }, { signal });
  return {
    clear,
    show(error) {
      const messages = {
        VALIDATION_FAILED: 'Check the project JSON and its supported study bindings.',
        DATA_CORRUPT: 'The project text has inconsistent identities or integrity bindings.',
        RESOURCE_LIMIT: 'The project text or its contents exceed the supported size limits.'
      };
      const text = Object.hasOwn(messages, error?.code) ? messages[error.code] : null;
      if (!text) return false;
      input.setAttribute('aria-invalid', 'true'); message.textContent = text; input.focus();
      return true;
    }
  };
}
