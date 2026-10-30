const test = require('node:test');
const assert = require('node:assert/strict');
const { validateBooking } = require('../src/middleware/validation');
async function validate(body) {
    const req = { body }; let response;
    const res = { status(code) { this.code = code; return this; }, json(result) { response = result; } };
    for (const rule of validateBooking) {
        if (rule.run) await rule.run(req);
        else rule(req, res, () => {});
    }
    return { body: req.body, response, code: res.code };
}
const order = () => ({ services: [{ service: '0123456789abcdef01234567', quantity: '2' }], address: { addressLine: 'Example street' }, phone: '+12345678901' });
test('booking quantities are normalized to numbers before price calculations', async () => {
    const result = await validate(order()); assert.equal(result.response, undefined); assert.equal(result.body.services[0].quantity, 2);
});
test('booking validation rejects malformed service IDs and excessive quantities', async () => {
    for (const item of [{ service: 'invalid', quantity: 1 }, { service: '0123456789abcdef01234567', quantity: 101 }]) {
        const result = await validate({ ...order(), services: [item] }); assert.equal(result.code, 400);
    }
});
