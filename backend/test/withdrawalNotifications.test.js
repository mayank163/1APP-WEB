const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

function controller(existing = false) {
  const alerts = [];
  let historyFilter;
  const record = { _id: 'withdrawal-1', amountCents: 2550, status: 'pending', toObject() { return { ...this, encryptedBankSnapshot: 'secret' }; } };
  const user = { _id: 'technician-1', role: 'technician', bankDetails: { version: 1 } };
  const Withdrawal = {
    findOne: () => ({ session: async () => existing ? record : null }),
    find: filter => { historyFilter = filter; return { session: () => ({ lean: async () => [] }), sort: () => ({ skip: () => ({ limit: async () => [] }) }) }; },
    countDocuments: async () => 0,
    create: async () => [record]
  };
  const dependencies = {
    mongoose: { isValidObjectId: () => true, connection: { transaction: async fn => fn({}) } },
    '../models/User': { findOneAndUpdate: async () => user },
    '../models/TechnicianPayoutBank': {},
    '../models/TechnicianWithdrawal': Withdrawal,
    '../services/manualPayouts': { amountCents: body => body.amountCents, onboardingBank: () => ({ accountNumber: '1234' }), encrypt: () => 'secret', balance: () => ({ availableCents: 5000 }) },
    '../services/bankPayoutProvider': {},
    '../services/notificationService': {
      sendToAdmins: async payload => alerts.push(['admin', payload]),
      sendToTechnician: async (id, payload) => alerts.push([id, payload])
    }
  };
  const context = { exports: {}, require: name => { assert.ok(name in dependencies, name); return dependencies[name]; } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/controllers/manualPayoutController.js'), 'utf8'), context);
  return { handler: context.exports.request, history: context.exports.history, getHistoryFilter: () => historyFilter, alerts };
}

for (const existing of [false, true]) {
  test(existing ? 'idempotent replay does not send duplicate alerts' : 'new withdrawal alerts admins and technician with exact request ID', async () => {
    const { handler, alerts } = controller(existing);
    let status, body;
    await handler({ body: { amountCents: 2550 }, user: { _id: 'technician-1' }, get: () => 'valid-request-key' }, {
      status: code => { status = code; return { json: value => { body = value; } }; }
    }, error => { throw error; });
    assert.equal(status, existing ? 200 : 201);
    assert.equal(body.data.withdrawal.encryptedBankSnapshot, undefined);
    assert.equal(alerts.length, existing ? 0 : 2);
    for (const [, payload] of alerts) assert.equal(payload.data.withdrawalId, 'withdrawal-1');
  });
}

for (const [app, route] of [['admin', '/technician-payouts'], ['frontend', '/technician']]) {
  test(`${app} browser push click opens the withdrawal request`, async () => {
    let listener, opened;
    const self = { location: { origin: 'https://example.test' }, addEventListener: (event, fn) => { listener = fn; }, clients: { matchAll: async () => [], openWindow: url => { opened = url; } } };
    const source = fs.readFileSync(path.join(__dirname, '../../', app, 'public/firebase-messaging-sw.js'), 'utf8').split('importScripts')[0];
    vm.runInNewContext(source, { self, URL });
    let completion;
    listener({ stopImmediatePropagation() {}, notification: { close() {}, data: { FCM_MSG: { data: { withdrawalId: 'request-123' } } } }, waitUntil: promise => { completion = promise; } });
    await completion;
    assert.equal(opened, `https://example.test${route}?withdrawalId=request-123`);
  });
}

 test('technician withdrawal lookup always retains account ownership', async () => {
   const { history, getHistoryFilter } = controller();
   await history({ user: { _id: 'owner-1' }, query: { withdrawalId: 'withdrawal-1' } }, { json() {} }, error => { throw error; });
   assert.equal(getHistoryFilter().technician, 'owner-1');
   assert.equal(getHistoryFilter()._id, 'withdrawal-1');
 });
