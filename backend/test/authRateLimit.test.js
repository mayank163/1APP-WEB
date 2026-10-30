const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('./loadWithMocks');
test('account throttling shares keys across endpoints without storing raw identifiers', () => {
    const options = [];
    const { accountIdentifier } = load('../src/middleware/authRateLimit.js', {
        'express-rate-limit': { rateLimit: config => { options.push(config); return () => {}; } }
    });
    const account = options[1];
    const first = { body: { email: ' Person@Example.com ' }, path: '/login' };
    const second = { body: { email: 'person@example.com' }, path: '/reset-password' };
    assert.equal(account.keyGenerator(first), account.keyGenerator(second));
    assert.ok(!account.keyGenerator(first).includes('example'));
    assert.equal(accountIdentifier({ body: { phone: '+1 (234) 567-8901' } }), 'phone:12345678901');
    assert.equal(account.skip({ body: {} }), true);
    assert.ok(options[0].limit > account.limit);
});
