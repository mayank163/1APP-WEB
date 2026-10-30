const Booking = require('../models/Booking');
const User = require('../models/User');
const Job = require('../models/TechnicianJob');
const Notification = require('../models/Notification');
const { alert } = require('./adminAlerts');
const { startPeriodicTask } = require('./periodicTask');
const MINUTE = 60000;

async function scan(now = new Date()) {
    // Cursors keep memory bounded. Durable event keys prevent repeat alerts across restarts/workers.
    for await (const booking of Booking.find({ status: { $in: ['Pending', 'Confirmed'] },
        createdAt: { $lte: new Date(now - 30 * MINUTE) },
        'assignedTechnician.name': { $in: ['', null] }, 'assignedTechnician.phone': { $in: ['', null] },
    }).select('_id').lean().cursor()) {
        // Assignment in the workorder is authoritative even before the booking projection catches up.
        if (await Job.exists({ sourceBooking: booking._id, 'assignedTechnician._id': { $ne: null } })) continue;
        await alert({ key: `booking_unassigned:${booking._id}`, type: 'booking_unassigned', title: 'Booking awaiting assignment',
            message: 'A booking has waited at least 30 minutes for assignment.', resource: 'bookings', data: { bookingId: String(booking._id) } });
    }
    for await (const job of Job.find({ status: { $in: ['assigned', 'ontheway'] }, reachedAt: null,
        'assignedTechnician._id': { $ne: null },
        'jobDate.from': { $ne: null, $lte: new Date(now - 30 * MINUTE) },
    }).select('_id jobDate.from').lean().cursor()) {
        await alert({ key: `technician_delayed:${job._id}:${job.jobDate.from.toISOString()}`, type: 'technician_delayed',
            title: 'Technician arrival overdue', message: 'No arrival is recorded 30 minutes after the scheduled start. Confirm the technician’s status.',
            resource: 'technician_jobs', data: { jobId: String(job._id) } });
    }
    for await (const user of User.find({ role: 'technician',
        'technicianProfile.drivingLicense.expiryDate': { $gte: now, $lte: new Date(+now + 30 * 86400000) },
    }).select('_id technicianProfile.drivingLicense.expiryDate').lean().cursor()) {
        const expiry = user.technicianProfile.drivingLicense.expiryDate;
        await alert({ key: `document_expiring:${user._id}:${expiry.toISOString()}`, type: 'document_expiring',
            title: 'Technician licence expiring', message: `A technician’s driving licence expires on ${expiry.toISOString().slice(0, 10)}.`,
            resource: 'technician_verification', priority: 'medium', data: { technicianId: String(user._id) } });
    }
    // Completed UTC calendar day; stable boundaries make multi-worker/restart delivery idempotent.
    const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const start = new Date(+end - 86400000);
    const date = start.toISOString().slice(0, 10);
    if (await Notification.exists({ type: 'daily_summary', eventKey: `daily_summary:${date}` })) return;
    const [bookings, cancellations, pending, paid] = await Promise.all([
        Booking.countDocuments({ createdAt: { $gte: start, $lt: end } }),
        Booking.countDocuments({ status: 'Cancelled', updatedAt: { $gte: start, $lt: end } }),
        Booking.countDocuments({ status: { $in: ['Pending', 'Confirmed'] } }),
        Booking.countDocuments({ createdAt: { $gte: start, $lt: end }, paymentStatus: 'Paid' }),
    ]);
    await alert({ key: `daily_summary:${date}`, type: 'daily_summary', title: `Daily activity summary — ${date} UTC`,
        message: `${bookings} new bookings; ${cancellations} cancelled bookings last updated that day; ${pending} bookings currently pending/confirmed; ${paid} new bookings paid.`,
        resource: 'bookings', priority: 'low', push: false, data: { summaryDate: date } });
}
const start = () => startPeriodicTask('admin_alerts', scan, 5 * MINUTE);
module.exports = { scan, start };
