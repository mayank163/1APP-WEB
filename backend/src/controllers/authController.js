const { parseTechnicianDetails } = require('../utils/technicianDetails');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const otpService = require('../utils/otpService');
const { normalizePhone, phoneQuery } = require('../utils/phone');
const { uploadFile, deleteFile } = require('../utils/s3Upload');
const {
    sendWelcomeEmail,
    sendLoginNotification,
    sendPasswordResetSuccess,
} = require('../utils/emailService');

const { verifyAppleIdentity, createAppleChallenge, exchangeAppleCode, revokeAppleGrant } = require('../utils/appleAuth');
const AppleGrant = require('../models/AppleGrant');
const TechnicianAppleGrant = require('../models/TechnicianAppleGrant');

const pendingRegistrations = new Map();
const PENDING_REGISTRATION_TTL = 5 * 60 * 1000;

exports.logout = async (req, res, next) => {
    try {
        const token = String(req.body?.fcmToken || '').trim();
        const update = { $inc: { tokenVersion: 1 } };
        if (token) update.$pull = { fcmTokens: token };
        await req.user.constructor.findByIdAndUpdate(req.user._id, update);
        res.json({ success: true, message: 'Logged out successfully.' });
    } catch (error) {
        next(error);
    }
};
const signAccessToken = (id, role, tokenVersion = 0) => {
    return jwt.sign(
        { id, role, type: 'access', tokenVersion },
        process.env.JWT_SECRET,
        {
            expiresIn: process.env.JWT_EXPIRE || '7d'
        }
    );
};

const signRefreshToken = (id, role, tokenVersion = 0) => {
    return jwt.sign(
        { id, role, type: 'refresh', tokenVersion },
        process.env.REFRESH_TOKEN_SECRET,
        {
            expiresIn: process.env.REFRESH_TOKEN_EXPIRE || '30d'
        }
    );
};

const sendTokenResponse = async (user, statusCode, res) => {
    if (user.accountStatus === 'inactive') return res.status(403).json({ success: false, message: 'This account is inactive. Please create a new account.' });
    if (user.role === 'technician' && ['invited', 'suspended', 'blocked'].includes(user.accountStatus)) return res.status(403).json({ success: false, message: 'Account is pending activation or suspended.' });
    // Atomically revoke previous sessions before issuing this login's tokens.
    const session = await User.findByIdAndUpdate(
        user._id,
        { $inc: { tokenVersion: 1 } },
        { returnDocument: 'after' }
    );
    if (!session) return res.status(401).json({ success: false, message: 'User no longer exists.' });
    user.tokenVersion = session.tokenVersion;
    const accessToken = signAccessToken(user._id, user.role, user.tokenVersion);
    const refreshToken = signRefreshToken(user._id, user.role, user.tokenVersion);

    // Hide password
    user.password = undefined;

    res.status(statusCode).json({
        success: true,
        accessToken,
        refreshToken,
        expiresIn: process.env.JWT_EXPIRE || '15m',
        data: {
            user
        }
    });
};

/**
 * @desc    Start user registration and send OTP before creating account
 * @route   POST /api/auth/start-register
 */
exports.startRegister = async (req, res, next) => {
    try {
        const { name, email, password, phone, address } = req.body;
        let appleId;
        if (req.body.appleRegistrationToken) {
            let claims;
            try {
                claims = jwt.verify(req.body.appleRegistrationToken, process.env.JWT_SECRET, {
                    algorithms: ['HS256'], audience: 'apple-registration', issuer: '1App'
                });
            } catch (_) {
                return res.status(401).json({ success: false, message: 'Apple signup expired. Continue with Apple again.' });
            }
            if (claims.type !== 'apple-registration' || claims.email !== email.toLowerCase()) {
                return res.status(400).json({ success: false, message: 'Use the email verified by Apple.' });
            }
            appleId = claims.sub;
        }


        const emailExists = await User.findOne({ email, accountStatus: { $ne: 'inactive' } });
        if (emailExists) {
            return res.status(400).json({
                success: false,
                message: 'Email is already registered'
            });
        }

        const phoneExists = await User.findOne({ phone, accountStatus: { $ne: 'inactive' } });
        if (phoneExists) {
            return res.status(400).json({
                success: false,
                message: 'Phone number is already registered'
            });
        }

        pendingRegistrations.set(phone, {
            userData: { name, email, password, phone, address, ...(appleId && { appleId, isEmailVerified: true }) },
            expires: Date.now() + PENDING_REGISTRATION_TTL
        });

        await otpService.sendOTP(phone);

        const otp = otpService.getLastOTP ? otpService.getLastOTP(phone) : null;

        res.status(200).json({
            success: true,
            message: `OTP sent to ${phone}`,
            phone,
            ...(otpService.simulationEnabled() && otp && { devOtp: otp }),
        });
    } catch (err) {
        next(err);
    }
};

/**
 * @desc    Verify registration OTP and create account
 * @route   POST /api/auth/verify-register
 */
exports.verifyRegister = async (req, res, next) => {
    try {
        const { phone, code, fcmToken } = req.body;

        if (!phone || !code) {
            return res.status(400).json({
                success: false,
                message: 'Please provide phone and OTP code'
            });
        }

        const pending = pendingRegistrations.get(phone);
        if (!pending) {
            return res.status(400).json({
                success: false,
                message: 'No pending registration found. Please sign up again.'
            });
        }

        if (Date.now() > pending.expires) {
            pendingRegistrations.delete(phone);
            return res.status(400).json({
                success: false,
                message: 'Registration OTP expired. Please sign up again.'
            });
        }

        const isValid = otpService.verifyOTP(phone, code);
        if (!isValid) {
            return res.status(400).json({
                success: false,
                message: 'Invalid or expired OTP code'
            });
        }

        const { userData } = pending;

        const emailExists = await User.findOne({ email: userData.email, accountStatus: { $ne: 'inactive' } });
        if (emailExists) {
            pendingRegistrations.delete(phone);
            return res.status(400).json({
                success: false,
                message: 'Email is already registered'
            });
        }

        const phoneExists = await User.findOne({ phone, accountStatus: { $ne: 'inactive' } });
        if (phoneExists) {
            pendingRegistrations.delete(phone);
            return res.status(400).json({
                success: false,
                message: 'Phone number is already registered'
            });
        }

        const user = await User.create({
            ...userData,
            isPhoneVerified: true,
            ...(fcmToken && { fcmTokens: [String(fcmToken).trim()] })
        });

        pendingRegistrations.delete(phone);

        sendWelcomeEmail(user).catch(err =>
            console.error('Welcome email failed:', err.message)
        );

        await sendTokenResponse(user, 201, res);
    } catch (err) {
        next(err);
    }
};

/**
 * @desc    Register a new user
 * @route   POST /api/auth/register
 */
exports.register = async (req, res, next) => {
    try {
        const { name, email, password, phone, address } = req.body;

        // Check if user already exists
        const emailExists = await User.findOne({ email, accountStatus: { $ne: 'inactive' } });
        if (emailExists) {
            return res.status(400).json({
                success: false,
                message: 'Email is already registered'
            });
        }

        const phoneExists = await User.findOne({ phone, accountStatus: { $ne: 'inactive' } });
        if (phoneExists) {
            return res.status(400).json({
                success: false,
                message: 'Phone number is already registered'
            });
        }


        

        // Create user
        const user = await User.create({
            name,
            email,
            password,
            phone,
            address
        });

        // Trigger SMS verification code
        try {
            await otpService.sendOTP(phone);
        } catch (smsError) {
            console.error('Failed to trigger initial OTP:', smsError.message);
        }

        // Send welcome email (non-blocking)
        sendWelcomeEmail(user).catch(err =>
            console.error('Welcome email failed:', err.message)
        );

        await sendTokenResponse(user, 201, res);
    } catch (err) {
        next(err);
    }
};

/**
 * @desc    Login user
 * @route   POST /api/auth/login
 */
exports.login = async (req, res, next) => {
    try {
        const { email, phone, password, fcmToken } = req.body;

        if ((!email && !phone) || !password) {
            return res.status(400).json({
                success: false,
                message: 'Please provide email or phone and password'
            });
        }

        const query = email
            ? { email: email.trim().toLowerCase() }
            : phoneQuery(normalizePhone(phone));
        const user = await User.findOne(query).select('+password');
        if (!user) {
            return res.status(401).json({
                success: false,
                message: 'Invalid email/phone or password'
            });
        }

        if (user.accountStatus === 'inactive') {
            return res.status(403).json({ success: false, message: 'This account is inactive. Please create a new account.' });
        }

        const isMatch = await user.comparePassword(password);
        if (!isMatch) {
            return res.status(401).json({
                success: false,
                message: 'Invalid email/phone or password'
            });
        }

        // Send login notification email (non-blocking)
        sendLoginNotification(user).catch(err =>
            console.error('Login notification email failed:', err.message)
        );

        if (fcmToken && String(fcmToken).length <= 4096) {
            await User.findByIdAndUpdate(user._id, {
                $addToSet: { fcmTokens: String(fcmToken).trim() },
            });
        }

        await sendTokenResponse(user, 200, res);
    } catch (err) {
        next(err);
    }
};

/**
 * @desc    Get current user profile
 * @route   GET /api/auth/me
 */
exports.getMe = async (req, res, next) => {
    try {
        const user = await User.findById(req.user.id);
        res.status(200).json({
            success: true,
            data: {
                user
            }
        });
    } catch (err) {
        next(err);
    }
};

/**
 * @desc    Delete the current account and revoke its Apple authorization
 * @route   DELETE /api/auth/me
 */
exports.deleteMe = async (req, res, next) => {
    try {
        const user = await User.findById(req.user.id).select('+appleId +technicianAppleId');
        if (!user) return res.status(404).json({ success: false, message: 'User not found' });
        const appleRole = user.role === 'technician' ? 'technician' : 'user';
        const appleSubject = appleRole === 'technician' ? user.technicianAppleId : user.appleId;
        const Grant = appleRole === 'technician' ? TechnicianAppleGrant : AppleGrant;
        if (appleSubject) {
            let grant = await Grant.findOne({ subject: appleSubject }).select('+refreshToken');
            if (req.body?.authorizationCode) {
                const claims = await verifyAppleIdentity(req.body.identityToken, req.body.challengeToken, appleRole);
                if (claims.sub !== appleSubject) return res.status(403).json({ success: false, message: 'Authorize the Apple account linked to this account.' });
                const replacement = await exchangeAppleCode(req.body.authorizationCode, claims, req.body.challengeToken, appleRole);
                grant = await Grant.findOneAndUpdate({ subject: claims.sub }, replacement, { upsert: true, returnDocument: 'after' }).select('+refreshToken');
            }
            // Legacy accounts without a token must still be allowed to delete.
            if (grant) await revokeAppleGrant(grant, appleRole);
            res.locals.appleRevocation = grant ? 'revoked' : 'unavailable';
        }
        // Keep the account until cleanup succeeds so failed requests can be retried.
        const tickets = await require('../models/SupportTicket').find({ requester: user._id }).select('_id');
        await require('../models/SupportMessage').deleteMany({ $or: [{ ticket: { $in: tickets.map(t => t._id) } }, { senderId: user._id, senderRole: user.role }] });
        await require('../models/SupportTicket').deleteMany({ requester: user._id });
        await require('../models/ChatMessage').deleteMany({ $or: [{ participantId: user._id }, { technicianId: user._id }, { senderId: user._id }, { receiverId: user._id }] });
        await require('../models/Notification').deleteMany({ recipient: user._id, recipientModel: 'User' });
        const Review = require('../models/Review');
        const services = await Review.distinct('service', { user: user._id });
        await Review.deleteMany({ user: user._id });
        for (const service of services) await Review.calcAverageRatings(service);
        if (user.profileImage?.s3Key) await deleteFile(user.profileImage.s3Key);
        if (appleSubject) await Grant.deleteOne({ subject: appleSubject });
        await User.deleteOne({ _id: user._id });
        for (const [phone, pending] of pendingRegistrations) {
            if (pending.userData.email === user.email || phone === user.phone) pendingRegistrations.delete(phone);
        }
        res.status(200).json({ success: true, message: 'Account deleted successfully.', ...(res.locals.appleRevocation && { appleRevocation: res.locals.appleRevocation }) });
    } catch (err) {
        next(err);
    }
};

/**
 * @desc    Update editable user details; email, password and phone are protected
 * @route   PUT /api/auth/me
 *
 * addresses operations (all optional, applied in order):
 *   addAddress    – { label, addressLine, city, state, zipcode, isDefault? }
 *   updateAddress – { id, label?, addressLine?, city?, state?, zipcode?, isDefault? }
 *   removeAddress – addressId string
 *   setDefaultAddress – addressId string
 */
exports.updateMe = async (req, res, next) => {
    try {
        if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
            return res.status(400).json({
                success: false,
                message: 'Please provide a JSON object with the profile details to update'
            });
        }

        const { dateOfBirth, dob, addAddress, updateAddress, removeAddress, setDefaultAddress } = req.body;

        const user = await User.findById(req.user.id);
        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        if (Object.prototype.hasOwnProperty.call(req.body, 'notificationsEnabled')) {
            if (typeof req.body.notificationsEnabled !== 'boolean') {
                return res.status(400).json({ success: false, message: 'notificationsEnabled must be a boolean' });
            }
            if (user.role !== 'user') {
                return res.status(400).json({ success: false, message: 'Notification preferences are only available for user accounts' });
            }
            user.notificationsEnabled = req.body.notificationsEnabled;
        }

        if (user.role === 'technician') Object.assign(user, parseTechnicianDetails(req.body));

        // Explicit profile fields keep credentials and server-managed state protected.
        const editableFields = [
            'name', 'address', 'addresses', 'gender', 'alternateContact',
            'primaryService', 'serviceArea', 'serviceRadius', 'skills',
            'experienceLevel', 'certifications', 'profileCompleted'
        ];
        for (const field of editableFields) {
            if (Object.prototype.hasOwnProperty.call(req.body, field)) {
                user.set(field, req.body[field]);
            }
        }
        if (dateOfBirth !== undefined || dob !== undefined) {
            user.dateOfBirth = (dateOfBirth ?? dob) || null;
        }

        // Set nested fields individually to preserve omitted values and review state.
        const editableNestedFields = {
            serviceAreaCoordinates: ['lat', 'lng'],
            profileImage: ['url', 's3Key'],
            bankDetails: [
                'accountHolder', 'bankName', 'accountNumber', 'routingNumber',
                'accountType', 'blankCheque'
            ],
            technicianProfile: [
                'skills', 'experienceLevel', 'yearsOfExperience', 'certifications',
                'photoUrl', 'portfolioPhotos', 'previousCompanyName',
                'certificateImages', 'professionalBio', 'residentialProof',
                'cvResume', 'backgroundVerification'
            ],
            'technicianProfile.drivingLicense': ['issuedDate', 'expiryDate', 'front', 'back'],
            'technicianProfile.taxInformation': ['w9Form', 'form1099']
        };
        for (const [path, fields] of Object.entries(editableNestedFields)) {
            const value = path.split('.').reduce((object, key) => object?.[key], req.body);
            if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
            for (const field of fields) {
                if (Object.prototype.hasOwnProperty.call(value, field)) {
                    user.set(`${path}.${field}`, value[field]);
                }
            }
        }

        // --- Address management ---

        // ADD a new address
        if (addAddress) {
            const { label = 'Home', buildingFloor = '', street = '', addressLine, city = '', state = '', zipcode = '', isDefault = false, coordinates } = addAddress;
            if (!addressLine || !addressLine.trim()) {
                return res.status(400).json({ success: false, message: 'addressLine is required when adding an address' });
            }
            if (isDefault) {
                // Clear existing default flag
                user.addresses.forEach(a => { a.isDefault = false; });
            }
            user.addresses.push({
                label, buildingFloor, street, addressLine: addressLine.trim(), city, state, zipcode,
                isDefault: isDefault || user.addresses.length === 0,
                coordinates: coordinates?.lat ? { lat: coordinates.lat, lng: coordinates.lng } : { lat: null, lng: null }
            });
        }

        // UPDATE an existing address by _id
        if (updateAddress) {
            const { id, coordinates, ...fields } = updateAddress;
            const addr = user.addresses.id(id);
            if (!addr) {
                return res.status(404).json({ success: false, message: 'Address not found' });
            }
            if (fields.isDefault) {
                user.addresses.forEach(a => { a.isDefault = false; });
            }
            Object.assign(addr, fields);
            if (coordinates?.lat) {
                addr.coordinates = { lat: coordinates.lat, lng: coordinates.lng };
            }
        }

        // REMOVE an address by _id
        if (removeAddress) {
            const idx = user.addresses.findIndex(a => a._id.toString() === removeAddress);
            if (idx !== -1) {
                const wasDefault = user.addresses[idx].isDefault;
                user.addresses.splice(idx, 1);
                // Promote first remaining address as default if deleted one was default
                if (wasDefault && user.addresses.length > 0) {
                    user.addresses[0].isDefault = true;
                }
            }
        }

        // SET default address by _id
        if (setDefaultAddress) {
            user.addresses.forEach(a => {
                a.isDefault = a._id.toString() === setDefaultAddress;
            });
        }

        await user.save();

        res.status(200).json({
            success: true,
            data: { user }
        });
    } catch (err) {
        next(err);
    }
};

/**
 * @desc    Upload / replace user profile image
 * @route   POST /api/auth/me/avatar
 */
exports.uploadProfileImage = async (req, res, next) => {
    try {
        if (!req.file) {
            return res.status(400).json({ success: false, message: 'Please upload an image file' });
        }

        const user = await User.findById(req.user.id);

        // Delete old image from S3 if one exists
        if (user.profileImage?.s3Key) {
            await deleteFile(user.profileImage.s3Key).catch(err =>
                console.error('Failed to delete old profile image:', err.message)
            );
        }

        const { key } = await uploadFile(req.file, 'profile-images');
        const imageUrl = `https://${process.env.AWS_BUCKET_NAME}.s3.${process.env.AWS_REGION}.amazonaws.com/${key}`;

        user.profileImage = { url: imageUrl, s3Key: key };
        await user.save();

        res.status(200).json({
            success: true,
            data: { user }
        });
    } catch (err) {
        next(err);
    }
};

/**
 * @desc    Forgot password - send OTP to phone or email
 * @route   POST /api/auth/forgot-password
 */
exports.forgotPassword = async (req, res, next) => {
    try {
        const identifier = typeof req.body?.identifier === 'string' ? req.body.identifier.trim() : '';
        if (!identifier) {
            return res.status(400).json({ success: false, message: 'Please provide email or phone number' });
        }

        const user = await User.findOne({
            $or: identifier.includes('@')
                ? [{ email: identifier.toLowerCase() }]
                : [phoneQuery(normalizePhone(identifier))],
            accountStatus: { $ne: 'inactive' }
        });

        if (!user) {
            return res.status(404).json({ success: false, message: 'No account found with this email or phone' });
        }

        const useEmail = identifier.includes('@');
        const destination = useEmail ? user.email : user.phone;
        if (useEmail) await otpService.sendEmailOTP(destination, 'password-reset');
        else await otpService.sendOTP(destination);
        const devOtp = useEmail
            ? otpService.getLastEmailOTP(destination, 'password-reset')
            : otpService.getLastOTP(destination);

        res.status(200).json({
            success: true,
            message: `OTP sent to your registered ${useEmail ? 'email' : 'phone'}.`,
            identifier: destination,
            channel: useEmail ? 'email' : 'phone',
            ...(useEmail ? { email: destination } : { phone: destination }),
            expiresIn: 300,
            resendAfter: 60,
            ...(otpService.simulationEnabled() && devOtp && { devOtp }),
        });
    } catch (err) {
        next(err);
    }
};

// Resending uses the same delivery, account validation and 60-second cooldown.
exports.resendOTP = exports.forgotPassword;

/**
 * @desc    Verify forgot-password OTP without resetting the password
 * @route   POST /api/auth/verify-password-otp
 */
exports.verifyPasswordOTP = async (req, res, next) => {
    try {
        const identifier = typeof req.body?.identifier === 'string'
            ? req.body.identifier.trim()
            : (typeof req.body?.phone === 'string' ? req.body.phone.trim() : '');
        const otp = req.body?.otp || req.body?.code;

        if (!identifier || !otp) {
            return res.status(400).json({ success: false, message: 'Please provide email or phone and otp' });
        }

        const useEmail = identifier.includes('@');
        const isValid = useEmail
            ? otpService.verifyEmailOTPWithoutConsume(identifier, otp, 'password-reset')
            : otpService.verifyOTPWithoutConsume(identifier, otp);

        if (!isValid) {
            return res.status(400).json({ success: false, message: 'Invalid or expired OTP' });
        }

        res.status(200).json({
            success: true,
            message: 'OTP verified successfully',
            identifier,
            verified: true
        });
    } catch (err) {
        next(err);
    }
};

/**
 * @desc    Reset password - verify OTP and set new password
 * @route   POST /api/auth/reset-password
 */
exports.resetPassword = async (req, res, next) => {
    try {
        const { phone, otp, newPassword } = req.body;
        const identifier = typeof req.body.identifier === 'string' ? req.body.identifier.trim() : phone;
        const useEmail = typeof identifier === 'string' && identifier.includes('@');

        if (!identifier || !otp || typeof newPassword !== 'string' || !newPassword) {
            return res.status(400).json({ success: false, message: 'Please provide email or phone, otp and newPassword' });
        }

        if (newPassword.length < 6) {
            return res.status(400).json({ success: false, message: 'Password must be at least 6 characters' });
        }

        const isValid = useEmail
            ? otpService.consumeVerifiedEmailOTP(identifier, otp, 'password-reset')
            : otpService.consumeVerifiedOTP(identifier, otp);
        if (!isValid) {
            return res.status(400).json({ success: false, message: 'Please verify the OTP before resetting the password' });
        }

        const user = await User.findOne(useEmail ? { email: identifier.toLowerCase() } : phoneQuery(normalizePhone(identifier)));
        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        if (user.accountStatus === 'inactive') {
            return res.status(403).json({ success: false, message: 'This account is inactive. Please create a new account.' });
        }

        user.password = newPassword;
        await user.save();

        // Send password reset success email (non-blocking)
        sendPasswordResetSuccess(user).catch(err =>
            console.error('Password reset success email failed:', err.message)
        );

        res.status(200).json({ success: true, message: 'Password reset successfully' });
    } catch (err) {
        next(err);
    }
};

/**
 * @desc    Change password for the authenticated account
 * @route   PUT /api/auth/change-password
 */
exports.changePassword = async (req, res, next) => {
    try {
        const { oldPassword, newPassword } = req.body;
        if (typeof oldPassword !== 'string' || !oldPassword || typeof newPassword !== 'string' || !newPassword) {
            return res.status(400).json({ success: false, message: 'Please provide your old and new passwords.' });
        }
        if (newPassword.length < 6) {
            return res.status(400).json({ success: false, message: 'Password must be at least 6 characters.' });
        }
        if (oldPassword === newPassword) {
            return res.status(400).json({ success: false, message: 'New password must be different from your old password.' });
        }

        const account = await req.user.constructor.findById(req.user._id).select('+password');
        if (!account) {
            return res.status(404).json({ success: false, message: 'Account not found.' });
        }
        if (!await account.comparePassword(oldPassword)) {
            return res.status(400).json({ success: false, message: 'Current password is incorrect.' });
        }

        account.password = newPassword;
        await account.save();
        res.json({ success: true, message: 'Password changed successfully.' });
    } catch (error) {
        next(error);
    }
};

/**
 * @desc    Google OAuth login — finds existing account by email
 * @route   POST /api/auth/google
 */
exports.googleLogin = async (req, res, next) => {
    try {
        const { accessToken, fcmToken } = req.body;

        if (!accessToken) {
            return res.status(400).json({ success: false, message: 'Access token is required' });
        }

        // Verify the token with Google and get user info
        const googleRes = await fetch(`https://www.googleapis.com/oauth2/v3/userinfo`, {
            headers: { Authorization: `Bearer ${accessToken}` },
        });

        if (!googleRes.ok) {
            return res.status(401).json({ success: false, message: 'Invalid Google access token' });
        }

        const googleData = await googleRes.json();
        const { email, name } = googleData;

        if (!email) {
            return res.status(400).json({ success: false, message: 'Could not retrieve email from Google' });
        }

        // Find existing user by email
        const user = await User.findOne({ email: email.toLowerCase() });

        if (!user) {
            return res.status(404).json({
                success: false,
                message: 'No account found with this Google email. Please sign up first.',
            });
        }

        if (user.accountStatus === 'inactive') {
            return res.status(403).json({ success: false, message: 'This account is inactive. Please create a new account.' });
        }

        if (fcmToken && String(fcmToken).length <= 4096) {
            await User.findByIdAndUpdate(user._id, { $addToSet: { fcmTokens: String(fcmToken).trim() } });
        }

        await sendTokenResponse(user, 200, res);
    } catch (err) {
        next(err);
    }
};

/**
 * @desc    Validate Google details for a new user registration
 * @route   POST /api/auth/google-signup
 */
exports.googleSignup = async (req, res, next) => {
    try {
        const { accessToken } = req.body;

        if (!accessToken) {
            return res.status(400).json({ success: false, message: 'Access token is required' });
        }

        const googleRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
            headers: { Authorization: `Bearer ${accessToken}` },
        });

        if (!googleRes.ok) {
            return res.status(401).json({ success: false, message: 'Invalid Google access token' });
        }

        const googleData = await googleRes.json();
        const email = googleData.email?.toLowerCase();

        if (!email) {
            return res.status(400).json({ success: false, message: 'Could not retrieve email from Google' });
        }

        const existingUser = await User.findOne({ email, accountStatus: { $ne: 'inactive' } });
        if (existingUser) {
            return res.status(409).json({ success: false, message: 'Email is already registered' });
        }

        return res.status(200).json({
            success: true,
            data: {
                name: googleData.name || '',
                email,
            },
        });
    } catch (err) {
        next(err);
    }
};

/**
 * @desc    Request phone verification OTP
 * @route   POST /api/auth/send-otp
 */
exports.sendVerificationOTP = async (req, res, next) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) {
            return res.status(404).json({
                success: false,
                message: 'User not found'
            });
        }

        if (user.isPhoneVerified) {
            return res.status(400).json({
                success: false,
                message: 'Phone number is already verified'
            });
        }

        await otpService.sendOTP(user.phone);

        res.status(200).json({
            success: true,
            message: `OTP sent to ${user.phone}`
        });
    } catch (err) {
        next(err);
    }
};

/**
 * @desc    Verify phone number using OTP code
 * @route   POST /api/auth/verify-otp
 */
exports.verifyVerificationOTP = async (req, res, next) => {
    try {
        const { code } = req.body;
        if (!code) {
            return res.status(400).json({
                success: false,
                message: 'Please provide the OTP code'
            });
        }

        const user = await User.findById(req.user.id);
        const isValid = otpService.verifyOTP(user.phone, code);

        if (!isValid) {
            return res.status(400).json({
                success: false,
                message: 'Invalid or expired OTP code'
            });
        }

        user.isPhoneVerified = true;
        await user.save();

        res.status(200).json({
            success: true,
            message: 'Phone number verified successfully',
            data: { user }
        });
    } catch (err) {
        next(err);
    }
};

/**
 * @desc    Generate new access token using refresh token
 * @route   POST /api/auth/refresh-token
 */
exports.refreshToken = async (req, res, next) => {
    try {
        const { refreshToken } = req.body;

        if (!refreshToken) {
            return res.status(401).json({
                success: false,
                message: 'Refresh token is required'
            });
        }

        let decoded;

        try {
            decoded = jwt.verify(
                refreshToken,
                process.env.REFRESH_TOKEN_SECRET || 'your_super_secret_refresh_key'
            );
        } catch (error) {
            if (error.name === 'TokenExpiredError') {
                return res.status(401).json({
                    success: false,
                    message: 'Refresh token expired. Please login again.'
                });
            }

            return res.status(401).json({
                success: false,
                message: 'Invalid refresh token'
            });
        }

        // Make sure this is actually a refresh token
        if (decoded.type !== 'refresh') {
            return res.status(401).json({
                success: false,
                message: 'Invalid token type'
            });
        }

        // Check that user still exists
        const user = await User.findById(decoded.id);

        if (!user) {
            return res.status(401).json({
                success: false,
                message: 'User no longer exists'
            });
        }

        if (user.accountStatus === 'inactive') return res.status(403).json({ success: false, message: 'This account is inactive. Please create a new account.' });
        if (user.role === 'technician' && ['invited', 'suspended', 'blocked'].includes(user.accountStatus)) return res.status(403).json({ success: false, message: 'Account is pending activation or suspended.' });
        if ((user.tokenVersion || 0) > 0 && decoded.tokenVersion !== user.tokenVersion) return res.status(401).json({ success: false, message: 'Refresh token has been revoked.' });

        // Generate new access token
        const accessToken = signAccessToken(user._id, user.role, user.tokenVersion);

        res.status(200).json({
            success: true,
            accessToken,
            expiresIn: process.env.JWT_EXPIRE || '15m'
        });

    } catch (err) {
        next(err);
    }
};


exports.appleChallenge = (req, res) => {
    const challenge = createAppleChallenge();
    res.json({ success: true, ...challenge });
};

exports.appleLogin = async (req, res, next) => {
    try {
        const claims = await verifyAppleIdentity(req.body?.identityToken, req.body?.challengeToken);
        const grant = await exchangeAppleCode(req.body?.authorizationCode, claims, req.body?.challengeToken);
        await AppleGrant.findOneAndUpdate({ subject: claims.sub }, grant, { upsert: true });
        const user = await User.findOne({ appleId: claims.sub });
        if (user) {
            if (user.role !== 'user') return res.status(403).json({ success: false, message: 'Apple sign-in is available for customer accounts.' });
            const fcmToken = req.body.fcmToken;
            if (typeof fcmToken === 'string' && fcmToken.trim() && fcmToken.length <= 4096) {
                await User.findByIdAndUpdate(user._id, { $addToSet: { fcmTokens: fcmToken.trim() } });
            }
            return await sendTokenResponse(user, 200, res);
        }
        if (!claims.email || ![true, 'true'].includes(claims.email_verified)) {
            return res.status(400).json({ success: false, message: 'Apple did not provide a verified email. Please authorize email access.' });
        }
        const email = claims.email.toLowerCase();
        if (await User.exists({ email, accountStatus: { $ne: 'inactive' } })) {
            return res.status(409).json({ success: false, message: 'This email already has an account. Sign in using your existing method.' });
        }
        const appleRegistrationToken = jwt.sign({ type: 'apple-registration', email }, process.env.JWT_SECRET, {
            subject: claims.sub, issuer: '1App', audience: 'apple-registration', expiresIn: '10m'
        });
        return res.json({ success: true, requiresRegistration: true, appleRegistrationToken, data: { email } });
    } catch (err) {
        if (err.statusCode) return res.status(err.statusCode).json({ success: false, message: err.message });
        next(err);
    }
};
