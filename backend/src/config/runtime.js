const DEFAULT_ORIGINS = ['http://localhost:3000', 'http://localhost:3001'];
function getRuntimeConfig(env = process.env) {
    for (const key of ['MONGODB_URI', 'JWT_SECRET']) {
        if (!env[key]?.trim()) throw new Error(`${key} is required. See backend/.env.example.`);
    }
    const port = Number(env.PORT || 5000);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be an integer from 1 to 65535.');
    const origins = (env.CORS_ORIGINS || (env.NODE_ENV === 'production' ? '' : DEFAULT_ORIGINS.join(',')))
        .split(',').map(value => value.trim()).filter(Boolean);
    if (!origins.length || origins.some(origin => {
        try { const url = new URL(origin); return !['http:', 'https:'].includes(url.protocol) || url.origin !== origin; }
        catch { return true; }
    })) throw new Error('CORS_ORIGINS must contain comma-separated HTTP(S) origins without paths or trailing slashes.');
    const apiRateLimit = Number(env.API_RATE_LIMIT || 1000);
    if (!Number.isInteger(apiRateLimit) || apiRateLimit < 1) throw new Error('API_RATE_LIMIT must be a positive integer.');
    const trustProxy = env.TRUST_PROXY ? Number(env.TRUST_PROXY) : false;
    if (trustProxy !== false && (!Number.isInteger(trustProxy) || trustProxy < 0)) throw new Error('TRUST_PROXY must be a non-negative proxy hop count.');
    return { port, origins, apiRateLimit, trustProxy, backgroundJobs: env.BACKGROUND_JOBS_ENABLED !== 'false' };
}
function createCorsOptions(origins) {
    return {
        origin(origin, callback) { callback(null, !origin || origins.includes(origin)); },
        credentials: true,
        optionsSuccessStatus: 200
    };
}
module.exports = { getRuntimeConfig, createCorsOptions };
