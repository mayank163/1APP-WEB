const test = require('node:test');
const assert = require('node:assert/strict');
const { rankTechnicians } = require('../src/services/technicianRouting');

test('all technicians includes unmatched and inactive accounts without changing the default matching list', () => {
    const technicians = [
        { _id: 'matching', name: 'Matching', accountStatus: 'active' },
        { _id: 'new', name: 'New', accountStatus: 'active' },
        { _id: 'inactive', name: 'Inactive', accountStatus: 'inactive' },
    ];
    const job = { category: 'Cleaning' };
    const history = [{ status: 'completed', category: 'Cleaning', assignedTechnician: { _id: 'matching' } }];
    const available = rankTechnicians(job, history, technicians);
    assert.deepEqual(available.map(t => t._id), ['matching']);
    const all = rankTechnicians(job, history, technicians, { includeAll: true });
    assert.equal(all.length, 3);
    assert.equal(all[0]._id, 'matching');
    assert.equal(all.find(t => t._id === 'new').matchingJobCount, 0);
    assert.equal(all.find(t => t._id === 'inactive').accountStatus, 'inactive');
});
