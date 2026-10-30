const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('./loadWithMocks');
const { checkPermission } = require('../src/middleware/auth');
function response() { return { code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } }; }
test('permission checks reject customers and inactive super admins', () => {
    for (const user of [null, { constructor: { modelName: 'User' }, isActive: true, isSuperAdmin: true }, { constructor: { modelName: 'Admin' }, isActive: false, isSuperAdmin: true }]) {
        const res = response(); let passed = false;
        checkPermission('users', 'write')({ user }, res, () => { passed = true; });
        assert.equal(res.code, 403); assert.equal(passed, false);
    }
});
test('read-only admins cannot write; active super admins can', () => {
    const user = { constructor: { modelName: 'Admin' }, isActive: true, permissions: [{ resource: 'users', access: 'read' }] };
    let passed = false; checkPermission('users', 'read')({ user }, response(), () => { passed = true; }); assert.equal(passed, true);
    const res = response(); checkPermission('users', 'write')({ user }, res, () => assert.fail('write allowed')); assert.equal(res.code, 403);
    user.isSuperAdmin = true; checkPermission('users', 'write')({ user }, response(), () => { passed = true; });
});
test('admin tokens cannot fall back to customer accounts', async () => {
    let userLookups = 0;
    const { protect } = load('../src/middleware/auth.js', {
        jsonwebtoken: { verify: () => ({ id: 'test', role: 'admin' }) },
        '../models/Admin': { findById: async () => null },
        '../models/User': { findById: async () => { userLookups++; return {}; } }
    });
    const res = response(); await protect({ headers: { authorization: 'Bearer test' } }, res, () => assert.fail('invalid account allowed'));
    assert.equal(userLookups, 0); assert.equal(res.code, 401);
});
test('production errors hide internal details and recognize malformed IDs', () => {
    const errorHandler = load('../src/middleware/errorHandler.js', {}, { process: { env: { NODE_ENV: 'production' } }, console: { error() {} } });
    const res = response(); errorHandler(new Error('secret provider payload'), { method: 'POST', path: '/pay' }, res, () => {});
    assert.equal(res.code, 500); assert.ok(!JSON.stringify(res.body).includes('secret'));
    const malformed = response(); errorHandler({ name: 'CastError', message: 'Invalid ID' }, { method: 'GET', path: '/booking' }, malformed, () => {}); assert.equal(malformed.code, 400);
});
