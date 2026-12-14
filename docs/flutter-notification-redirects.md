# Flutter push notifications and booking redirects

This guide describes how the Flutter app can register its device for notifications and open the correct booking when a customer taps a notification. It uses the existing 1APP API and Firebase Cloud Messaging (FCM) payloads.

## Existing backend contract

All endpoints below are under `/api` and require the signed-in user's existing access token:

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `POST` | `/api/notifications/token` | Register or refresh this device's FCM token. Body: `{"token":"<FCM token>"}` |
| `DELETE` | `/api/notifications/token` | Remove this device's token on logout. Body: `{"token":"<FCM token>"}` |
| `GET` | `/api/notifications?page=1&limit=10` | Load saved notifications and unread count. |
| `PATCH` | `/api/notifications/{notificationId}/read` | Mark one notification as read. |
| `PATCH` | `/api/notifications/read-all` | Mark all notifications as read. |

The list response contains `data.notifications`, `data.unreadCount`, and `pagination`. Each notification has `title`, `message`, `type`, `isRead`, and a `data` object.

Customer booking status and technician-assignment notifications currently include:

```json
{
  "type": "booking_status_updated",
  "title": "Booking status updated",
  "message": "Your booking status has changed.",
  "data": {
    "bookingId": "65f0123456789abcdef01234",
    "bookingName": "Home cleaning",
    "status": "Confirmed",
    "serviceDate": "2026-12-10T09:00:00.000Z",
    "totalAmount": "120",
    "paymentStatus": "Paid",
    "technicianName": "Alex",
    "technicianPhone": "555-0100"
  }
}
```

The `bookingId` is the identifier to pass to the Flutter booking-details screen. `bookingName` is built from the booking's service names. FCM data values are strings; read `bookingId` and the other values from `RemoteMessage.data`. FCM also sends `target` (`user` or `technician`) and `type` in the data payload.

## Flutter implementation

1. Configure Firebase for the Flutter app and initialize Firebase before setting up messaging.
2. Request notification permission where required (notably iOS). Obtain the FCM token with `FirebaseMessaging.instance.getToken()`.
3. After the user signs in, register the current token:

   ```http
   POST /api/notifications/token
   Authorization: Bearer <access-token>
   Content-Type: application/json

   {"token":"<FCM token>"}
   ```

4. Listen for token refreshes and register the replacement token with the same endpoint. Register again after login or when the signed-in account changes.
5. On logout, call `DELETE /api/notifications/token` with the current token while the access token is still available.
6. Route notification taps from all app states:
   - App in background: listen to `FirebaseMessaging.onMessageOpenedApp`.
   - App terminated: check `FirebaseMessaging.instance.getInitialMessage()` during startup.
   - App in foreground: `onMessage` receives the message but does not automatically show a system notification. If the app displays a local notification, include the original FCM data in its payload and route from the local-notification tap callback.
7. After authentication and navigation are ready, open the booking details screen using `bookingId`. A router-agnostic example:

   ```dart
   void openNotificationData(Map<String, dynamic> data) {
     final bookingId = data['bookingId']?.toString();
     if (bookingId != null && bookingId.isNotEmpty) {
       navigatorKey.currentState?.pushNamed(
         '/booking-details',
         arguments: bookingId,
       );
     }
   }
   ```

   Connect both FCM tap handlers to this function. Define `/booking-details` in the Flutter app's router and load the booking using the existing authenticated booking API. Do not rely on notification text to identify the booking.

## Optional custom destinations

Notifications may also include a `redirectTo` data value for a custom in-app destination. Treat it as an app route identifier/path, not as an arbitrary external URL. Map only routes supported by the Flutter app; continue to use `bookingId` for booking details. When no recognized destination or ID is present, open the app's normal notifications or home screen.

## Important behavior and checks

- The backend sends a notification title/body as well as data. Avoid showing a second local notification while the app is in background if the OS/FCM has already displayed it. Foreground local notifications are optional.
- Mark a notification read when the user taps it, using its notification `_id` and `PATCH /api/notifications/{notificationId}/read`. Booking navigation should still proceed if marking it read fails.
- FCM delivery is best effort. The notifications API is the source for saved notifications and should be used to populate the in-app notification list.
- Verify taps with the app foregrounded, backgrounded, and terminated; verify that a booking status notification opens the exact matching booking; and verify token registration after login and token refresh.
