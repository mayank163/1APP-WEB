import { io } from 'socket.io-client';
import { resolveSocketUrl } from './socketUrl';

const SOCKET_URL = resolveSocketUrl();

// Single shared socket instance for the admin portal
const socket = io(SOCKET_URL, {
    // Start with polling so proxies without WebSocket upgrades still work.
    transports: ['polling', 'websocket'],
    reconnectionAttempts: Infinity,
    reconnectionDelay: 2000,
    // Authentication uses the JWT above; cross-origin cookies are not needed.
    withCredentials: false,
    autoConnect: false,
});

export const connectAdminSocket = () => {
    const token = localStorage.getItem('1app_admin_token');
    if (!token) return;
    socket.auth = { token };
    if (!socket.connected) socket.connect();
};

socket.on('connect', () => {
    console.log('[Admin Socket] connected:', socket.id);
    console.log('[Socket] → admin:join');
    socket.emit('admin:join');
});
socket.on('disconnect', () => console.log('[Admin Socket] disconnected'));
socket.on('connect_error', error => console.error('[Admin Socket] connection failed:', error.message));

export default socket;
