import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import axios from 'axios';
import { toast } from 'react-toastify';
import NotificationBell from './NotificationBell';

jest.mock('axios', () => {
  const client = { get: jest.fn(), patch: jest.fn(), interceptors: { request: { use: jest.fn() }, response: { use: jest.fn() } } };
  return { create: () => client, client };
});
jest.mock('react-router-dom', () => ({ useNavigate: () => jest.fn() }), { virtual: true });
jest.mock('react-toastify', () => ({ toast: { info: jest.fn(), error: jest.fn() } }));
jest.mock('../services/socket', () => ({ on: jest.fn(), off: jest.fn() }));
jest.mock('../services/firebaseNotifications', () => ({ enableBrowserNotifications: async () => true }));

let notification;
beforeEach(() => {
  jest.clearAllMocks();
  notification = { _id: 'notification1', title: 'Booking awaiting assignment', message: 'Review booking', isRead: false, data: {} };
  axios.client.get.mockImplementation(async () => ({ data: { data: { notifications: [{ ...notification }] } } }));
  axios.client.patch.mockImplementation(async () => {
    notification.isRead = true;
    return { data: { success: true } };
  });
});

async function openBell() {
  fireEvent.click(screen.getByRole('button', { name: 'Notifications' }));
  await screen.findByText('Booking awaiting assignment');
}

test('clicking an unread notification persists read status and stays read after remount', async () => {
  const view = render(<NotificationBell />);
  await openBell();
  expect(screen.getByLabelText('Unread')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Booking awaiting assignment'));
  await waitFor(() => expect(axios.client.patch).toHaveBeenCalledWith('/notifications/notification1/read'));
  await waitFor(() => expect(screen.queryByLabelText('Unread')).not.toBeInTheDocument());
  view.unmount();
  render(<NotificationBell />);
  await openBell();
  expect(screen.queryByLabelText('Unread')).not.toBeInTheDocument();
  fireEvent.click(screen.getByText('Booking awaiting assignment'));
  expect(axios.client.patch).toHaveBeenCalledTimes(1);
});

test('failed read request restores unread status and reports the failure', async () => {
  axios.client.patch.mockRejectedValue(new Error('Offline'));
  render(<NotificationBell />);
  await openBell();
  fireEvent.click(screen.getByText('Booking awaiting assignment'));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not mark the notification as read. Please try again.'));
  expect(screen.getByLabelText('Unread')).toBeInTheDocument();
});
