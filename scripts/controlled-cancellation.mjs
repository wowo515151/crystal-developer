// The client has a 12-second request timeout. A held fixture must settle
// sooner on Cancel, before cleanup aborts the intercepted request.
export async function requireCancelledSearch(search, timeoutMs = 5000) {
  let timer;
  try {
    await Promise.race([
      search.evaluate(state => state.settled),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new DOMException('Controlled search did not settle after Cancel', 'TimeoutError')), timeoutMs);
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// Keep the synthetic cancellation request off provider servers. Hold the
// lookup until the UI cancels it, even when the hosted runner is busy.
export async function withPendingLookup(page, action, timeoutMs = 5000) {
  const origin = new URL(page.url()).origin;
  const lookup = 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/controlled-cancel-fixture/cids/JSON';
  const external = url => ['https:', 'http:'].includes(url.protocol) && url.origin !== origin;
  let request, timer, unexpected = false;
  const { promise: pending, resolve: held } = Promise.withResolvers();
  async function intercept(route) {
    if (request || route.request().url() !== lookup || route.request().method() !== 'GET') {
      unexpected = true;
      held();
      return route.abort('blockedbyclient');
    }
    request = route;
    held();
  }
  await page.route(external, intercept);
  try {
    await action(async () => {
      await Promise.race([pending, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Missing controlled cancellation lookup')), timeoutMs);
      })]);
      if (!request || unexpected) throw new Error('Unexpected controlled cancellation request');
    });
    if (!request || unexpected) throw new Error('Expected one controlled cancellation lookup');
  } finally {
    clearTimeout(timer);
    try {
      // A cancelled request may already be gone when the route is released.
      if (request) await request.abort('aborted').catch(() => {});
    } finally {
      await page.unroute(external, intercept);
    }
  }
}
