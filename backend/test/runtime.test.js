const test = require('node:test');
const assert = require('node:assert/strict');
const { getRuntimeConfig, createCorsOptions } = require('../src/config/runtime');
const base = { MONGODB_URI: 'mongodb://localhost/test', JWT_SECRET: 'test-only' };
test('startup rejects missing database or signing key and invalid ports', () => {
    assert.throws(() => getRuntimeConfig({}), /MONGODB_URI/);
    assert.throws(() => getRuntimeConfig({ MONGODB_URI: base.MONGODB_URI }), /JWT_SECRET/);
    for (const PORT of ['0', '-1', '65536', 'abc']) assert.throws(() => getRuntimeConfig({ ...base, PORT }), /PORT/);
    assert.equal(getRuntimeConfig(base).port, 5000);
});
test('production requires explicit origins and rejects wildcard/path origins', () => {
    assert.throws(() => getRuntimeConfig({ ...base, NODE_ENV: 'production' }), /CORS_ORIGINS/);
    for (const CORS_ORIGINS of ['*', 'https://example.com/path', 'null']) assert.throws(() => getRuntimeConfig({ ...base, CORS_ORIGINS }), /CORS_ORIGINS/);
    const options = createCorsOptions(['https://example.com']);
    for (const [origin, expected] of [['https://example.com', true], ['https://other.com', false], [undefined, true]]) {
        options.origin(origin, (error, allowed) => { assert.equal(error, null); assert.equal(allowed, expected); });
    }
});
test('proxy and rate-limit configuration fail fast', () => {
    assert.throws(() => getRuntimeConfig({ ...base, TRUST_PROXY: 'true' }), /TRUST_PROXY/);
    assert.throws(() => getRuntimeConfig({ ...base, API_RATE_LIMIT: '0' }), /API_RATE_LIMIT/);
    assert.equal(getRuntimeConfig({ ...base, BACKGROUND_JOBS_ENABLED: 'false' }).backgroundJobs, false);
});
