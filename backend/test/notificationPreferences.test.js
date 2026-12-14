const assert = require('node:assert/strict');
const test = require('node:test');
const User = require('../src/models/User');
const Notification = require('../src/models/Notification');
const sendNotification = require('../src/services/notificationService');

test('does not save or deliver app notifications to users who turned them off', async (t) => {
    const recipient = {
        _id: 'user-1',
        role: 'user',
        fcmTokens: [],
        constructor: { modelName: 'User' }
    };

    t.mock.method(User, 'findOne', () => ({
        select: () => Promise.resolve(recipient)
    }));
    t.mock.method(User, 'find', (query) => ({
        select: () => ({
            lean: async () => query.notificationsEnabled === false ? [{ _id: recipient._id }] : []
        })
    }));
    const insertMany = t.mock.method(Notification, 'insertMany', async documents => documents);

    await sendNotification.sendToUser(recipient._id, {
        type: 'booking-update',
        title: 'Booking updated',
        message: 'Your booking has changed.',
        data: {},
        push: false
    });

    assert.equal(insertMany.mock.callCount(), 0);
});
