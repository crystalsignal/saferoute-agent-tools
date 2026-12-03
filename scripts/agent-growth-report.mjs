import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { payTo, usdc } from '../skills/saferoute-base-swap/scripts/inspect.mjs';

const transferTopic = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const products = new Map([
  ['swap_safety_check', { atomic: 1000, endpoint: '/v1/swap-safety-check or corresponding MCP tool' }],
  ['safe_token_swap_quote', { atomic: 10000, endpoint: '/v1/quote or corresponding MCP tool' }],
]);
const day = 86_400_000;
const label = x => typeof x === 'string' && /^[a-zA-Z0-9_.:-]{1,80}$/.test(x) ? x : null;
const iso = ms => new Date(ms).toISOString();

function verifiedTransfer(receipt, payment, atomic) {
  if (receipt?.status !== '0x1' ||
      receipt.transactionHash?.toLowerCase() !== payment.transaction.toLowerCase() ||
      !/^0x[0-9a-f]{40}$/.test(payment.payer)) return null;
  const recipient = payTo.slice(2).padStart(64, '0');
  const sender = payment.payer.slice(2).padStart(64, '0');
  const logs = (receipt.logs ?? []).filter(log =>
    log.removed === false &&
    log.address?.toLowerCase() === usdc &&
    log.topics?.length === 3 &&
    log.topics[0]?.toLowerCase() === transferTopic &&
    log.topics[1]?.toLowerCase() === '0x' + sender &&
    log.topics[2]?.toLowerCase() === '0x' + recipient &&
    /^0x[0-9a-f]{64}$/i.test(log.data) &&
    BigInt(log.data) === BigInt(atomic) &&
    /^0x[0-9a-f]+$/i.test(log.logIndex));
  if (logs.length !== 1) return null;
  const log = logs[0];
  return {
    id: payment.transaction.toLowerCase() + ':' + BigInt(log.logIndex),
    blockUtc: /^0x[0-9a-f]+$/i.test(log.blockTimestamp ?? '') ? iso(Number(BigInt(log.blockTimestamp)) * 1000) : null,
  };
}

export function buildReport(activity, chain, config) {
  if (!Array.isArray(activity.payments) || activity.totalPayments !== activity.payments.length ||
      (activity.payments.length >= 100 && config.completePaginatedHistory !== true)) {
    throw new Error('Incomplete or potentially capped activity history.');
  }
  const start = Date.parse(config.startUtc), end = Date.parse(config.endUtc);
  const duration = end - start;
  if (!Number.isFinite(start) || ![7 * day, 14 * day].includes(duration) || !(Date.parse(activity.generatedAt) >= end)) {
    throw new Error('Need an elapsed 7- or 14-day UTC range covered by the capture.');
  }

  const excludedPayers = new Set((config.internalWallets ?? []).map(x => x.toLowerCase()));
  const excludedIds = new Set(config.internalPaymentIds ?? []);
  const excludedTransactions = new Set((config.internalTransactions ?? []).map(x => x.toLowerCase()));
  const reviewedExternal = new Set((config.verifiedExternalWallets ?? []).map(x => x.toLowerCase()));
  const rows = [];
  const seenIds = new Set(), seenLogs = new Set();
  for (const item of [...activity.payments].sort((a, b) => Date.parse(a.paidAt) - Date.parse(b.paidAt))) {
    const payer = item.payer?.toLowerCase() ?? '';
    const tx = item.transaction?.toLowerCase() ?? '';
    const payment = { ...item, payer, transaction: tx };
    const at = Date.parse(item.paidAt);
    if (!Number.isFinite(at) || !item.paymentId) throw new Error('Invalid owner record timestamp or ID.');
    const atomic = Number(item.amountUsdc) * 1e6;
    const product = products.get(item.service);
    const transfer = /^0x[0-9a-f]{64}$/.test(tx) && Number.isSafeInteger(atomic) && atomic > 0
      ? verifiedTransfer(chain[tx], payment, atomic) : null;
    const duplicate = seenIds.has(item.paymentId) || (transfer && seenLogs.has(transfer.id));
    seenIds.add(item.paymentId);
    if (transfer) seenLogs.add(transfer.id);
    const internal = excludedPayers.has(payer) || excludedIds.has(item.paymentId) || excludedTransactions.has(tx);
    const completed = item.delivery?.outcome === 'response_completed' &&
      item.delivery.httpStatus >= 200 && item.delivery.httpStatus < 300;
    const eligible = !duplicate && !internal;
    const disposition = duplicate ? 'duplicate' : internal ? 'internal' : !transfer ? 'unconfirmed_settlement'
      : product?.atomic !== atomic ? 'unclassified_product' : completed ? 'settled_completed' : 'delivery_unconfirmed';
    const source = item.attributionTrust === 'caller_reported' ? label(item.attribution?.source) : null;
    const application = item.attributionTrust === 'caller_reported' ? label(item.attribution?.applicationId) : null;
    rows.push({
      at, payer, service: item.service, source, application, disposition,
      paidAt: item.paidAt, paymentId: item.paymentId, transaction: tx,
      endpoint: product?.endpoint ?? null, transport: null, result: item.delivery?.outcome ?? null,
      confirmedTransfer: !!transfer, chainBlockUtc: transfer?.blockUtc ?? null, amountAtomic: atomic, eligible,
      independence: internal ? 'internal' : reviewedExternal.has(payer) ? 'verified_external' : 'unresolved',
    });
  }

  // Earlier confirmed API receipts establish prior payer history, even if delivery was unknown.
  const firstPayment = new Map();
  for (const row of rows) {
    if (row.eligible && row.confirmedTransfer && !firstPayment.has(row.payer)) firstPayment.set(row.payer, row);
  }
  const completeSafety = rows.filter(x => x.disposition === 'settled_completed' && x.service === 'swap_safety_check');
  const newSafety = completeSafety.filter(x => firstPayment.get(x.payer) === x);
  const unresolvedEarlier = new Map();
  for (const row of rows) {
    if (row.eligible && !row.confirmedTransfer && !unresolvedEarlier.has(row.payer)) unresolvedEarlier.set(row.payer, row.at);
  }
  const knownPrior = new Set((config.priorPayerWallets ?? []).map(x => x.toLowerCase()));

  function summarize(lo, hi) {
    const inWindow = x => x.at >= lo && x.at < hi;
    const observed = rows.filter(inWindow);
    const gross = observed.filter(x => x.eligible && x.confirmedTransfer);
    const safety = completeSafety.filter(inWindow);
    const quotes = observed.filter(x => x.disposition === 'settled_completed' && x.service === 'safe_token_swap_quote');
    const firsts = newSafety.filter(x => inWindow(x) && !knownPrior.has(x.payer) &&
      (unresolvedEarlier.get(x.payer) ?? Infinity) >= x.at);
    const repeats = firsts.filter(first => completeSafety.some(x =>
      x.payer === first.payer && x.at < hi && x.paidAt.slice(0, 10) > first.paidAt.slice(0, 10)));
    const firstsBySource = {};
    const verifiedExternalFirstsBySource = {};
    for (const first of firsts) {
      const source = first.source ? 'caller_reported:' + first.source : 'unknown';
      firstsBySource[source] = (firstsBySource[source] ?? 0) + 1;
      if (first.independence === 'verified_external') {
        verifiedExternalFirstsBySource[source] = (verifiedExternalFirstsBySource[source] ?? 0) + 1;
      }
    }
    const fees = (config.variableCosts ?? []).find(x => x.startUtc === iso(lo) && x.endUtc === iso(hi));
    const grossUsdc = gross.reduce((sum, row) => sum + row.amountAtomic, 0) / 1e6;
    return {
      startUtc: iso(lo), endUtcExclusive: iso(hi), observedRows: observed.length,
      confirmedUniqueUnexcludedTransfers: gross.length, distinctUnexcludedPayers: new Set(gross.map(x => x.payer)).size,
      exclusions: Object.fromEntries(['internal', 'duplicate', 'unconfirmed_settlement', 'unclassified_product', 'delivery_unconfirmed']
        .map(disposition => [disposition, observed.filter(x => x.disposition === disposition).length])),
      unpaidInspections: null,
      completedSafetyChecks: safety.length, safetyWallets: new Set(safety.map(x => x.payer)).size,
      firstObservedSafetyPayerCandidates: firsts.length,
      independentlyVerifiedExternalFirsts: firsts.filter(x => x.independence === 'verified_external').length,
      candidateWalletsRepeatingOnLaterUtcDay: repeats.length,
      verifiedExternalWalletsRepeatingOnLaterUtcDay: repeats.filter(x => x.independence === 'verified_external').length,
      firstsBySource, verifiedExternalFirstsBySource,
      safetySourceCoverage: { labeled: safety.filter(x => x.source).length, unknown: safety.filter(x => !x.source).length },
      safetyApplicationLabelCount: safety.filter(x => x.application).length,
      completedOptionalQuotes: quotes.length,
      grossUsdc, netRevenueUsdc: null, contributionUsdc: fees?.complete === true && Number.isFinite(fees.totalUsdc) && fees.totalUsdc >= 0 ? grossUsdc - fees.totalUsdc : null,
    };
  }

  return {
    captureUtc: activity.generatedAt,
    scope: 'Available owner receipt history. First observed wallet use is distinct from independently verified external use.',
    history: summarize(rows.length ? rows[0].at : start, Date.parse(activity.generatedAt) + 1),
    fullWindow: summarize(start, end),
    weekOne: summarize(start, start + 7 * day),
    weekTwo: duration === 14 * day ? summarize(start + 7 * day, end) : null,
    recentCohortRetainedAcrossWeeks: duration === 7 * day ? null : new Set(completeSafety.filter(x => x.at >= start && x.at < start + 7 * day)
      .filter(first => completeSafety.some(x => x.payer === first.payer && x.at >= start + 7 * day && x.at < end))
      .map(x => x.payer)).size,
    evidenceGaps: ['Unpaid inspection totals unavailable from owner receipt export',
      'Endpoint product mapping available, exact HTTP or MCP path not recorded per receipt',
      'Historical conflicts cannot be recovered from effective receipt labels',
      'Variable costs require matching attributable records'],
    rows,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const paths = process.argv.slice(2);
  if (paths.length !== 3) throw new Error('Pass activity JSON, Base receipt map JSON and report-config JSON.');
  const [activity, chain, config] = await Promise.all(paths.map(async path => JSON.parse(await readFile(path, 'utf8'))));
  console.log(JSON.stringify(buildReport(activity, chain, config), null, 2));
}
