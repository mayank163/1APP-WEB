const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('./loadWithMocks');

function setup({ status = 'active', invited = false, current = false } = {}) {
    const chain = value => ({ select() { return this; }, session() { return this; }, lean: async () => value });
    const job = { _id: 'job', status: current ? 'assigned' : 'open', category: 'Cleaning',
        assignedTechnician: current ? { _id: 'tech' } : {}, assignedRequest: current ? 'request' : null };
    let created = 0;
    const controller = load('../src/controllers/jobInvitationController.js', {
        mongoose: { isValidObjectId: () => true, connection: { transaction: async fn => fn('session') } },
        '../models/TechnicianJob': { findById: () => ({ session: async () => job }), find: () => chain([]), updateOne: async () => ({ matchedCount: 1 }) },
        '../models/User': { find: () => chain([{ _id: 'tech', name: 'New Technician', role: 'technician', accountStatus: status }]) },
        '../models/TechnicianJobRequest': {
            find: () => chain(invited ? [{ technician: 'tech', status: 'pending' }] : []),
            create: async rows => { created++; return rows.map(row => ({ ...row, _id: 'invitation' })); },
            findById: () => ({ populate: async () => ({}) }),
        },
        '../socket/technicianPresence': { isPresenceOnline: () => false },
        '../utils/socketInstance': { getIO: () => ({ to: () => ({ emit() {} }), emit() {} }) },
        '../services/notificationService': { sendToTechnician: async () => {} },
    });
    return { controller, created: () => created };
}
async function invite(state) {
    let error;
    const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
    await state.controller.sendInvitation({ params: { jobId: 'job' }, body: { technicianIds: ['tech'] }, user: { _id: 'admin' } }, res, err => { error = err; });
    return { res, error };
}
test('active technicians without matching work history can receive invitations', async () => {
    for (const status of ['active', 'online', 'offline']) {
        const state = setup({ status });
        const { res, error } = await invite(state);
        assert.equal(error, undefined);
        assert.equal(res.code, 201);
        assert.equal(state.created(), 1);
    }
});
test('inactive, already invited, and currently assigned technicians remain blocked', async () => {
    for (const options of [{ status: 'inactive' }, { invited: true }, { current: true }]) {
        const state = setup(options);
        const { error } = await invite(state);
        assert.equal(error.statusCode, 409);
        assert.equal(state.created(), 0);
    }
});
