const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('./loadWithMocks');
function setup(active) {
    const calls = [];
    const { cancelCustomerBooking } = load('../src/services/cancelCustomerBooking.js', {
        mongoose: { connection: { transaction: async fn => fn('session') } },
        '../models/Booking': { findOneAndUpdate: async (query, update, options) => { calls.push({ query, update, options }); return { status: 'Cancelled' }; } },
        '../models/TechnicianJob': {
            findOne: () => ({ session: async () => ({ _id: 'job' }) }),
            findOneAndUpdate: async (query, update, options) => {
                assert.equal(options.session, 'session'); assert.ok(query.status.$in.includes('open')); assert.equal(query['assignedTechnician._id'], null);
                assert.equal(update.$set.status, 'cancelled'); return active ? null : { _id: 'job' };
            }
        }
    });
    return { cancelCustomerBooking, calls };
}
test('cancellation updates linked open jobs and customer booking within one transaction', async () => {
    const state = setup(false); const booking = await state.cancelCustomerBooking({ _id: 'booking', user: 'customer' });
    assert.equal(booking.status, 'Cancelled'); assert.equal(state.calls[0].options.session, 'session');
    assert.equal(state.calls[0].query.user, 'customer'); assert.ok(state.calls[0].query.status.$in.includes('Pending'));
});
test('concurrent technician assignment prevents cancelling customer booking', async () => {
    const state = setup(true);
    await assert.rejects(() => state.cancelCustomerBooking({ _id: 'booking', user: 'customer' }), error => error.statusCode === 409);
    assert.equal(state.calls.length, 0);
});
