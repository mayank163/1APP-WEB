const mongoose = require('mongoose');
const Booking = require('../models/Booking');
const TechnicianJob = require('../models/TechnicianJob');
const fail = (message, statusCode) => Object.assign(new Error(message), { statusCode });
async function cancelCustomerBooking(booking, statusNote) {
    return mongoose.connection.transaction(async session => {
        const job = await TechnicianJob.findOne({ sourceBooking: booking._id }).session(session);
        if (job) {
            const cancelled = await TechnicianJob.findOneAndUpdate({ _id: job._id, status: { $in: ['draft', 'open'] }, 'assignedTechnician._id': null }, {
                $set: { status: 'cancelled' },
                $push: { statusHistory: { status: 'cancelled', changedAt: new Date(), note: statusNote || 'Booking cancelled' } }
            }, { session, returnDocument: 'after' });
            if (!cancelled) throw fail('This booking has active technician work and cannot be cancelled.', 409);
        }
        const cancelled = await Booking.findOneAndUpdate({ _id: booking._id, user: booking.user, status: { $in: ['Pending', 'Confirmed'] } },
            { $set: { status: 'Cancelled' } }, { session, returnDocument: 'after' });
        if (!cancelled) throw fail('Booking changed while cancelling. Please refresh and try again.', 409);
        return cancelled;
    });
}
module.exports = { cancelCustomerBooking };
