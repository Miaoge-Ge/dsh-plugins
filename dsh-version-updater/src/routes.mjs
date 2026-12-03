// Owner-only page bridge. Exact GET routes are authenticated by the Host and
// reachable only by the owner, so the settings page never needs a write channel
// through the profile patch.
const ROUTE = '/api/dsh-version-updater';
const HEADERS = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };

const json = (body, status = 200) => Response.json(body, { status, headers: HEADERS });

/**
 * Register the page routes for one updater instance.
 * @param {object} ctx - plugin context.
 * @param {{state: () => object, check: (options: object) => Promise<object>, install: (options: object) => Promise<object>}} operations - updater accessors.
 */
export function registerVersionRoutes(ctx, operations) {
  ctx.inject(['connection'], child => {
    const register = child.connection?.fetch?.register;
    if (typeof register !== 'function') return;
    const route = (name, run) => child.connection.fetch.register({
      path: `${ROUTE}/${name}`,
      methods: ['GET'],
      requestBody: 'buffered',
      async fetch(request) {
        try {
          request.signal?.throwIfAborted?.();
          return json(await run(request));
        } catch (error) {
          return json({ error: String(error?.message ?? error) }, 503);
        }
      },
    });
    child.effect(() => route('state', () => operations.state()));
    child.effect(() => route('check', () => operations.check({})));
    child.effect(() => route('install', request => {
      const version = new URL(request.url).searchParams.get('version') ?? undefined;
      return operations.install({ version: version === '' ? undefined : version });
    }));
  });
}
