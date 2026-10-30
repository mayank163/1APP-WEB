const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('./loadWithMocks');
const { balance } = require('../src/services/manualPayouts');
test('reserved withdrawals remain unavailable and rejected requests release reservation', () => {
    const user = { totalEarnings: 100, totalWithdrawn: 20 };
    const withdrawals = [{ status: 'processing', amountCents: 3000 }, { status: 'pending', amountCents: 1000 }, { status: 'rejected', amountCents: 5000 }];
    assert.equal(balance(user, withdrawals).availableCents, 4000);
    assert.equal(balance(user, withdrawals).reservedCents, 4000);
});
test('uncertain payout submissions are reconciled without sending a second payment', async () => {
    let submits = 0, retry;
    const worker = load('../src/services/bankPayoutWorker.js', {
        mongoose: {}, '../models/User': {},
        '../models/TechnicianWithdrawal': {
            findOneAndUpdate: () => ({ select: async () => ({ _id: 'withdrawal', payout: { attempts: 1, provider: 'hyperwallet-mock' } }) }),
            updateOne: async (query, update) => { retry = update.$set; }
        },
        './manualPayouts': {},
        './bankPayoutProvider': { mode: () => 'hyperwallet-mock', assertConfigured() {}, lookup: async () => null, submit: async () => { submits++; } }
    });
    assert.equal(await worker.processOne(), true); assert.equal(submits, 0);
    assert.equal(retry['payout.state'], 'unknown'); assert.ok(retry['payout.nextAttemptAt'] > new Date());
});
