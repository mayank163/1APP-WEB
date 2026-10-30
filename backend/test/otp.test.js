const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('./loadWithMocks');
function service() {
    let now = 100000;
    class Clock extends Date { static now() { return now; } }
    const otp = load('../src/utils/otpService.js', {
        twilio: () => { throw new Error('No network in tests'); },
        '../utils/emailService': { sendVerificationOTPEmail() {}, sendForgotPasswordEmail() {} }
    }, { Date: Clock, process: { env: { NODE_ENV: 'test', OTP_SIMULATION_ENABLED: 'true' } }, console: { log() {} } });
    return { otp, advance: ms => { now += ms; } };
}
test('OTP has resend cooldown, can be used once, and expires', async () => {
    const { otp, advance } = service(); const phone = '+12345678901';
    const code = await otp.sendOTP(phone);
    await assert.rejects(() => otp.sendOTP(phone), error => error.statusCode === 429);
    assert.equal(otp.verifyOTP(phone, code), true); assert.equal(otp.verifyOTP(phone, code), false);
    await otp.sendOTP(phone); advance(300001); assert.equal(otp.verifyOTP(phone, otp.getLastOTP(phone)), false);
});
test('five wrong codes invalidate an OTP and purposes are isolated', async () => {
    const { otp } = service(); const phone = '+12345678901';
    const code = await otp.sendOTP(phone, 'activation');
    assert.equal(otp.verifyOTP(phone, code, 'phone'), false);
    for (let i = 0; i < 5; i++) assert.equal(otp.verifyOTP(phone, '000000', 'activation'), false);
    assert.equal(otp.verifyOTP(phone, code, 'activation'), false);
});
