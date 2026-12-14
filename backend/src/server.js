const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { getRuntimeConfig, createCorsOptions } = require('./config/runtime');
const runtime = getRuntimeConfig();
const corsOptions = createCorsOptions(runtime.origins);
const express = require('express');
const app = express();
app.set('trust proxy', runtime.trustProxy);
const mongoose = require('mongoose');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const routeRoutes = require("./routes/route.routes");
const fs = require('fs');

const http = require('http');
const server = http.createServer(app);

const {Server} = require('socket.io');
const jwt = require('jsonwebtoken');
const User = require('./models/User');
const Admin = require('./models/Admin');
const { registerChatHandlers } = require('./socket/chatHandlers');

// Import routes
const authRoutes = require('./routes/authRoutes');
const serviceRoutes = require('./routes/serviceRoutes');
const bookingRoutes = require('./routes/bookingRoutes');
const adminRoutes = require('./routes/adminRoutes');
const adminTechnicianRoutes = require('./routes/adminTechnicianRoutes');
const adminVerificationRoutes = require('./routes/adminVerificationRoutes');
const technicianRoutes = require('./routes/technicianRoutes');
const notificationRoutes = require('./routes/notificationRoutes');
const technicianAuthRoutes = require('./routes/technicianAuthRoutes');
const chatRoutes = require('./routes/chatRoutes');
const blogRoutes = require('./routes/blogRoutes');
const cartRoutes = require('./routes/cartRoutes');
const workTypeRoutes = require('./routes/workTypeRoutes');
const serviceTypeRoutes = require('./routes/serviceTypeRoutes');
const planRoutes = require('./routes/planRoutes');

// Import middleware
const { xssProtection } = require('./middleware/security');

// ========== UPLOADS FOLDER - SAHI PATH ==========
// ✅ Uploads src folder mein hai
const uploadsPath = path.join(__dirname, '..', 'uploads');

fs.mkdirSync(uploadsPath, { recursive: true });

const io = new Server(server, {
    cors: corsOptions,
    allowRequest: (req, callback) => callback(null, !req.headers.origin || runtime.origins.includes(req.headers.origin)),
    pingInterval: 25000,
    pingTimeout: 60000,
    transports: ['websocket', 'polling']
});

io.use(async (socket, next) => {
    try {
        const rawToken = socket.handshake.auth?.token || socket.handshake.headers.authorization;
        const token = rawToken?.startsWith('Bearer ') ? rawToken.slice(7) : rawToken;
        if (!token) return next(new Error('Authentication required'));

        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        const account = decoded.role === 'admin'
            ? await Admin.findById(decoded.id)
            : await User.findById(decoded.id);
        if (!account) return next(new Error('User no longer exists'));
        if (account.accountStatus === 'inactive') return next(new Error('This account is inactive'));
        if (account.role === 'technician' && ['invited', 'suspended', 'blocked'].includes(account.accountStatus)) {
            return next(new Error('Technician account is not active'));
        }
        if (decoded.role === 'admin' && !account.isActive) return next(new Error('Admin account is inactive'));
        if ((account.tokenVersion || 0) > 0 && decoded.tokenVersion !== account.tokenVersion) return next(new Error('Session has been logged out'));
        socket.user = account;
        socket.userRole = decoded.role === 'admin' ? 'admin' : account.role;
        next();
    } catch (error) {
        next(new Error('Invalid or expired token'));
    }
});

// Make io accessible across the app without circular imports
const { setIO } = require('./utils/socketInstance');
setIO(io);
const { createTechnicianPresence } = require('./socket/technicianPresence');
const technicianPresence = createTechnicianPresence({ io, User });



// ========== SERVE STATIC FILES ==========
app.use('/uploads', express.static(uploadsPath));
console.log('✅ Serving static files from:', uploadsPath);

// Security middleware
app.use(helmet());
app.use(cors(corsOptions));

// Rate limiting
const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: runtime.apiRateLimit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: req => ['/health', '/ready'].includes(req.path),
    message: { success: false, message: 'Too many requests from this IP, please try again later.' }
});
app.use('/api', limiter);

// Body parser
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Data sanitization
// app.use(mongoSanitize());
app.use(xssProtection);



// Routes
app.use('/api/auth', authRoutes);
app.use('/api/places', require('./routes/placesRoutes'));
app.use('/api/services', serviceRoutes);
app.use('/api/bookings', bookingRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/admin', adminTechnicianRoutes);
app.use('/api/admin', adminVerificationRoutes);
app.use('/api/technician', technicianRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/technician-auth', technicianAuthRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/support', require('./routes/supportRoutes'));
app.use('/api/blogs', blogRoutes);
app.use('/api/cart', cartRoutes);
app.use('/api/work-types', workTypeRoutes);
app.use('/api/service-types', serviceTypeRoutes);
app.use('/api/plans', planRoutes);
app.use('/api/offers', require('./routes/offerRoutes'));
app.use(
  "/api/routes",
  routeRoutes
);

// Health check
app.get('/api/health', (req, res) => {
    res.status(200).json({
        success: true,
        message: 'Server is running',
        environment: process.env.NODE_ENV,
        timestamp: new Date().toISOString()
    });
});

app.get('/api/ready', (req, res) => {
    const ready = mongoose.connection.readyState === 1 && !shuttingDown;
    res.status(ready ? 200 : 503).json({ success: ready, message: ready ? 'Ready' : 'Service unavailable' });
});

app.use(require('./middleware/errorHandler'));

// 404 handler
app.use((req, res) => {
    res.status(404).json({
        success: false,
        message: 'Route not found'
    });
});



io.on("connection", (socket) => {

    console.log("User Connected:", socket.id);

    // Send welcome message to this client
    socket.emit("welcome", {
        message: "Welcome from Backend"
    });

    registerChatHandlers(io, socket);
    technicianPresence.register(socket);
    if (socket.userRole === 'admin') {
        socket.join(`admin:${socket.user._id}`);
        if (socket.user.isActive && (socket.user.isSuperAdmin || socket.user.permissions.some(p => p.resource === 'support' && ['read', 'both'].includes(p.access)))) socket.join('support:admins');
    } else if (['user', 'technician'].includes(socket.userRole)) {
        socket.join(`support:user:${socket.user._id}`);
    }

    // Listen for message from frontend
    socket.on("sendMessage", (data) => {

        socket.emit("reply", {
            message: "Backend received your message"
        });

    });

    require('./socket/jobHandlers').registerJobHandlers(io, socket);

    // Customer joins their own room for realtime booking notifications.
    socket.on('user:join', (userId) => {
        if (socket.userRole === 'user' && String(socket.user._id) === String(userId)) {
            socket.join(`user:${userId}`);
            console.log(`[Socket] ${socket.id} joined user room: ${userId}`);
        }
    });

    socket.on('user:leave', (userId) => {
        if (socket.userRole === 'user' && String(socket.user._id) === String(userId)) {
            socket.leave(`user:${userId}`);
            console.log(`[Socket] ${socket.id} left user room: ${userId}`);
        }
    });

    socket.on("disconnect", () => {
        console.log("User Disconnected:", socket.id);
    });

});

let shuttingDown = false;
let stopJobs = () => {};
let startupStage = 'connecting to MongoDB';
async function start() {
    await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
    // Initialize critical uniqueness constraints before accepting payments.
    for (const name of ['User', 'Admin', 'TechnicianJob', 'Offer', 'OfferUsage', 'OfferRedemption', 'TechnicianWithdrawal', 'TechnicianPayoutRecipient', 'PaymentAttempt', 'Booking', 'BookingInvoice']) {
        startupStage = `initializing ${name} indexes`;
        await require(`./models/${name}`).init();
    }
    startupStage = `listening on port ${runtime.port}`;
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(runtime.port, () => { server.removeListener('error', reject); resolve(); });
    });
    startupStage = 'starting background services';
    technicianPresence.start();
    if (runtime.backgroundJobs) stopJobs = require('./services/backgroundJobs').startBackgroundJobs();
    console.log(`Server listening on port ${runtime.port}`);
}
async function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    technicianPresence.stop();
    const deadline = setTimeout(() => process.exit(1), 15000);
    deadline.unref();
    try {
        await stopJobs();
        await new Promise(resolve => io.close(resolve));
        await mongoose.disconnect();
    } finally { clearTimeout(deadline); }
}
process.once('SIGTERM', () => shutdown().catch(() => { process.exitCode = 1; }));
process.once('SIGINT', () => shutdown().catch(() => { process.exitCode = 1; }));
start().catch(async (error) => {
    // Keep connection credentials out of logs while retaining the actual failure.
    const message = String(error?.message || error)
        .replace(/mongodb(?:\+srv)?:\/\/[^\s]+/gi, '[redacted MongoDB URI]');
    console.error(`Backend startup failed while ${startupStage}: ${message}`);
    await shutdown();
    process.exitCode = 1;
});
