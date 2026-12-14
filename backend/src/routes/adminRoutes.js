const express = require('express');
const router = express.Router();
const adminController = require('../controllers/adminController');
const adminBookingInvoiceController = require('../controllers/adminBookingInvoiceController');
const { protect, checkPermission } = require('../middleware/auth');

const { authIpLimiter, authAccountLimiter } = require('../middleware/authRateLimit');

// Public
router.post('/login', authIpLimiter, authAccountLimiter, adminController.login);


// All routes below require a valid admin token
router.use(protect);

// Validate the saved session without requiring a section permission.
router.get('/me', (req, res) => {
    if (req.user.constructor.modelName !== 'Admin' || !req.user.isActive) {
        return res.status(401).json({ success: false, message: 'Please log in as an active admin.' });
    }
    const { id, name, email, role, isSuperAdmin, isActive, permissions } = req.user;
    return res.json({ success: true, data: { admin: { id, name, email, role, isSuperAdmin, isActive, permissions } } });
});

// Dashboard & bookings
router.get('/stats', checkPermission('dashboard', 'read'), adminController.getDashboardStats);
router.get('/bookings', checkPermission('bookings', 'read'), adminController.getAllBookings);
router.put('/bookings/:id', checkPermission('bookings', 'write'), adminController.updateBookingStatus);
router.get('/bookings/:id/invoice', checkPermission('bookings', 'read'), adminBookingInvoiceController.getInvoice);
router.post('/bookings/:id/invoice', checkPermission('bookings', 'write'), adminBookingInvoiceController.createInvoice);
router.post('/users', checkPermission('users', 'write'), adminController.createCustomer);
router.put('/users/:id', checkPermission('users', 'write'), adminController.updateCustomer);
router.get('/users', checkPermission('users', 'read'), adminController.getAllUsers);
router.patch('/users/:id/status', checkPermission('users', 'write'), adminController.updateUserAccountStatus);

// Sub-admin management (super admin only via isSuperAdmin check inside checkPermission)
router.get('/sub-admins/resources', adminController.getResources);
router.get('/sub-admins', checkPermission('sub_admins', 'read'), adminController.getSubAdmins);
router.post('/sub-admins', checkPermission('sub_admins', 'write'), adminController.createSubAdmin);
router.put('/sub-admins/:id', checkPermission('sub_admins', 'write'), adminController.updateSubAdmin);
router.delete('/sub-admins/:id', checkPermission('sub_admins', 'write'), adminController.deleteSubAdmin);

module.exports = router;
