const Admin = require('../models/Admin');
const sendNotification = require('./notificationService');

// Alerts must never make a successful booking/payment/profile operation fail.
async function alert({ key, type, title, message, resource, data = {}, priority = 'high', push = true }) {
    try {
        const admins = await Admin.find({ isActive: true, $or: [
            { isSuperAdmin: true },
            { permissions: { $elemMatch: { resource, access: { $in: ['read', 'both'] } } } },
        ] }).select('_id fcmTokens');
        await sendNotification({ recipients: admins, eventKey: key, type, title, message,
            data: { ...data, priority }, privateAdminDelivery: true, push });
    } catch (error) {
        console.error('[AdminAlert] Delivery failed', { type, code: error.code || 'unknown' });
    }
}
const bookingAlert = (booking, type, message, suffix = '') => alert({
    key: `${type}:${booking._id}${suffix}`, type,
    title: ({ booking_created: 'New customer booking', booking_cancelled: 'Booking cancelled',
        job_completed: 'Job completed', payment_failed: 'Payment failed', low_rating: 'Low customer rating' })[type],
    message, resource: 'bookings', data: { bookingId: String(booking._id) },
    priority: ['job_completed', 'low_rating'].includes(type) ? 'medium' : 'high',
});
module.exports = { alert, bookingAlert };
