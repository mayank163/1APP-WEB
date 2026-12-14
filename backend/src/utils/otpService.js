const crypto = require('crypto');
const twilio = require('twilio');
const { normalizePhone } = require('./phone');
const { sendVerificationOTPEmail, sendForgotPasswordEmail } = require('./emailService');

const otpStore = new Map();
const simulationEnabled = () => process.env.NODE_ENV !== 'production' && process.env.OTP_SIMULATION_ENABLED === 'true';

const sendSMS = async (phone, body) => {
    const to = normalizePhone(phone);
    const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: token, TWILIO_PHONE_NUMBER: from, TWILIO_MESSAGING_SERVICE_SID: messagingServiceSid } = process.env;
    if (process.env.TWILIO_SMS_ENABLED !== 'true' || !sid || !token || (!from && !messagingServiceSid)) {
        const error = new Error('SMS delivery is not configured. Please contact the administrator.');
        error.statusCode = 503;
        throw error;
    }
    await twilio(sid, token).messages.create({ to, body, ...(messagingServiceSid ? { messagingServiceSid } : { from }) });
};

const sendOTP = async (value, purpose = 'phone') => {
    const phone = normalizePhone(value);
    const key = `${purpose}:${phone}`;
    return createOTP(key, async (otp) => {
        if (simulationEnabled()) console.log(`[Development OTP] ${phone}: ${otp}`);
        else await sendSMS(phone, `Your SOS verification OTP is: ${otp}. Valid for 5 minutes.`);
    });
};

const sendEmailOTP = async (value, purpose = 'email') => {
    const email = String(value || '').trim().toLowerCase();
    const key = `${purpose}:email:${email}`;
    return createOTP(key, async (otp) => {
        if (simulationEnabled()) console.log(`[Development Email OTP] ${email}: ${otp}`);
        else {
            const result = purpose === 'password-reset'
                ? await sendForgotPasswordEmail({ email, name: 'there' }, otp)
                : await sendVerificationOTPEmail(email, otp);
            if (!result?.success || result.dev) {
                const error = new Error('Email delivery is not configured. Please contact the administrator.');
                error.statusCode = 503;
                throw error;
            }
        }
    });
};

const createOTP = async (key, deliver) => {
    const previous = otpStore.get(key);
    if (previous && Date.now() - previous.sentAt < 60000) {
        const error = new Error('Please wait 60 seconds before requesting another OTP.');
        error.statusCode = 429;
        throw error;
    }
    for (const [entryKey, entry] of otpStore) if (entry.expires < Date.now()) otpStore.delete(entryKey);
    const otp = crypto.randomInt(100000, 1000000).toString();
    otpStore.set(key, { otp, expires: Date.now() + 5 * 60000, sentAt: Date.now(), attempts: 0 });
    try {
        await deliver(otp);
    } catch (error) {
        otpStore.delete(key);
        error.statusCode = error.statusCode || 502;
        throw error;
    }
    return otp;
};

const verifyOTP = (value, code, purpose = 'phone') => {
    const key = `${purpose}:${normalizePhone(value)}`;
    const data = otpStore.get(key);
    if (!data) return false;
    if (Date.now() > data.expires || ++data.attempts > 5) {
        otpStore.delete(key);
        return false;
    }
    if (data.otp !== String(code)) return false;
    otpStore.delete(key);
    return true;
};

const getLastOTP = (value, purpose = 'phone') => otpStore.get(`${purpose}:${normalizePhone(value)}`)?.otp || null;
const verifyOTPWithoutConsume = (value, code, purpose = 'phone') => {
    const key = `${purpose}:${normalizePhone(value)}`;
    const data = otpStore.get(key);
    if (!data) return false;
    if (Date.now() > data.expires || ++data.attempts > 5) {
        otpStore.delete(key);
        return false;
    }
    if (data.otp !== String(code)) return false;
    data.verified = true;
    return true;
};

const verifyEmailOTP = (value, code, purpose = 'email') => {
    const email = String(value || '').trim().toLowerCase();
    const key = `${purpose}:email:${email}`;
    const data = otpStore.get(key);
    if (!data) return false;
    if (Date.now() > data.expires || ++data.attempts > 5) {
        otpStore.delete(key);
        return false;
    }
    if (data.otp !== String(code)) return false;
    otpStore.delete(key);
    return true;
};

const verifyEmailOTPWithoutConsume = (value, code, purpose = 'email') => {
    const email = String(value || '').trim().toLowerCase();
    const key = `${purpose}:email:${email}`;
    const data = otpStore.get(key);
    if (!data) return false;
    if (Date.now() > data.expires || ++data.attempts > 5) {
        otpStore.delete(key);
        return false;
    }
    if (data.otp !== String(code)) return false;
    data.verified = true;
    return true;
};

const consumeVerifiedOTP = (value, code, purpose = 'phone') => {
    const key = `${purpose}:${normalizePhone(value)}`;
    const data = otpStore.get(key);
    if (!data || !data.verified || data.otp !== String(code)) return false;
    if (Date.now() > data.expires) {
        otpStore.delete(key);
        return false;
    }
    otpStore.delete(key);
    return true;
};

const consumeVerifiedEmailOTP = (value, code, purpose = 'email') => {
    const email = String(value || '').trim().toLowerCase();
    const key = `${purpose}:email:${email}`;
    const data = otpStore.get(key);
    if (!data || !data.verified || data.otp !== String(code)) return false;
    if (Date.now() > data.expires) {
        otpStore.delete(key);
        return false;
    }
    otpStore.delete(key);
    return true;
};

const getLastEmailOTP = (value, purpose = 'email') =>
    otpStore.get(`${purpose}:email:${String(value || '').trim().toLowerCase()}`)?.otp || null;

module.exports = {
    sendSMS,
    sendOTP,
    sendEmailOTP,
    verifyOTP,
    verifyEmailOTP,
    verifyOTPWithoutConsume,
    verifyEmailOTPWithoutConsume,
    consumeVerifiedOTP,
    consumeVerifiedEmailOTP,
    getLastOTP,
    getLastEmailOTP,
    simulationEnabled,
};
