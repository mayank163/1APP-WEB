const express = require('express');
const router = express.Router();
const { authIpLimiter, authAccountLimiter } = require('../middleware/authRateLimit');
const authController = require('../controllers/authController');
const { protect } = require('../middleware/auth');
const { validateRegister, validateVerifyRegister, validateLogin } = require('../middleware/validation');
const upload = require('../middleware/upload');

// Public routes
router.use(['/apple/challenge', '/apple', '/start-register', '/verify-register', '/register', '/login', '/google', '/google-signup', '/forgot-password', '/verify-password-otp', '/resend-otp', '/reset-password', '/refresh-token', '/send-otp', '/verify-otp'], authIpLimiter, authAccountLimiter);
router.post('/apple/challenge', authController.appleChallenge);
router.post('/apple', authController.appleLogin);
router.post('/start-register', validateRegister, authController.startRegister);
router.post('/verify-register', validateVerifyRegister, authController.verifyRegister);
router.post('/register', validateRegister, authController.startRegister);
router.post('/login', validateLogin, authController.login);
router.post('/google', authController.googleLogin);
router.post('/google-signup', authController.googleSignup);
router.post('/forgot-password', authController.forgotPassword);
router.post('/verify-password-otp', authController.verifyPasswordOTP);
router.post('/resend-otp', authController.resendOTP);
router.post('/reset-password', authController.resetPassword);
router.post('/refresh-token', authController.refreshToken);

// Protected routes
router.put('/change-password', protect, authController.changePassword);
router.get('/me', protect, authController.getMe);
router.delete('/me', protect, authController.deleteMe);
router.post('/logout', protect, authController.logout);
router.put('/me', protect, authController.updateMe);
router.post('/me/avatar', protect, upload.single('profileImage'), authController.uploadProfileImage);
router.post('/send-otp', protect, authController.sendVerificationOTP);
router.post('/verify-otp', protect, authController.verifyVerificationOTP);

module.exports = router;
