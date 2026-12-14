# Admin booking invoices

After a booking is marked **Completed**, an admin with booking write access can enter the final itemized service total and send one Stripe invoice for that booking. If the original booking payment is marked **Paid**, its amount is shown as a credit and deducted from the final total. Stripe emails the customer a hosted invoice link for the remaining balance; the customer enters their card details on Stripe's page and payment is deposited to the Stripe account configured by `STRIPE_SECRET_KEY` (or `STRIPE_RESTRICTED_KEY`). The app does not collect or store card numbers.

After the invoice is sent, the existing `Booking.totalAmount` is updated to the entered final total. The paid booking amount is stored as a negative invoice line item rather than a separate price field.

Invoices use the configured `STRIPE_CURRENCY` (default `usd`) and are due in seven days. The admin booking page shows the current Stripe invoice status and payment link. Refresh the booking to synchronize a payment made by the customer.

Stripe invoice emails and card payments must be enabled for the connected Stripe account. If using `STRIPE_RESTRICTED_KEY`, grant it access to customers, invoices, and invoice items. A booking can have one invoice; failed invoice creation can be retried with the same line items.
