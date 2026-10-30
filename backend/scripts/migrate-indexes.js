// Run during a maintenance window with registration writes paused. Back up first.
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const User = require('../src/models/User');
const Service = require('../src/models/Service');
const TechnicianJob = require('../src/models/TechnicianJob');
async function dropIfPresent(collection, name) {
    try { await collection.dropIndex(name); }
    catch (error) { if (![26, 27].includes(error.code)) throw error; }
}
async function migrate() {
    if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required.');
    await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
    try {
        await dropIfPresent(Service.collection, 'name_1');
        await dropIfPresent(TechnicianJob.collection, 'coordinates_2dsphere');
        // Only replace known email/phone indexes if their definitions changed.
        // Preserve unrelated indexes; never syncIndexes() against a live collection.
        const changes = await User.diffIndexes();
        for (const name of changes.toDrop.filter(name => ['email_1', 'phone_1'].includes(name))) {
            await dropIfPresent(User.collection, name);
        }
        await User.createIndexes();
        await require('../src/models/Notification').createIndexes();
        console.log('Index migration completed.');
    } finally { await mongoose.disconnect(); }
}
if (require.main === module) migrate().catch(error => {
    console.error(`Index migration failed: ${error.message}`);
    process.exitCode = 1;
});
module.exports = migrate;
