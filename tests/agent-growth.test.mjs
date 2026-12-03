import assert from 'node:assert/strict';
import test from 'node:test';
import { firstCallForPlacement } from '../examples/agent-growth-first-call.mjs';
import { buildReport } from '../scripts/agent-growth-report.mjs';
import { endpoint, payTo, usdc } from '../skills/saferoute-base-swap/scripts/inspect.mjs';

const hash = n => '0x' + n.toString(16).padStart(64, '0');
const address = n => '0x' + n.toString(16).padStart(40, '0');
const buyer = address(3);
const challenge = () => new Response('{}', { status: 402, headers: {
  'payment-required': Buffer.from(JSON.stringify({
    accepts: [{ scheme: 'exact', network: 'eip155:8453', asset: usdc, payTo, amount: '1000' }],
  })).toString('base64'),
} });

for (const [placement, label] of [['quickstart', 'developer-quickstart'], ['clawhub', 'clawhub']]) {
  test(placement + ' carries one fixed source into unpaid and paid paths', async () => {
    const calls = [];
    const attempt = firstCallForPlacement(placement, {
      fetchImpl: async (url, options) => {
        calls.push(['probe', url, options.headers['X-SafeRoute-Source']]);
        return challenge();
      },
      authorizeSafetyPayment: async policy => {
        assert.equal(policy.atomicAmount, '1000');
        return true;
      },
      paidFetch: async (url, options) => {
        calls.push(['paid', url, options.headers['X-SafeRoute-Source']]);
        return new Response(JSON.stringify({ status: 'eligible' }), { headers: {
          'payment-response': Buffer.from(JSON.stringify({ success: true, transaction: hash(1) })).toString('base64'),
        } });
      },
    });
    assert.equal((await attempt.inspect()).paid, false);
    assert.equal((await attempt.checkOnce()).stage, 'paid_response_received');
    assert.throws(() => attempt.checkOnce(), /reconcile/i);
    assert.deepEqual(calls, [['probe', endpoint, label], ['probe', endpoint, label], ['paid', endpoint, label]]);
  });
}

test('failed paid attempt stays spent and cannot retry in this integration instance', async () => {
  let paidCalls = 0;
  const attempt = firstCallForPlacement('quickstart', {
    fetchImpl: async () => challenge(),
    authorizeSafetyPayment: async () => true,
    paidFetch: async () => { paidCalls++; return new Response('{}'); },
  });
  await assert.rejects(attempt.checkOnce(), /unconfirmed/i);
  assert.throws(() => attempt.checkOnce(), /reconcile/i);
  assert.equal(paidCalls, 1);
});

const config = {
  startUtc: '2026-11-18T00:00:00.000Z', endUtc: '2026-12-02T00:00:00.000Z',
  internalWallets: [address(4)], verifiedExternalWallets: [buyer],
};
function payment(n, date, changes = {}) {
  return {
    paymentId: String(n), transaction: hash(n), payer: buyer, service: 'swap_safety_check',
    amountUsdc: 0.001, paidAt: date + 'T01:00:00.000Z',
    delivery: { httpStatus: 200, outcome: 'response_completed' },
    ...changes,
  };
}
function receipt(p) {
  return { status: '0x1', transactionHash: p.transaction, logs: [{
    removed: false, address: usdc, logIndex: '0x0',
    topics: ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
      '0x' + p.payer.slice(2).padStart(64, '0'), '0x' + payTo.slice(2).padStart(64, '0')],
    data: hash(Math.round(p.amountUsdc * 1e6)),
  }] };
}

test('report reconciles confirmed, replayed, known internal, unlabeled and unconfirmed traffic', () => {
  const first = payment(1, '2026-11-19', { attributionTrust: 'caller_reported', attribution: { source: 'clawhub' } });
  const repeat = payment(2, '2026-11-27');
  const duplicate = { ...repeat, paymentId: 'replayed-id' };
  const internal = payment(3, '2026-11-20', { payer: address(4) });
  const unconfirmed = payment(4, '2026-11-20');
  const wrongAmount = payment(5, '2026-11-20', { payer: address(5) });
  const noResult = payment(6, '2026-11-20', { delivery: { httpStatus: 200, outcome: 'unconfirmed' } });
  const quote = payment(7, '2026-11-21', { service: 'safe_token_swap_quote', amountUsdc: 0.01 });
  const payments = [first, repeat, duplicate, internal, unconfirmed, wrongAmount, noResult, quote];
  const chain = Object.fromEntries([first, repeat, internal, noResult, quote].map(p => [p.transaction, receipt(p)]));
  chain[wrongAmount.transaction] = receipt({ ...wrongAmount, amountUsdc: 0.01 });
  const activity = { totalPayments: payments.length, generatedAt: config.endUtc, payments };
  const report = buildReport(activity, chain, config);
  assert.equal(report.fullWindow.confirmedUniqueUnexcludedTransfers, 4);
  assert.equal(report.fullWindow.grossUsdc, 0.013);
  assert.equal(report.fullWindow.unpaidInspections, null);
  assert.equal(report.fullWindow.contributionUsdc, null);
  assert.deepEqual(report.fullWindow.exclusions, {
    duplicate: 1, internal: 1, unconfirmed_settlement: 2, delivery_unconfirmed: 1, unclassified_product: 0,
  });
  assert.equal(report.fullWindow.completedOptionalQuotes, 1);
  assert.equal(report.fullWindow.verifiedExternalWalletsRepeatingOnLaterUtcDay, 1);
  assert.deepEqual(report.fullWindow.safetySourceCoverage, { labeled: 1, unknown: 1 });
  assert.deepEqual(report.weekOne.firstsBySource, { 'caller_reported:clawhub': 1 });
  assert.deepEqual(report.weekTwo.firstsBySource, {});
  const day7 = buildReport(activity, chain, { ...config, endUtc: '2026-11-25T00:00:00.000Z' });
  assert.equal(day7.weekTwo, null);
  assert.equal(day7.recentCohortRetainedAcrossWeeks, null);
  assert.equal(day7.fullWindow.completedSafetyChecks, 1);
  assert.throws(() => buildReport({ ...activity, totalPayments: 101 }, chain, config), /Incomplete/);
});
