# SafeRoute agent-growth sprint

## First calls by entry point

These examples use the existing preview, payment policy and receipt identifiers. Choose a label only at the entry point where it is true. Omit unknown labels. The fixed source names are caller-reported channel context and carry no identity claim. Never use an email, personal identifier or fingerprint for an application label.

**SafeRoute developer quickstart** — prepared copy for `https://usesaferoute.com/start` and the site's developer link. From the reviewed package, run:

```sh
node examples/agent-growth-first-call.mjs quickstart
```

Use `firstCallForPlacement('quickstart', …)` only when following the SafeRoute-hosted quickstart. For a direct package referral of unknown origin, use the existing unlabeled `npm run demo`.

**OpenClaw from ClawHub** — prepared copy for the existing ClawHub listing and bundled skill. From the installed skill directory, resolve its own script path:

```sh
SAFEROUTE_SOURCE=clawhub node scripts/inspect.mjs
```

Use this label when ClawHub supplied the skill. From the reviewed package the equivalent is `node examples/agent-growth-first-call.mjs clawhub`. For GitHub or unknown provenance use the untagged skill command. The command always stops after the unpaid challenge.

**Optional operator-controlled paid call** — integrate only inside the actual placement:

```js
import { firstCallForPlacement } from './examples/agent-growth-first-call.mjs';

const firstCall = firstCallForPlacement('quickstart', {
  authorizeSafetyPayment: existingOperatorApproval,
  paidFetch: existingRestrictedX402Fetch,
});
const result = await firstCall.checkOnce();
```

For the ClawHub placement substitute `'clawhub'`. The supplied client must enforce one exact 1,000-atomic-unit Base USDC payment to the SafeRoute merchant, exact scheme, endpoint, asset, network and a shared cross-run budget against the challenge it actually signs. Opt-in approval is required before handing the call to the client. The wrapper consumes its attempt even if the outcome is uncertain. Keep request ID, independently reconciled settlement and response completion distinct. No automated retries, quote upsell, signing, approvals or trade execution. The optional quote remains a separately authorized 0.01 USDC request through the existing guide.

## Launch and rollback

1. Obtain explicit approval to publish the reviewed package revision and the two entry-point snippets. Pin the package commit in the quickstart and publish the exact reviewed ClawHub skill instructions through their respective release flows.
2. Verify the exact live snippets and one unpaid challenge per placement. Confirm the release uses the existing endpoint and fixed amount. Snapshot receipt history and deduplication keys immediately before launch. Record the verified launch time in UTC. Public inspections are verification only.
3. Day 7 and day 14 use the exact launch timestamp and the respective exclusive cutoff. Export the owner activity file and match exact Base USDC transfer logs. Use complete paginated history or a deduplicated prelaunch and postlaunch ledger if the owner export reaches 100 rows. Preserve prelaunch payer keys using `priorPayerWallets` where needed. Join only explicit evidence from operators for independently verified external wallets. An application label or a wallet alone is insufficient. Treat historical conflicts and missing source as unknown unless independently resolved.
4. Targets are 10 new non-test payer wallets, at least three paying again on a different UTC date, and one identifiable source bringing in new payers in both seven-day windows. Report independently verified external use and unresolved payer independence separately. Compare observed firsts by source, weighted only by verified settlements and completed results. An optional quote is a separate product. The owner receipt export provides no unpaid funnel denominator.
5. Restore the prior quickstart snippet and the prior ClawHub instructions if rollback is needed. Retain observations and separately mark the experiment ended. The sprint needs no service or price change.

```sh
umask 077
node scripts/agent-growth-report.mjs owner-activity.json base-receipts.json report-config.json > report-private.json
npm test
```

The script accepts a Base RPC receipt map keyed by lowercase transaction hash. Use only independently fetched Base receipts. Set `startUtc` and `endUtc` to the exact launch plus 7 or 14 days, `internalWallets`, `internalPaymentIds` and `internalTransactions` from documented exclusions, and `verifiedExternalWallets` only from corroborated evidence. A matching `variableCosts` entry can report contribution if marked complete and measured in USDC for the exact window. Keep raw receipts, body fields, and wallet-level report private. The optional feedback path remains opt-in and requires no new collection.
