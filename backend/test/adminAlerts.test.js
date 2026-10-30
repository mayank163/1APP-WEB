const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('./loadWithMocks');

test('new admin alerts select only active admins with matching read permissions and use private delivery', async () => {
    let filter, sent;
    const recipients = [{ _id: 'admin1' }];
    const { alert } = load('../src/services/adminAlerts.js', {
        '../models/Admin': { find: query => { filter = query; return { select: async () => recipients }; } },
        './notificationService': async payload => { sent = payload; },
    });
    await alert({ key: 'event1', type: 'refund_requested', title: 'Refund', message: 'Review', resource: 'support' });
    assert.equal(filter.isActive, true);
    assert.equal(filter.$or[1].permissions.$elemMatch.resource, 'support');
    assert.deepEqual(Array.from(filter.$or[1].permissions.$elemMatch.access.$in), ['read', 'both']);
    assert.equal(sent.privateAdminDelivery, true);
    assert.equal(sent.eventKey, 'event1');
    assert.equal(sent.recipients, recipients);
    assert.equal(sent.data.priority, 'high');
});

test('notification failure does not fail the business operation', async () => {
    const { alert } = load('../src/services/adminAlerts.js', {
        '../models/Admin': { find: () => { throw new Error('offline'); } },
        './notificationService': async () => {},
    });
    await assert.doesNotReject(alert({ type: 'booking_created' }));
});

test('duplicate event keys persist and deliver only once; racing upserts are ignored', async () => {
    let inserts = 0, emissions = 0;
    const records = new Map();
    const Notification = {
        updateOne: async (filter, update) => {
            if (records.has(filter.eventKey)) return { upsertedCount: 0 };
            records.set(filter.eventKey, { ...update.$setOnInsert, _id: 'notification1' });
            inserts++;
            return { upsertedCount: 1, upsertedId: 'notification1' };
        },
        findById: async () => [...records.values()][0],
    };
    const send = load('../src/services/notificationService.js', {
        '../config/firebase': {}, 'firebase-admin/messaging': {},
        '../models/Notification': Notification,
        '../utils/socketInstance': { getIO: () => ({ to: room => { assert.equal(room, 'admin:a1'); return { emit: () => emissions++ }; } }) },
        '../models/User': {}, '../models/Admin': {},
    });
    const payload = { recipients: [{ _id: 'a1', modelName: 'Admin' }], eventKey: 'unique', type: 'test', title: 'Test', message: 'Test', privateAdminDelivery: true, push: false };
    await send(payload);
    await send(payload);
    assert.equal(inserts, 1);
    assert.equal(emissions, 1);
    Notification.updateOne = async () => { throw Object.assign(new Error('duplicate'), { code: 11000 }); };
    await send({ ...payload, eventKey: 'race' });
    assert.equal(emissions, 1);
});

test('worker checks assignment, exact arrival time and licence expiry; summaries are quiet and stable', async () => {
    const sent = [], filters = [];
    const now = new Date('2026-10-30T12:00:00Z');
    const query = values => ({ select() { return this; }, lean() { return this; }, cursor: async function* () { yield* values; } });
    const scan = load('../src/services/adminAlertWorker.js', {
        '../models/Booking': { find: f => { filters.push(f); return query([{ _id: 'b1' }, { _id: 'b2' }]); }, countDocuments: async () => 2 },
        '../models/TechnicianJob': { exists: async f => f.sourceBooking === 'b2', find: f => { filters.push(f); return query([{ _id: 'j1', jobDate: { from: new Date('2026-10-30T10:00:00Z') } }]); } },
        '../models/User': { find: f => { filters.push(f); return query([{ _id: 'u1', technicianProfile: { drivingLicense: { expiryDate: new Date('2026-11-01') } } }]); } },
        '../models/Notification': { exists: async () => false },
        './adminAlerts': { alert: async payload => sent.push(payload) },
    }).scan;
    await scan(now);
    await scan(now);
    assert.equal(sent.filter(a => a.type === 'booking_unassigned').length, 2);
    assert.equal(filters[1]['jobDate.from'].$lte.toISOString(), '2026-10-30T11:30:00.000Z');
    assert.equal(sent[3].key, 'daily_summary:2026-10-29');
    assert.equal(sent[3].push, false);
    assert.equal(sent[3].key, sent[7].key);
    assert.equal(sent[1].type, 'technician_delayed');
    assert.equal(sent[2].type, 'document_expiring');
});
