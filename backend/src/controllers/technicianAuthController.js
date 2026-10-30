const { parseTechnicianDetails } = require('../utils/technicianDetails');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const otpService = require('../utils/otpService');
const { normalizePhone, phoneQuery } = require('../utils/phone');
const { uploadFile, deleteFile } = require('../utils/s3Upload');

const { createAppleChallenge, verifyAppleIdentity, exchangeAppleCode } = require('../utils/appleAuth');
const TechnicianAppleGrant = require('../models/TechnicianAppleGrant');

const appleRegistration = token => {
  let claims;
  try {
    claims = jwt.verify(token, process.env.JWT_SECRET, {
      algorithms: ['HS256'], issuer: '1App', audience: 'technician-apple-registration'
    });
  } catch (_) {
    throw Object.assign(new Error('Apple signup expired. Continue with Apple again.'), { statusCode: 401 });
  }
  if (claims.type !== 'technician-apple-registration' || !claims.sub || !claims.email) {
    throw Object.assign(new Error('Invalid Apple signup ticket.'), { statusCode: 401 });
  }
  return claims;
};

exports.appleChallenge = (req, res) => res.json({ success: true, ...createAppleChallenge('technician') });
exports.appleLogin = async (req, res, next) => {
  try {
    const claims = await verifyAppleIdentity(req.body.identityToken, req.body.challengeToken, 'technician');
    const technician = await User.findOne({ technicianAppleId: claims.sub, role: 'technician' });
    if (technician && ['inactive', 'invited', 'suspended', 'blocked'].includes(technician.accountStatus)) {
      return res.status(403).json({ success: false, message: 'This technician account cannot sign in. Please contact support.' });
    }
    if (!technician && (!claims.email || ![true, 'true'].includes(claims.email_verified))) {
      return res.status(400).json({ success: false, message: 'Apple did not provide a verified email. Please authorize email access.' });
    }
    const email = claims.email?.toLowerCase();
    if (!technician && await User.exists({ email, accountStatus: { $ne: 'inactive' } })) {
      return res.status(409).json({ success: false, message: 'This email already has an account. Use your existing login method or contact support.' });
    }
    const grant = await exchangeAppleCode(req.body.authorizationCode, claims, req.body.challengeToken, 'technician');
    await TechnicianAppleGrant.findOneAndUpdate({ subject: claims.sub }, grant, { upsert: true });
    if (technician) {
      await saveFcmToken(technician, req.body.fcmToken);
      return await sendTokenResponse(technician, 200, res);
    }
    const appleRegistrationToken = jwt.sign({ type: 'technician-apple-registration', email }, process.env.JWT_SECRET, {
      subject: claims.sub, issuer: '1App', audience: 'technician-apple-registration', expiresIn: '10m'
    });
    return res.json({ success: true, requiresRegistration: true, appleRegistrationToken, data: { email } });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ success: false, message: error.message });
    next(error);
  }
};

const pendingRegistrations = new Map();
const TTL = 10 * 60 * 1000;

const saveFcmToken = async (user, token) => {
  const fcmToken = String(token || '').trim();
  if (!fcmToken || fcmToken.length > 4096) return;
  user.fcmTokens = [...new Set([...(user.fcmTokens || []), fcmToken])];
  await user.save();
};

const signAccessToken = (id, role, tokenVersion = 0) => {
    return jwt.sign(
        {
            id,
            role,
            type: 'access',
            tokenVersion
        },
        process.env.JWT_SECRET,
        {
            expiresIn: process.env.JWT_EXPIRE || '7d'
        }
    );
};

const signRefreshToken = (id, role, tokenVersion = 0) => {
    return jwt.sign(
        {
            id,
            role,
            type: 'refresh',
            tokenVersion
        },
        process.env.REFRESH_TOKEN_SECRET,
        {
            expiresIn: process.env.REFRESH_TOKEN_EXPIRE || '30d'
        }
    );
};

const sendTokenResponse = async (user, statusCode, res) => {
  if (user.accountStatus === 'inactive') return res.status(403).json({ success: false, message: 'This account is inactive. Please create a new account.' });
    if (['invited', 'suspended', 'blocked'].includes(user.accountStatus)) return res.status(403).json({ success: false, message: 'Account is pending activation or suspended. Please contact support.' });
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
    user.technicianAppleId = undefined;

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

const getOtpType = (body) => {
  const requestedType = body.type || body.channel;
  if (requestedType) return requestedType;
  return body.email && !body.phone ? 'email' : 'phone';
};

// Public registration verifies either the mobile number or the email address.
exports.sendOTP = async (req, res, next) => {
  try {
    const type = getOtpType(req.body);
    if (!['phone', 'email'].includes(type)) {
      return res.status(400).json({ success: false, message: 'Choose phone or email verification.' });
    }

    if (type === 'email') {
      const email = String(req.body.email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ success: false, message: 'Enter a valid email address.' });
      }
      if (await User.findOne({ email, accountStatus: { $ne: 'inactive' } })) {
        return res.status(409).json({ success: false, message: 'This email is already registered.' });
      }

      pendingRegistrations.delete(`email:${email}`);
      await otpService.sendEmailOTP(email, 'technician-signup');
      return res.json({
        success: true,
        message: 'OTP sent to your email address.',
        type: 'email',
        ...(otpService.simulationEnabled() &&
          otpService.getLastEmailOTP(email, 'technician-signup') && {
            devOtp: otpService.getLastEmailOTP(email, 'technician-signup'),
          }),
      });
    }

    const phone = normalizePhone(req.body.phone);
    if (await User.findOne({ ...phoneQuery(phone), accountStatus: { $ne: 'inactive' } })) return res.status(409).json({ success: false, message: 'This number is already registered. Use account activation if an admin added you.' });
    pendingRegistrations.delete(`phone:${phone}`);
    await otpService.sendOTP(phone, 'technician-signup');
    res.json({
      success: true,
      message: 'OTP sent to your mobile number.',
      type: 'phone',
      ...(otpService.simulationEnabled() &&
        otpService.getLastOTP(phone, 'technician-signup') && {
          devOtp: otpService.getLastOTP(phone, 'technician-signup'),
        }),
    });
  } catch (error) { next(error); }
};

exports.verifyOTP = async (req, res, next) => {
  try {
    const apple = req.body.appleRegistrationToken ? appleRegistration(req.body.appleRegistrationToken) : null;
    if (apple && getOtpType(req.body) !== 'phone') return res.status(400).json({ success: false, message: 'Apple signup requires phone verification.' });
    const type = getOtpType(req.body);
    if (!['phone', 'email'].includes(type)) {
      return res.status(400).json({ success: false, message: 'Choose phone or email verification.' });
    }

    if (type === 'email') {
      const email = String(req.body.email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ success: false, message: 'Enter a valid email address.' });
      }
      if (!otpService.verifyEmailOTP(email, req.body.otp, 'technician-signup')) {
        return res.status(400).json({ success: false, message: 'Invalid or expired OTP.' });
      }

      for (const [key, value] of pendingRegistrations) {
        if (value.expires < Date.now()) pendingRegistrations.delete(key);
      }
      pendingRegistrations.set(`email:${email}`, {
        verified: true,
        type: 'email',
        expires: Date.now() + TTL,
      });
      return res.json({ success: true, message: 'Email address verified.', type: 'email' });
    }

    const phone = normalizePhone(req.body.phone);
    if (!otpService.verifyOTP(phone, req.body.otp, 'technician-signup')) return res.status(400).json({ success: false, message: 'Invalid or expired OTP.' });
    for (const [key, value] of pendingRegistrations) if (value.expires < Date.now()) pendingRegistrations.delete(key);
    pendingRegistrations.set(`phone:${phone}`, { verified: true, type: 'phone', expires: Date.now() + TTL });
    res.json({ success: true, message: 'Mobile number verified.', type: 'phone',
      ...(apple && { verificationToken: jwt.sign({ type: 'technician-apple-phone', phone }, process.env.JWT_SECRET, {
        subject: apple.sub, issuer: '1App', audience: 'technician-apple-phone', expiresIn: '10m'
      }) })
    });
  } catch (error) { next(error); }
};

exports.completeSignup = async (req, res, next) => {
  try {
    const apple = req.body.appleRegistrationToken ? appleRegistration(req.body.appleRegistrationToken) : null;
    const phone = normalizePhone(req.body.phone);
    const { password, confirmPassword } = req.body;
    const name = String(req.body.name || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!name || typeof password !== 'string' || password.length < 8 || password !== confirmPassword) return res.status(400).json({ success: false, message: 'Name and matching passwords of at least 8 characters are required.' });
    if (apple) {
      if (email !== apple.email) return res.status(400).json({ success: false, message: 'Use the email verified by Apple.' });
      let proof;
      try {
        proof = jwt.verify(req.body.verificationToken, process.env.JWT_SECRET, {
          algorithms: ['HS256'], issuer: '1App', audience: 'technician-apple-phone'
        });
      } catch (_) { return res.status(401).json({ success: false, message: 'Verify your phone for Apple signup again.' }); }
      if (proof.type !== 'technician-apple-phone' || proof.sub !== apple.sub || proof.phone !== phone) {
        return res.status(401).json({ success: false, message: 'Phone verification does not match this Apple signup.' });
      }
      if (await User.exists({ technicianAppleId: apple.sub })) return res.status(409).json({ success: false, message: 'Apple account is already registered. Sign in again.' });
    }
    const requestedType = apple ? 'phone' : req.body.type || req.body.channel;
    if (requestedType && !['phone', 'email'].includes(requestedType)) {
      return res.status(400).json({ success: false, message: 'Choose phone or email verification.' });
    }
    const phoneKey = `phone:${phone}`;
    const emailKey = `email:${email}`;
    const phonePending = pendingRegistrations.get(phoneKey);
    const pendingKey = requestedType === 'email'
      ? emailKey
      : requestedType === 'phone'
        ? phoneKey
        : phonePending?.verified && phonePending.expires >= Date.now()
          ? phoneKey
          : emailKey;
    const pending = pendingRegistrations.get(pendingKey);
    if (!pending?.verified || pending.expires < Date.now()) return res.status(400).json({ success: false, message: 'Verify your phone number or email address before creating your account.' });
    if (pending.type === 'email' && !email) return res.status(400).json({ success: false, message: 'Provide the verified email address to create your account.' });
    const alternatives = [phoneQuery(phone), ...(email ? [{ email }] : [])];
    if (await User.findOne({ $or: alternatives, accountStatus: { $ne: 'inactive' } })) return res.status(409).json({ success: false, message: 'Mobile number or email already registered.' });
    const technician = new User({
      name,
      phone,
      ...(email && { email }),
      password,
      role: 'technician',
      isPhoneVerified: pending.type === 'phone',
      isEmailVerified: !!apple || pending.type === 'email',
      ...(apple && { technicianAppleId: apple.sub }),
      profileCompleted: false,
    });
    await technician.validate();
    pendingRegistrations.delete(pendingKey);
    await technician.save();
    await require('../services/adminAlerts').alert({ key: `technician_registered:${technician._id}`, type: 'technician_registered', title: 'New technician registration', message: 'A new technician has registered.', resource: 'technician_verification', priority: 'medium', data: { technicianId: String(technician._id) } });
    await saveFcmToken(technician, req.body.fcmToken);
    await sendTokenResponse(technician, 201, res);
  } catch (error) { next(error); }
};

// Invitations lead here. Existing admin-created accounts retain their saved mobile number.
exports.sendActivationOTP = async (req, res, next) => {
  try {
    const phone = normalizePhone(req.body.phone);
    const user = await User.findOne(phoneQuery(phone));
    if (user && (user.role !== 'technician' || user.accountStatus !== 'invited')) return res.status(409).json({ success: false, message: 'This account cannot be activated. Please sign in or contact support.' });
    await otpService.sendOTP(user?.phone || phone, 'technician-activation');
    res.json({ success: true, message: 'OTP sent to your mobile number.' });
  } catch (error) { next(error); }
};

exports.activateTechnician = async (req, res, next) => {
  try {
    const phone = normalizePhone(req.body.phone);
    const { password, confirmPassword } = req.body;
    if (typeof password !== 'string' || password.length < 8 || password !== confirmPassword) return res.status(400).json({ success: false, message: 'Matching passwords of at least 8 characters are required.' });
    let user = await User.findOne(phoneQuery(phone));
    if (user && (user.role !== 'technician' || user.accountStatus !== 'invited')) return res.status(409).json({ success: false, message: 'This account cannot be activated.' });
    if (!user) {
      const name = String(req.body.name || '').trim();
      const email = String(req.body.email || '').trim().toLowerCase();
      if (!name) return res.status(400).json({ success: false, message: 'Full name is required.' });
      if (email && await User.findOne({ email, accountStatus: { $ne: 'inactive' } })) return res.status(409).json({ success: false, message: 'Email is already registered.' });
      user = new User({ name, phone, ...(email && { email }), role: 'technician', password });
    }
    user.password = password;
    await user.validate();
    if (!otpService.verifyOTP(user.phone, req.body.otp, 'technician-activation')) return res.status(400).json({ success: false, message: 'Invalid or expired OTP.' });
    user.accountStatus = 'active';
    user.isPhoneVerified = true;
    await user.save();
    await saveFcmToken(user, req.body.fcmToken);
    res.json({ success: true, message: 'Your technician account is activated. You can now sign in.' });
  } catch (error) { next(error); }
};

// ── Login ─────────────────────────────────────────────────────────────────────
// POST /api/technician-auth/login
// Body: { "email": "test@test.com", "password": "..." }
//    or { "phone": "+91...", "password": "..." }
exports.login = async (req, res, next) => {
  try {
    const { email, phone, password, fcmToken } = req.body;

    if ((!email && !phone) || !password) {
      return res.status(400).json({ success: false, message: 'Please provide email or phone, and password' });
    }

    const query = email ? { email: String(email).trim().toLowerCase() } : phoneQuery(normalizePhone(phone));
    const technician = await User.findOne({ ...query, role: 'technician' }).select('+password');

    if (!technician) {
      return res.status(401).json({ success: false, message: 'Invalid credentials' });
    }

    const isMatch = await technician.comparePassword(password);
    if (!isMatch) {
      return res.status(401).json({ success: false, message: 'Invalid credentials' });
    }

    await saveFcmToken(technician, fcmToken);
    await sendTokenResponse(technician, 200, res);
  } catch (error) {
    next(error);
  }
};

// ── Profile & document handlers ───────────────────────────────────────────────
exports.completeTechnicianProfile = async (req, res, next) => {
  try {
    const {
      skills,
      experienceLevel,
      yearsOfExperience,
      previousCompanyName,
      professionalBio,
      serviceRadius,
      serviceArea,
      coordinates,
      serviceAddress,
      address,
    } = req.body;
    const technician = await User.findById(req.user._id);
    if (!technician || technician.role !== 'technician') {
      return res.status(403).json({ success: false, message: 'Only technician accounts can complete this profile' });
    }
    Object.assign(technician, parseTechnicianDetails(req.body));
    const prev = technician.technicianProfile || {};

    // Upload new certificate images to S3 and merge with existing
    let certificateImages = prev.certificateImages || [];
    if (req.files?.certificateImages?.length) {
      const uploaded = await Promise.all(
        req.files.certificateImages.map(f => uploadFile(f, 'technician-docs/certificates').then(r => r.key))
      );
      certificateImages = [...certificateImages, ...uploaded];
    }

    // Upload new portfolio photos to S3 and merge with existing
    let portfolioPhotos = prev.portfolioPhotos || [];
    if (req.files?.portfolioPhotos?.length) {
      const uploaded = await Promise.all(
        req.files.portfolioPhotos.map(f => uploadFile(f, 'technician-docs/portfolio').then(r => r.key))
      );
      portfolioPhotos = [...portfolioPhotos, ...uploaded];
    }

    technician.skills = Array.isArray(skills) ? skills : [];
    technician.experienceLevel = experienceLevel || 'Beginner';
    technician.technicianProfile = {
      ...prev,
      skills: Array.isArray(skills) ? skills : [],
      experienceLevel: experienceLevel || 'Beginner',
      yearsOfExperience: Number(yearsOfExperience || 0),
      certifications: prev.certifications || [],
      previousCompanyName: previousCompanyName || prev.previousCompanyName || '',
      professionalBio: professionalBio || prev.professionalBio || '',
      certificateImages,
      portfolioPhotos,
      drivingLicense: { ...prev.drivingLicense, front: prev.drivingLicense?.front || '', back: prev.drivingLicense?.back || '' },
      taxInformation: { w9Form: prev.taxInformation?.w9Form || '', form1099: prev.taxInformation?.form1099 || '' },
    };
    if (serviceRadius !== undefined && serviceRadius !== '') {
      technician.serviceRadius = Number(serviceRadius);
    }
    if (serviceArea !== undefined) {
      technician.serviceArea = serviceArea;
    }
    if (coordinates !== undefined) {
      let parsedCoordinates = coordinates;
      if (typeof parsedCoordinates === 'string') {
        try {
          parsedCoordinates = JSON.parse(parsedCoordinates);
        } catch {
          return res.status(400).json({
            success: false,
            message: 'Coordinates must be a valid object with lat and lng values',
          });
        }
      }

      const latitude = parsedCoordinates?.lat;
      const longitude = parsedCoordinates?.lng;
      const lat = Number(latitude);
      const lng = Number(longitude);
      if (
        latitude === undefined ||
        latitude === null ||
        latitude === '' ||
        longitude === undefined ||
        longitude === null ||
        longitude === '' ||
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        lat < -90 ||
        lat > 90 ||
        lng < -180 ||
        lng > 180
      ) {
        return res.status(400).json({
          success: false,
          message: 'Coordinates must include valid latitude and longitude values',
        });
      }

      technician.serviceAreaCoordinates = { lat, lng };
    }
    if (serviceAddress !== undefined || address !== undefined) {
      technician.address = serviceAddress ?? address;
    }
    technician.profileCompleted = true;
    await technician.save();
    res.status(200).json({ success: true, message: 'Technician profile details saved', data: { user: technician } });
  } catch (error) {
    next(error);
  }
};

// Map of field name → { folder, label }
const DOC_FIELDS = {
  drivingLicenseFront:    { folder: 'technician-docs/driving-license', label: 'Driving License (Front)' },
  drivingLicenseBack:     { folder: 'technician-docs/driving-license', label: 'Driving License (Back)' },
  residentialProof:       { folder: 'technician-docs/residential-proof', label: 'Residential Proof' },
  taxInformationW9:       { folder: 'technician-docs/tax', label: 'Tax W9' },
  taxInformation1099:     { folder: 'technician-docs/tax', label: 'Tax 1099' },
  cvResume:               { folder: 'technician-docs/cv', label: 'CV / Resume' },
  backgroundVerification: { folder: 'technician-docs/background', label: 'Background Verification' },
  profilePhoto:           { folder: 'technician-docs/profile-photo', label: 'Profile Photo' },
};

const getDrivingLicenseDates = (body, previous, required) => {
  const dates = {};
  for (const [field, input] of Object.entries({ issuedDate: 'drivingLicenseIssuedDate', expiryDate: 'drivingLicenseExpiryDate' })) {
    const value = body[input];
    if (value !== undefined) {
      const parsed = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
        ? new Date(`${value}T00:00:00.000Z`) : null;
      if (!parsed || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
        return { error: `${input} must be a valid date in YYYY-MM-DD format.` };
      }
      dates[field] = parsed;
    } else {
      dates[field] = previous?.[field] || null;
    }
  }
  if (required && (!dates.issuedDate || !dates.expiryDate)) {
    return { error: 'Driving license issued date and expiry date are required.' };
  }
  if (dates.issuedDate && dates.expiryDate && new Date(dates.expiryDate) <= new Date(dates.issuedDate)) {
    return { error: 'Driving license expiry date must be after the issued date.' };
  }
  return { dates };
};

exports.uploadTechnicianDocuments = async (req, res, next) => {
  try {
    const technician = await User.findById(req.user._id);

    if (!technician || technician.role !== 'technician') {
      return res.status(403).json({ success: false, message: 'Only technician accounts can upload documents' });
    }

    if (!req.files || Object.keys(req.files).length === 0) {
      return res.status(400).json({ success: false, message: 'No files uploaded' });
    }

    const prev = technician.technicianProfile || {};

    const licenseDates = getDrivingLicenseDates(req.body, prev.drivingLicense,
      Boolean(req.files.drivingLicenseFront?.[0] || req.files.drivingLicenseBack?.[0]));
    if (licenseDates.error) return res.status(400).json({ success: false, message: licenseDates.error });

    const replaceKey = async (newFile, oldKey, folder) => {
      if (!newFile?.[0]) return oldKey || '';
      if (oldKey) await deleteFile(oldKey).catch(() => {});
      const { key } = await uploadFile(newFile[0], folder);
      return key;
    };

    technician.technicianProfile = {
      ...prev,
      drivingLicense: {
        ...licenseDates.dates,
        front: await replaceKey(req.files.drivingLicenseFront, prev.drivingLicense?.front, 'technician-docs/driving-license'),
        back:  await replaceKey(req.files.drivingLicenseBack,  prev.drivingLicense?.back,  'technician-docs/driving-license'),
      },
      residentialProof:       await replaceKey(req.files.residentialProof,       prev.residentialProof,               'technician-docs/residential-proof'),
      taxInformation: {
        w9Form:   await replaceKey(req.files.taxInformationW9,   prev.taxInformation?.w9Form,   'technician-docs/tax'),
        form1099: await replaceKey(req.files.taxInformation1099, prev.taxInformation?.form1099, 'technician-docs/tax'),
      },
      cvResume:               await replaceKey(req.files.cvResume,               prev.cvResume,               'technician-docs/cv'),
      backgroundVerification: await replaceKey(req.files.backgroundVerification, prev.backgroundVerification, 'technician-docs/background'),
      photoUrl:               await replaceKey(req.files.profilePhoto,           prev.photoUrl,               'technician-docs/profile-photo'),
      verificationStatus: 'pending',
    };

    // Seed / update the documents array for each uploaded field
    const existingDocs = prev.documents || [];
    for (const [fieldName, meta] of Object.entries(DOC_FIELDS)) {
      if (!req.files[fieldName]?.[0]) continue;
      const s3Key = (() => {
        switch (fieldName) {
          case 'drivingLicenseFront':    return technician.technicianProfile.drivingLicense.front;
          case 'drivingLicenseBack':     return technician.technicianProfile.drivingLicense.back;
          case 'residentialProof':       return technician.technicianProfile.residentialProof;
          case 'taxInformationW9':       return technician.technicianProfile.taxInformation.w9Form;
          case 'taxInformation1099':     return technician.technicianProfile.taxInformation.form1099;
          case 'cvResume':               return technician.technicianProfile.cvResume;
          case 'backgroundVerification': return technician.technicianProfile.backgroundVerification;
          case 'profilePhoto':           return technician.technicianProfile.photoUrl;
          default: return '';
        }
      })();
      const idx = existingDocs.findIndex(d => d.documentId === fieldName);
      if (idx >= 0) {
        existingDocs[idx] = { documentId: fieldName, label: meta.label, s3Key, status: 'pending', rejectionReason: null };
      } else {
        existingDocs.push({ documentId: fieldName, label: meta.label, s3Key, status: 'pending', rejectionReason: null });
      }
    }
    technician.technicianProfile.documents = existingDocs;

    await technician.save();

    await require('../services/adminAlerts').alert({ key: `documents_uploaded:${technician._id}:${technician.updatedAt.toISOString()}`, type: 'documents_submitted', title: 'Documents awaiting verification', message: 'A technician uploaded documents for review.', resource: 'technician_verification', priority: 'medium', data: { technicianId: String(technician._id) } });
    res.status(200).json({ success: true, message: 'Documents uploaded successfully', data: { user: technician } });
  } catch (error) {
    next(error);
  }
};

// PUT /api/technician-auth/documents/:documentId  — re-upload a single rejected document
exports.reuploadDocument = async (req, res, next) => {
  try {
    const { documentId } = req.params;
    const technician = await User.findById(req.user._id);

    if (!technician || technician.role !== 'technician') {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }

    const meta = DOC_FIELDS[documentId];
    if (!meta) return res.status(400).json({ success: false, message: 'Unknown document type' });

    if (!req.file) return res.status(400).json({ success: false, message: 'No file uploaded' });

    const prev = technician.technicianProfile || {};
    const docs  = prev.documents || [];
    const docEntry = docs.find(d => d.documentId === documentId);

    if (documentId === 'drivingLicenseFront' || documentId === 'drivingLicenseBack') {
      const licenseDates = getDrivingLicenseDates(req.body, prev.drivingLicense, true);
      if (licenseDates.error) return res.status(400).json({ success: false, message: licenseDates.error });
      prev.drivingLicense = { ...prev.drivingLicense, ...licenseDates.dates };
    }

    // Delete old S3 file
    if (docEntry?.s3Key) await deleteFile(docEntry.s3Key).catch(() => {});

    const { key } = await uploadFile(req.file, meta.folder);

    // Update the flat field on technicianProfile
    switch (documentId) {
      case 'drivingLicenseFront':    prev.drivingLicense = { ...prev.drivingLicense, front: key }; break;
      case 'drivingLicenseBack':     prev.drivingLicense = { ...prev.drivingLicense, back: key };  break;
      case 'residentialProof':       prev.residentialProof = key; break;
      case 'taxInformationW9':       prev.taxInformation = { ...prev.taxInformation, w9Form: key }; break;
      case 'taxInformation1099':     prev.taxInformation = { ...prev.taxInformation, form1099: key }; break;
      case 'cvResume':               prev.cvResume = key; break;
      case 'backgroundVerification': prev.backgroundVerification = key; break;
      case 'profilePhoto':           prev.photoUrl = key; break;
    }

    // Update documents array entry → reset to pending
    const idx = docs.findIndex(d => d.documentId === documentId);
    const updated = { documentId, label: meta.label, s3Key: key, status: 'pending', rejectionReason: null };
    if (idx >= 0) docs[idx] = updated; else docs.push(updated);
    prev.documents = docs;

    technician.technicianProfile = prev;
    await technician.save();

    await require('../services/adminAlerts').alert({ key: `documents_uploaded:${technician._id}:${technician.updatedAt.toISOString()}`, type: 'documents_submitted', title: 'Documents awaiting verification', message: 'A technician uploaded documents for review.', resource: 'technician_verification', priority: 'medium', data: { technicianId: String(technician._id) } });
    res.status(200).json({ success: true, message: 'Document re-uploaded. Pending admin review.', data: { document: updated } });
  } catch (error) {
    next(error);
  }
};

exports.updateBankDetails = async (req, res, next) => {
  try {
    const { accountHolder, bankName, accountNumber, routingNumber, accountType, ifscCode, upiId } = req.body;
    const technician = await User.findById(req.user._id);
    if (!technician || technician.role !== 'technician') {
      return res.status(403).json({ success: false, message: 'Only technician accounts can update bank details' });
    }

    let blankCheque = technician.bankDetails?.blankCheque || '';
    if (req.file) {
      if (blankCheque) await deleteFile(blankCheque).catch(() => {});
      const { key } = await uploadFile(req.file, 'technician-docs/bank');
      blankCheque = key;
    }

    technician.bankDetails = {
      accountHolder: accountHolder || technician.bankDetails?.accountHolder || '',
      bankName:      bankName      || technician.bankDetails?.bankName      || '',
      accountNumber: accountNumber || technician.bankDetails?.accountNumber || '',
      routingNumber: routingNumber ?? technician.bankDetails?.routingNumber ?? '',
      accountType: accountType ?? technician.bankDetails?.accountType ?? '',
      version: (technician.bankDetails?.version || 0) + 1,
      ifscCode:      ifscCode      || technician.bankDetails?.ifscCode      || '',
      upiId:         upiId         || technician.bankDetails?.upiId         || '',
      blankCheque,
    };
    await technician.save();
    res.status(200).json({ success: true, message: 'Bank details updated successfully', data: { user: technician } });
  } catch (error) {
    next(error);
  }
};

exports.submitForVerification = async (req, res, next) => {
  try {
    const technician = await User.findById(req.user._id);
    if (!technician || technician.role !== 'technician') {
      return res.status(403).json({ success: false, message: 'Only technician accounts can submit for verification' });
    }
    technician.technicianProfile = {
      ...technician.technicianProfile,
      verificationStatus: 'pending',
      submittedAt: new Date(),
    };
    await technician.save();
    await require('../services/adminAlerts').alert({ key: `documents_submitted:${technician._id}:${technician.technicianProfile.submittedAt.toISOString()}`, type: 'documents_submitted', title: 'Documents awaiting verification', message: 'A technician submitted an application for verification.', resource: 'technician_verification', priority: 'medium', data: { technicianId: String(technician._id) } });
    res.status(200).json({ success: true, message: 'Technician application submitted for verification', data: { user: technician } });
  } catch (error) {
    next(error);
  }
};

exports.getTechnicianProfile = async (req, res, next) => {
  try {
    const technician = await User.findById(req.user._id);
    if (!technician || technician.role !== 'technician') {
      return res.status(403).json({ success: false, message: 'Technician profile not found' });
    }
    res.status(200).json({ success: true, data: { user: technician } });
  } catch (error) {
    next(error);
  }
};

exports.uploadProfileImageHandler = async (req, res, next) => {
  try {
    const technician = await User.findById(req.user._id);
    if (!technician || technician.role !== 'technician') {
      return res.status(403).json({ success: false, message: 'Only technician accounts can upload a profile image' });
    }
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No image file uploaded' });
    }

    // Delete old profile image from S3
    if (technician.profileImage?.s3Key) {
      await deleteFile(technician.profileImage.s3Key).catch(() => {});
    }

    const { key } = await uploadFile(req.file, 'technician-docs/profile-photo');
    technician.profileImage = { url: key, s3Key: key };
    technician.technicianProfile = { ...technician.technicianProfile, photoUrl: key };
    await technician.save();
    res.status(200).json({ success: true, message: 'Profile image uploaded successfully', data: { profileImageUrl: key } });
  } catch (error) {
    next(error);
  }
};

// ── Refresh Token ─────────────────────────────────────────────────────────────
// POST /api/technician-auth/refresh-token
// Body: { "refreshToken": "..." }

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
                process.env.REFRESH_TOKEN_SECRET ||
                'your_super_secret_refresh_key'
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

        // Make sure this token is a refresh token
        if (decoded.type !== 'refresh') {
            return res.status(401).json({
                success: false,
                message: 'Invalid token type'
            });
        }

        // Find technician
        const technician = await User.findOne({
            _id: decoded.id,
            role: 'technician'
        });

        if (!technician) {
            return res.status(401).json({
                success: false,
                message: 'Technician account not found'
            });
        }

        if (technician.accountStatus === 'inactive') return res.status(403).json({ success: false, message: 'This account is inactive. Please create a new account.' });
        if (['invited', 'suspended', 'blocked'].includes(technician.accountStatus)) return res.status(403).json({ success: false, message: 'Account is pending activation or suspended.' });
        if ((technician.tokenVersion || 0) > 0 && decoded.tokenVersion !== technician.tokenVersion) return res.status(401).json({ success: false, message: 'Refresh token has been revoked.' });

        // Generate new access token
        const accessToken = signAccessToken(technician._id, technician.role, technician.tokenVersion);

        res.status(200).json({
            success: true,
            accessToken,
            expiresIn: process.env.JWT_EXPIRE || '15m'
        });

    } catch (error) {
        next(error);
    }
};

// Shared token response for passwordless technician activation.
exports.sendTechnicianTokenResponse = sendTokenResponse;
