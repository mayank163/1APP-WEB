const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('./loadWithMocks');
function response() { return { code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } }; }
function setup(overrides = {}) {
    const attempt = { _id: 'attempt', user: 'customer', totalAmount: 10, paymentDetails: { provider: 'stripe', orderId: 'pi_test', currency: 'USD' }, status: 'Pending', updatedAt: new Date(), save: async () => {} };
    let created = 0, retrieved = 0;
    const booking = { _id: 'booking', user: 'customer' };
    const chain = { populate() { return this; }, then(resolve) { return Promise.resolve(booking).then(resolve); } };
    const PaymentAttempt = { findOne: async () => attempt, findOneAndUpdate: async () => attempt, findById: async () => attempt, updateOne: async () => {} };
    const Booking = { findOne: async () => null, findById: () => chain, create: async () => { created++; return booking; } };
    const intent = { id: 'pi_test', latest_charge: 'ch_test', metadata: { paymentAttemptId: 'attempt', userId: 'customer' }, currency: 'usd', amount: 1000, amount_received: 1000, status: 'succeeded' };
    const mocks = {
        '../services/adminAlerts': { bookingAlert: async () => {}, alert: async () => {} },
        '../services/offerService': { settle: async () => {} }, '../models/Booking': Booking,
        '../models/Review': {}, '../models/Admin': {}, '../models/PaymentAttempt': PaymentAttempt, '../models/Service': {},
        '../config/stripe': { paymentIntents: { retrieve: async () => { retrieved++; return intent; } } }, '../config/paypal': {},
        '../utils/invoiceService': {}, '../utils/emailService': { sendBookingConfirmed: async () => {}, sendBookingCancelled: async () => {} }
    };
    Object.assign(mocks, overrides);
    return { controller: load('../src/controllers/bookingController.js', mocks), attempt, Booking, PaymentAttempt, intent, counts: () => ({ created, retrieved }) };
}
const req = () => ({ body: { paymentAttemptId: 'attempt', stripePaymentIntentId: 'pi_test' }, user: { id: 'customer' } });
async function verify(state, request = req()) {
    const res = response(); await state.controller.verifyPayment(request, res, error => { throw error; }); return res;
}
test('confirmed provider payment creates a booking once; replay returns existing booking', async () => {
    const state = setup(); const first = await verify(state);
    assert.equal(first.code, 201); assert.equal(state.counts().created, 1);
    state.Booking.findOne = async () => ({ _id: 'booking' });
    const replay = await verify(state); assert.equal(replay.code, 200);
    assert.equal(state.counts().created, 1); assert.equal(state.counts().retrieved, 1);
});
test('verification refuses incomplete, wrong amount, wrong currency, and wrong owner payments', async () => {
    for (const patch of [{ status: 'processing' }, { amount: 1 }, { amount_received: 1 }, { currency: 'inr' }, { metadata: { paymentAttemptId: 'attempt', userId: 'other-customer' } }]) {
        const state = setup(); Object.assign(state.intent, patch);
        const res = await verify(state); assert.ok([400, 409].includes(res.code)); assert.equal(state.counts().created, 0);
    }
});
test('verification scopes payment attempts to the authenticated customer', async () => {
    const state = setup(); state.PaymentAttempt.findOne = async query => {
        assert.equal(query.user, 'customer'); return null;
    };
    assert.equal((await verify(state)).code, 404); assert.equal(state.counts().retrieved, 0);
});
test('concurrent verification does not create a second booking', async () => {
    const state = setup(); state.PaymentAttempt.findOneAndUpdate = async () => null;
    assert.equal((await verify(state)).code, 409); assert.equal(state.counts().created, 0);
});
test('verification releases its processing lease after a provider rejects payment', async () => {
    const state = setup(); state.intent.status = 'requires_payment_method'; let released = false;
    state.PaymentAttempt.updateOne = async (query, update) => {
        assert.equal(query.status, 'Processing'); assert.equal(update.$set.status, 'Pending'); released = true;
    };
    assert.equal((await verify(state)).code, 409); assert.equal(released, true);
});
test('customers cannot cancel another customer booking or active technician work', async () => {
    for (const [user, status, code] of [['other-customer', 'Pending', 403], ['customer', 'Assigned', 400], ['customer', 'Completed', 400]]) {
        const state = setup(); state.Booking.findById = async () => ({ user, status }); const res = response();
        await state.controller.cancelBooking({ params: { id: 'booking' }, user: { id: 'customer', role: 'user' }, body: {} }, res, error => { throw error; });
        assert.equal(res.code, code);
    }
});


test('customer cancellation accepts an absent body and an optional reason', async () => {
    for (const body of [undefined, null, {}, { statusNote: 'Plans changed' }]) {
        const booking = { _id: 'booking', user: 'customer', status: 'Pending' };
        const cancelled = { ...booking, status: 'Cancelled' };
        let reads = 0;
        const calls = [];
        const populated = { populate() { return this; }, then(resolve) { return Promise.resolve(cancelled).then(resolve); } };
        const state = setup({
            '../models/Booking': { findById: () => ++reads === 1 ? Promise.resolve(booking) : populated },
            '../services/cancelCustomerBooking': { cancelCustomerBooking: async (record, note) => {
                calls.push({ record, note });
                return cancelled;
            } },
            '../services/adminAlerts': { bookingAlert: async (...args) => calls.push({ alert: args }) },
        });
        const res = response();
        await state.controller.cancelBooking({ params: { id: 'booking' }, user: { id: 'customer', role: 'user' }, body }, res, error => { throw error; });
        assert.equal(res.code, 200);
        assert.equal(res.body.data.booking.status, 'Cancelled');
        assert.equal(calls[0].record, booking);
        assert.equal(calls[0].note, body?.statusNote);
        assert.equal(calls[1].alert[1], 'booking_cancelled');
    }
});
