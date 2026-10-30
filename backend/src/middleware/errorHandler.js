function errorHandler(err, req, res, next) {
    if (res.headersSent) return next(err);
    let status = err.statusCode || err.status || 500;
    if (err.name === 'ValidationError' || err.name === 'CastError') status = 400;
    if (err.code === 11000) status = 409;
    if (!Number.isInteger(status) || status < 400 || status > 599) status = 500;
    // Do not log request bodies, tokens, payment provider responses or bank details.
    console.error(JSON.stringify({ level: 'error', event: 'request_failed', method: req.method, path: req.path, status, errorType: err.name || 'Error' }));
    const message = err.code === 11000 ? 'A record with these details already exists.'
        : status >= 500 && process.env.NODE_ENV !== 'development' ? 'An unexpected error occurred. Please try again later.'
        : err.message || 'Request failed';
    res.status(status).json({ success: false, message,
        ...(process.env.NODE_ENV === 'development' && { stack: err.stack }) });
}
module.exports = errorHandler;
