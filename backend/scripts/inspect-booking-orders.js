// Read-only by default. Stop the backend and back up before applying a repair.
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const mongoose = require('mongoose');

async function inspect(collection) {
    return collection.aggregate([
        { $match: { 'paymentDetails.orderId': { $exists: true } } },
        { $group: { _id: '$paymentDetails.orderId', count: { $sum: 1 }, bookingIds: { $push: '$_id' } } },
        { $match: { count: { $gt: 1 } } }
    ]).toArray();
}

async function clearTestOrder(collection, orderId) {
    // Keep the original value on every affected record for later review.
    // Never delete bookings or change payment status, amount, or payment IDs.
    return collection.updateMany(
        { 'paymentDetails.orderId': orderId },
        {
            $set: { 'paymentDetails.legacyTestOrderId': orderId },
            $unset: { 'paymentDetails.orderId': '' }
        }
    );
}

async function main() {
    const args = process.argv.slice(2);
    const apply = args.includes('--apply');
    const option = args.indexOf('--test-order-id');
    const testOrderId = option === -1 ? null : args[option + 1];
    if (apply && (!testOrderId || testOrderId.startsWith('--'))) {
        throw new Error('--apply requires --test-order-id VALUE. Only use this for confirmed dummy payment IDs.');
    }
    if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required.');
    await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false, serverSelectionTimeoutMS: 10000 });
    try {
        const collection = mongoose.connection.collection('bookings');
        const duplicates = await inspect(collection);
        console.log('Duplicate booking order IDs:', JSON.stringify(duplicates, null, 2));
        if (apply) {
            const result = await clearTestOrder(collection, testOrderId);
            console.log(`Archived and cleared the confirmed test order ID on ${result.modifiedCount} bookings. No bookings deleted.`);
            const remaining = await inspect(collection);
            if (remaining.length) {
                console.log('Other duplicate order IDs remain. Review them before restarting.');
                process.exitCode = 1;
            }
        } else {
            console.log('Read-only inspection complete. No records changed.');
        }
    } finally {
        await mongoose.disconnect();
    }
}

if (require.main === module) main().catch(error => {
    const message = String(error.message).replace(/mongodb(?:\+srv)?:\/\/[^\s]+/gi, '[redacted MongoDB URI]');
    console.error(`Booking order inspection failed: ${message}`);
    process.exitCode = 1;
});
module.exports = { inspect, clearTestOrder };
