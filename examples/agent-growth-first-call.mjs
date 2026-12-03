import { pathToFileURL } from 'node:url';
import { createSafeRouteTools } from './tool-adapter.mjs';

const placements = new Map([
  ['quickstart', 'developer-quickstart'],
  ['clawhub', 'clawhub'],
]);

// Call only from the named placement. Each invocation exposes one attempt.
// The adapter's approved paidFetch must enforce the actual signed challenge.
export function firstCallForPlacement(placement, options = {}) {
  const source = placements.get(placement);
  if (!source) throw new Error('Choose the actual quickstart or ClawHub placement.');
  const [inspect, buy] = createSafeRouteTools(options);
  let attempted = false;
  return {
    inspect: () => inspect.execute({ source }),
    checkOnce: () => {
      if (attempted) throw new Error('Attempt already used. Reconcile its outcome before continuing.');
      attempted = true;
      return buy.execute({ source });
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw new Error('Usage: node examples/agent-growth-first-call.mjs quickstart|clawhub');
    console.log(JSON.stringify(await firstCallForPlacement(process.argv[2]).inspect()));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
