import '../styles/NotificationBell.css';
import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FaBell } from 'react-icons/fa';
import { toast } from 'react-toastify';
import adminApi from '../services/adminApi';
import socket from '../services/socket';
import { enableBrowserNotifications } from '../services/firebaseNotifications';

const NotificationBell = () => {
  const navigate = useNavigate();
  const [items, setItems] = useState([]);
  const [open, setOpen] = useState(false);
  const [notificationError, setNotificationError] = useState('');
  const wrapperRef = useRef(null);
  const unread = items.filter(item => !item.isRead).length;

  useEffect(() => {
    if (!open) return undefined;

    const handlePointerDown = (event) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target)) {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [open]);

  useEffect(() => {
    let active = true;
    const refresh = () => adminApi.getNotifications().then(response => { if (active) setItems(response.data?.notifications || []); }).catch(() => {});
    refresh();
    const timer = setInterval(refresh, 60000);
    const onNotification = ({ notification }) => {
      if (!notification) return;
      console.info('[Notification] Live socket notification received', { id: notification._id, type: notification.type });
      setItems(previous => [notification, ...previous.filter(item => item._id !== notification._id)].slice(0, 50));
      toast.info(notification.message ? `${notification.title}: ${notification.message}` : notification.title || 'New notification');
    };
    socket.on('notification:new', onNotification);
    return () => { active = false; clearInterval(timer); socket.off('notification:new', onNotification); };
  }, []);

  const toggle = () => {
    setOpen(value => !value);
    setNotificationError('');
    enableBrowserNotifications().catch(error => {
      console.error('[Notification] Could not enable notifications', { message: error.message });
      setNotificationError(error.message || 'Could not enable browser notifications.');
    });
  };

  const openNotification = async (item) => {
    if (!item.isRead) {
      setItems(previous => previous.map(notification => notification._id === item._id ? { ...notification, isRead: true } : notification));
      try {
        await adminApi.markNotificationRead(item._id);
      } catch {
        setItems(previous => previous.map(notification => notification._id === item._id ? { ...notification, isRead: false } : notification));
        toast.error('Could not mark the notification as read. Please try again.');
        return;
      }
    }

    if (item.data?.withdrawalId) {
      setOpen(false);
      navigate(`/technician-payouts?withdrawalId=${encodeURIComponent(item.data.withdrawalId)}`);
      return;
    }
    if (item.data?.ticketId || item.data?.technicianId || item.data?.bookingId || item.type === 'daily_summary' || item.type === 'payment_failed') {
      setOpen(false);
      navigate(item.data?.ticketId ? `/support?ticket=${encodeURIComponent(item.data.ticketId)}` : item.data?.technicianId ? `/technician-verification?technician=${encodeURIComponent(item.data.technicianId)}` : item.type === 'daily_summary' ? '/' : item.data?.bookingId ? `/bookings?bookingId=${encodeURIComponent(item.data.bookingId)}` : '/bookings');
      return;
    }
    const jobId = item.data?.jobId;
    if (!jobId) return;
    setOpen(false);
    navigate(`/technician-jobs?jobId=${encodeURIComponent(jobId)}`);
  };

  return (
    <div ref={wrapperRef} className="position-relative">
      <button type="button" className="btn p-0 border-0 bg-transparent admin-notification-bell-1" onClick={toggle} title="Notifications" aria-label="Notifications" >
        <FaBell size={18} />
        {unread > 0 && <span className="position-absolute top-0 start-100 translate-middle badge rounded-pill bg-danger admin-notification-bell-2" >{unread}</span>}
      </button>
      {open && <div className="position-absolute end-0 mt-3 bg-white shadow border rounded-3 p-2 admin-notification-bell-3" >
        <div className="fw-bold px-2 py-1">Notifications</div>
        {notificationError && <div className="small text-danger px-2 py-2">{notificationError}</div>}
        <div className="admin-notification-bell-4" >
          {items.length === 0 ? <div className="text-muted small px-2 py-3">No notifications yet.</div> : items.map(item => (
            <button key={item._id} type="button" className={["border-top px-2 py-2 text-start w-100 bg-white admin-notification-bell-5 ", (item.data?.jobId || item.data?.withdrawalId || item.data?.bookingId || item.data?.ticketId || item.data?.technicianId || item.type === 'daily_summary' || item.type === 'payment_failed') ? "admin-notification-bell-state-1" : "admin-notification-bell-state-2"].join('')} onClick={() => openNotification(item)} ><div className="small fw-semibold">{!item.isRead && <span className="d-inline-block rounded-circle bg-primary me-1 admin-notification-bell-6" aria-label="Unread"  />}{item.title}{item.data?.priority && <span className="ms-2 text-muted">({item.data.priority})</span>}</div><div className="small text-muted">{item.message}</div><time className="small text-muted" dateTime={item.createdAt}>{item.createdAt ? new Date(item.createdAt).toLocaleString() : ''}</time></button>
          ))}
        </div>
      </div>}
    </div>
  );
};

export default NotificationBell;
