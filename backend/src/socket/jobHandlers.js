const TechnicianJob = require('../models/TechnicianJob');
const TechnicianJobRequest = require('../models/TechnicianJobRequest');
const canReadJobs = socket => socket.userRole === 'admin' && socket.user.isActive &&
    (socket.user.isSuperAdmin || (socket.user.permissions || []).some(permission => permission.resource === 'technician_jobs' && ['read', 'both'].includes(permission.access)));
const validId = value => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);
function registerJobHandlers(io, socket) {
    socket.on('request:join', async requestId => {
        if (!validId(requestId)) return;
        try {
            if (canReadJobs(socket) || (socket.userRole === 'technician' && await TechnicianJobRequest.exists({ _id: requestId, technician: socket.user._id }))) {
                socket.join(`request:${requestId}`);
            }
        } catch { /* Database failures never grant room access. */ }
    });
    socket.on('request:leave', requestId => { if (validId(requestId)) socket.leave(`request:${requestId}`); });
    socket.on('technician:location', async (data = {}) => {
        const { jobId, lat, lng } = data || {};
        if (socket.userRole !== 'technician' || !validId(jobId) || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return;
        try {
            if (!await TechnicianJob.exists({ _id: jobId, 'assignedTechnician._id': socket.user._id })) return;
            // Identity always comes from the authenticated socket, never the payload.
            const payload = { jobId, technicianId: String(socket.user._id), lat, lng, ts: Date.now() };
            io.to(`job:${jobId}`).emit('technician:location', payload);
            io.to('admin').emit('technician:location', payload);
        } catch { /* Do not broadcast unverifiable locations. */ }
    });
    socket.on('job:watch', jobId => { if (canReadJobs(socket) && validId(jobId)) socket.join(`job:${jobId}`); });
    socket.on('job:unwatch', jobId => { if (validId(jobId)) socket.leave(`job:${jobId}`); });
    socket.on('admin:join', () => { if (canReadJobs(socket)) socket.join('admin'); });
    socket.on('admin:leave', () => socket.leave('admin'));
    socket.on('technician:join', technicianId => {
        if (socket.userRole === 'technician' && String(socket.user._id) === String(technicianId)) socket.join(`technician:${technicianId}`);
    });
    socket.on('technician:leave', technicianId => {
        if (socket.userRole === 'technician' && String(socket.user._id) === String(technicianId)) socket.leave(`technician:${technicianId}`);
    });
}
module.exports = { registerJobHandlers };
