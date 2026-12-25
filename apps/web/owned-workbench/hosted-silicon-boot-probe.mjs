let syntaxErrorObserved = false;
let moduleErrorObserved = false;
let resourceErrorObserved = false;
let rejectionObserved = false;

window.addEventListener('error', event => {
  if (event?.error?.name === 'SyntaxError') syntaxErrorObserved = true;
  else if (event?.target instanceof HTMLScriptElement) moduleErrorObserved = true;
  else if (event?.target && event.target !== window) resourceErrorObserved = true;
}, true);
window.addEventListener('unhandledrejection', event => {
  if (event?.reason?.name === 'SyntaxError') syntaxErrorObserved = true;
  else rejectionObserved = true;
});
Object.defineProperty(globalThis, '__cdSiliconBootSignals', {
  configurable: false,
  enumerable: false,
  get: () => Object.freeze({ syntaxErrorObserved, moduleErrorObserved, resourceErrorObserved, rejectionObserved })
});
