const { rateLimit } = require('express-rate-limit');
const crypto = require('crypto');
const options = {
    windowMs: 15 * 60 * 1000,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { success: false, message: 'Too many attempts. Please try again later.' }
};
// IP limits prevent rotating account identifiers to bypass throttling.
const authIpLimiter = rateLimit({ ...options, limit: 60 });
// Separate account limits prevent rotating IP addresses against one account.
const authAccountLimiter = rateLimit({
    ...options,
    limit: 20,
    skip: req => !accountIdentifier(req),
    keyGenerator: req => crypto.createHash('sha256').update(accountIdentifier(req)).digest('hex')
});
function accountIdentifier(req) {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const phone = typeof req.body?.phone === 'string' ? req.body.phone.replace(/\D/g, '') : '';
    // Use the same identifier across send, verify and reset endpoints.
    return phone ? `phone:${phone}` : email ? `email:${email}` : '';
}
module.exports = { authIpLimiter, authAccountLimiter, accountIdentifier };
