const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
let stop = () => {};
let stopping = false;
async function shutdown() {
    if (stopping) return;
    stopping = true;
    const deadline = setTimeout(() => process.exit(1), 15000);
    deadline.unref();
    try { await stop(); await mongoose.disconnect(); }
    finally { clearTimeout(deadline); }
}
async function start() {
    if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required.');
    await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
    stop = require('./services/backgroundJobs').startBackgroundJobs();
    console.log('Background worker started.');
}
process.once('SIGTERM', () => shutdown().catch(() => { process.exitCode = 1; }));
process.once('SIGINT', () => shutdown().catch(() => { process.exitCode = 1; }));
start().catch(async () => {
    console.error('Worker startup failed. Check database and payout configuration.');
    await shutdown();
    process.exitCode = 1;
});
