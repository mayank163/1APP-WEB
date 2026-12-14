# User notification preferences

Customers can turn app notifications on or off from **My Profile → App notifications**. The preference is saved to their account and applies across signed-in sessions and devices.

## What the setting controls

When notifications are turned off, the backend skips creating and delivering new customer app notifications. This includes the in-app live notification event and push notifications. The notification bell remains available so customers can view notifications they already received.

Turning notifications back on resumes delivery. The preference does not delete notification history or change browser, operating-system, email, or SMS notification settings.

## API

The preference is part of the authenticated user's profile:

- `GET /api/auth/me` returns `data.user.notificationsEnabled`.
- `PUT /api/auth/me` accepts a boolean `notificationsEnabled` field.

Example request:

```json
{
  "notificationsEnabled": false
}
```

Only user accounts can update this preference. Non-boolean values are rejected. The field defaults to `true`, so existing accounts that do not yet have a stored value continue receiving notifications.
