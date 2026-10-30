const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('./loadWithMocks');
const id = '0123456789abcdef01234567';
function setup(role = 'user', owner = true, extra = {}) {
    const handlers = {}, rooms = [], events = [];
    const socket = { userRole: role, user: { _id: 'technician', isActive: true, ...extra }, on(name, handler) { handlers[name] = handler; }, join(room) { rooms.push(room); }, leave() {} };
    const { registerJobHandlers } = load('../src/socket/jobHandlers.js', {
        '../models/TechnicianJob': { exists: async () => owner },
        '../models/TechnicianJobRequest': { exists: async () => owner }
    });
    registerJobHandlers({ to: room => ({ emit: (event, payload) => events.push({ room, event, payload }) }) }, socket);
    return { handlers, rooms, events };
}
test('customers cannot subscribe to technician or admin job rooms', async () => {
    const state = setup(); await state.handlers['request:join'](id); state.handlers['job:watch'](id);
    state.handlers['admin:join'](); state.handlers['technician:join']('other'); assert.equal(state.rooms.length, 0);
});
test('technicians only join requests they own and their own notification room', async () => {
    const denied = setup('technician', false); await denied.handlers['request:join'](id); assert.equal(denied.rooms.length, 0);
    const allowed = setup('technician'); await allowed.handlers['request:join'](id); allowed.handlers['technician:join']('technician'); assert.equal(allowed.rooms.length, 2);
});
test('location broadcasts require assigned ownership and use authenticated identity', async () => {
    const denied = setup('technician', false); await denied.handlers['technician:location']({ jobId: id, lat: 0, lng: 0 }); assert.equal(denied.events.length, 0);
    const allowed = setup('technician'); await allowed.handlers['technician:location']({ jobId: id, technicianId: 'spoofed', lat: 0, lng: 0 });
    assert.equal(allowed.events.length, 2); assert.equal(allowed.events[0].payload.technicianId, 'technician');
    await allowed.handlers['technician:location']({ jobId: id, lat: 999, lng: 0 }); assert.equal(allowed.events.length, 2);
});
test('job subscriptions require active admin job read permission', () => {
    const denied = setup('admin'); denied.handlers['admin:join'](); assert.equal(denied.rooms.length, 0);
    const allowed = setup('admin', true, { permissions: [{ resource: 'technician_jobs', access: 'read' }] }); allowed.handlers['admin:join'](); assert.deepEqual(allowed.rooms, ['admin']);
});
