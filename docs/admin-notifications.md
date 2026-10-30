# Admin notifications

New event alerts are saved to the existing notification collection and delivered to active super admins or admins with read/both access to the relevant resource. They use private admin socket rooms; existing notifications keep their existing delivery behavior. Business operations remain successful if notification delivery fails. Alert delivery is best effort; persisted notifications remain available even if socket/FCM delivery fails.

- Bookings: verified customer booking, customer/admin cancellation, completion/status changes, payment marked failed, and service/technician ratings below 3 stars.
- Technician jobs: technician completion awaiting approval and admin work-order cancellation.
- Technician verification: signup, uploaded/reuploaded documents, submitted applications, and driving licences expiring within 30 days.
- Support: new tickets, with refund-related category/subcategory/subject flagged as refund support requests. This does not initiate or approve refunds.
- Stripe payment failures: provider-confirmed `last_payment_error` during payment verification. Pending, cancelled, mismatched, and incomplete payments are not treated as failed payments. No provider webhook or PayPal failure reporting workflow currently exists, so failures outside verification are not covered.

The background worker checks every 5 minutes for bookings unassigned for 30 minutes, and assigned/on-the-way work orders with no recorded arrival 30 minutes after an explicit `jobDate.from`. A date alone is insufficient to infer a missed arrival. Rescheduled work orders use a different event key. Unassigned bookings and licence expiry dates alert once per record/date, including existing overdue records on first run.

The daily summary covers the preceding UTC calendar day and is quiet (no browser push). It includes new bookings, paid new bookings, cancellations last updated in that period, and the current pending/confirmed count. It is a current-state summary, not an accounting ledger; revenue is omitted because booking records do not reliably store currency and refund history. Only the latest completed day is summarized after worker downtime.

## Operation

Run `npm run migrate:indexes --prefix backend` before enabling the new alerts in production. The migration adds a partial unique notification index on recipient/model/eventKey without deleting existing notifications. The migration also performs its existing user/service/job index maintenance; review its instructions and run in the normal maintenance window.

Run the existing background jobs in the API process (`BACKGROUND_JOBS_ENABLED` defaults to true) or with the dedicated `npm run worker --prefix backend`. Deduplication across processes depends on the unique index. The bell refreshes every 60 seconds to pick up alerts created by a separate worker; browser pushes require configured Firebase and browser permission. Event notifications link to the relevant booking, work order, technician application, support ticket, or payout when such a record exists. A pre-booking failed payment opens booking management because there is currently no payment-attempt management page.

Unit tests cover permission filters, non-fatal failures, duplicate/racing event delivery, worker thresholds, and quiet daily summaries. Live MongoDB/FCM delivery still requires verification in a configured environment.
