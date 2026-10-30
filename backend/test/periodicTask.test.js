const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('./loadWithMocks');
test('periodic jobs do not overlap and shutdown waits for pending work', async () => {
    let tick, resolve, runs = 0, cleared = false;
    const { startPeriodicTask } = load('../src/services/periodicTask.js', {}, {
        setInterval(fn) { tick = fn; return { unref() {} }; }, clearInterval() { cleared = true; }
    });
    const stop = startPeriodicTask('test', () => { runs++; return new Promise(done => { resolve = done; }); }, 10);
    await Promise.resolve(); tick(); tick(); assert.equal(runs, 1);
    let stopped = false; const waiting = stop().then(() => { stopped = true; });
    await Promise.resolve(); assert.equal(stopped, false); assert.equal(cleared, true);
    resolve(); await waiting; tick(); assert.equal(runs, 1);
});
test('failed jobs log metadata and can retry next interval', async () => {
    let tick, logs = [];
    const { startPeriodicTask } = load('../src/services/periodicTask.js', {}, {
        setInterval(fn) { tick = fn; return { unref() {} }; }, clearInterval() {},
        console: { error: message => logs.push(message) }
    });
    let runs = 0;
    const stop = startPeriodicTask('test', () => { runs++; throw new Error('secret payload'); }, 10);
    // Flush the task/catch/finally promise chain before scheduling its retry.
    for (let i = 0; i < 8; i++) await Promise.resolve();
    tick(); for (let i = 0; i < 8; i++) await Promise.resolve();
    await stop(); assert.equal(runs, 2); assert.equal(logs.length, 2); assert.ok(!logs.join('').includes('secret'));
});
