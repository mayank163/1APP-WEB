const mongoose = require('mongoose');
const Booking = require('../models/Booking');
const BookingInvoice = require('../models/BookingInvoice');
const stripe = require('../config/stripe');
const { normalizeBookingInvoiceItems, calculateBookingInvoiceTotals } = require('../utils/bookingInvoiceItems');

const stripeStatus = status => status === 'draft'
    ? 'processing'
    : ['open', 'paid', 'void', 'uncollectible'].includes(status) ? status : 'failed';

const presentInvoice = invoice => {
    const items = invoice.items.map(item => ({ name: item.name, amount: item.amount }));
    return {
        id: String(invoice._id),
        bookingId: String(invoice.booking),
        items,
        totalAmount: invoice.totalAmount,
        bookingPaymentCredit: items.reduce((total, item) => total + Math.max(0, -item.amount), 0),
        balanceDue: items.reduce((total, item) => total + item.amount, 0),
        currency: invoice.currency,
        status: invoice.status,
        invoiceNumber: invoice.invoiceNumber,
        customerEmail: invoice.customerEmail,
        hostedInvoiceUrl: invoice.hostedInvoiceUrl,
        invoicePdf: invoice.invoicePdf,
        sentAt: invoice.sentAt,
        paidAt: invoice.paidAt
    };
};

const syncStripeInvoice = async invoice => {
    if (!stripe || !invoice.stripeInvoiceId) return invoice;

    const stripeInvoice = await stripe.invoices.retrieve(invoice.stripeInvoiceId);
    invoice.status = stripeInvoice.status === 'draft' && invoice.lastError
        ? 'failed'
        : stripeStatus(stripeInvoice.status);
    invoice.invoiceNumber = stripeInvoice.number || invoice.invoiceNumber;
    invoice.hostedInvoiceUrl = stripeInvoice.hosted_invoice_url || '';
    invoice.invoicePdf = stripeInvoice.invoice_pdf || '';
    if (stripeInvoice.status === 'paid') {
        invoice.paidAt = stripeInvoice.status_transitions?.paid_at
            ? new Date(stripeInvoice.status_transitions.paid_at * 1000)
            : invoice.paidAt || new Date();
    }
    await invoice.save();
    if (invoice.sentAt && ['open', 'paid'].includes(stripeInvoice.status)) {
        await Booking.updateOne({ _id: invoice.booking }, { $set: { totalAmount: invoice.totalAmount } });
    }
    return invoice;
};

const sendInvoiceThroughStripe = async (invoice, booking, customer) => {
    const idempotencyOptions = key => ({ idempotencyKey: `booking-invoice-${invoice._id}-${key}` });
    const currency = invoice.currency;

    if (!invoice.stripeCustomerId) {
        const stripeCustomer = await stripe.customers.create({
            name: customer.name,
            email: invoice.customerEmail,
            metadata: { bookingId: String(booking._id) }
        }, idempotencyOptions('customer'));
        invoice.stripeCustomerId = stripeCustomer.id;
        await invoice.save();
    }

    let stripeInvoice;
    if (invoice.stripeInvoiceId) {
        stripeInvoice = await stripe.invoices.retrieve(invoice.stripeInvoiceId);
    } else {
        stripeInvoice = await stripe.invoices.create({
            customer: invoice.stripeCustomerId,
            collection_method: 'send_invoice',
            days_until_due: 7,
            auto_advance: false,
            currency,
            metadata: {
                bookingId: String(booking._id),
                bookingInvoiceId: String(invoice._id)
            }
        }, idempotencyOptions('invoice'));
        invoice.stripeInvoiceId = stripeInvoice.id;
        await invoice.save();
    }

    if (stripeInvoice.status === 'draft') {
        for (const [index, item] of invoice.items.entries()) {
            if (item.stripeInvoiceItemId) continue;

            const stripeItem = await stripe.invoiceItems.create({
                customer: invoice.stripeCustomerId,
                invoice: stripeInvoice.id,
                amount: Math.round(item.amount * 100),
                currency,
                description: item.name,
                metadata: {
                    bookingInvoiceId: String(invoice._id),
                    bookingInvoiceLine: String(item._id)
                }
            }, idempotencyOptions(`item-${item._id || index}`));
            item.stripeInvoiceItemId = stripeItem.id;
            await invoice.save();
        }

        stripeInvoice = await stripe.invoices.finalizeInvoice(
            stripeInvoice.id,
            { auto_advance: false },
            idempotencyOptions('finalize')
        );
    }

    if (stripeInvoice.status === 'open' && !invoice.sentAt) {
        stripeInvoice = await stripe.invoices.sendInvoice(
            stripeInvoice.id,
            {},
            idempotencyOptions('send')
        );
        invoice.sentAt = new Date();
    }

    invoice.status = stripeStatus(stripeInvoice.status);
    invoice.invoiceNumber = stripeInvoice.number || invoice.invoiceNumber;
    invoice.hostedInvoiceUrl = stripeInvoice.hosted_invoice_url || '';
    invoice.invoicePdf = stripeInvoice.invoice_pdf || '';
    invoice.lastError = '';
    await invoice.save();
    return invoice;
};

exports.getInvoice = async (req, res, next) => {
    try {
        if (!mongoose.isObjectIdOrHexString(req.params.id)) {
            return res.status(400).json({ success: false, message: 'Invalid booking ID.' });
        }
        const invoice = await BookingInvoice.findOne({ booking: req.params.id });
        if (!invoice) return res.json({ success: true, data: { invoice: null } });

        await syncStripeInvoice(invoice);
        return res.json({ success: true, data: { invoice: presentInvoice(invoice) } });
    } catch (error) {
        next(error);
    }
};

exports.createInvoice = async (req, res, next) => {
    let invoice;
    try {
        if (!stripe) {
            return res.status(503).json({ success: false, message: 'Stripe payments are not configured.' });
        }
        if (!mongoose.isObjectIdOrHexString(req.params.id)) {
            return res.status(400).json({ success: false, message: 'Invalid booking ID.' });
        }

        let normalized;
        try {
            normalized = normalizeBookingInvoiceItems(req.body?.items);
        } catch (error) {
            return res.status(400).json({ success: false, message: error.message });
        }

        const booking = await Booking.findById(req.params.id).populate('user', 'name email');
        if (!booking) return res.status(404).json({ success: false, message: 'Booking not found.' });
        if (booking.status !== 'Completed') {
            return res.status(409).json({ success: false, message: 'Invoices can only be sent after a booking is completed.' });
        }
        if (!booking.user?.email) {
            return res.status(409).json({ success: false, message: 'The customer does not have an email address.' });
        }

        invoice = await BookingInvoice.findOne({ booking: booking._id });
        if (invoice) {
            if (invoice.status === 'processing') {
                return res.status(409).json({ success: false, message: 'An invoice is already being created for this booking.' });
            }
            const retryable = ['failed', 'draft'].includes(invoice.status)
                || (invoice.status === 'open' && !invoice.sentAt);
            if (!retryable) {
                await syncStripeInvoice(invoice);
                return res.status(409).json({ success: false, message: 'An invoice has already been sent for this booking.', data: { invoice: presentInvoice(invoice) } });
            }
            const savedItems = invoice.items
                .filter(item => item.amount > 0)
                .map(item => ({ name: item.name, amount: item.amount }));
            if (JSON.stringify(savedItems) !== JSON.stringify(normalized.items)) {
                return res.status(409).json({ success: false, message: 'Retry the existing invoice with its original items.' });
            }
            const savedCredit = invoice.items.reduce((total, item) => total + Math.max(0, -item.amount), 0);
            const balanceDue = invoice.items.reduce((total, item) => total + item.amount, 0);
            if (balanceDue <= 0 || savedCredit >= normalized.totalAmount) {
                return res.status(409).json({ success: false, message: 'The final total is covered by the booking payment; no additional invoice balance is due.' });
            }
            invoice.status = 'processing';
            invoice.lastError = '';
            await invoice.save();
        } else {
            const totals = calculateBookingInvoiceTotals(
                normalized.totalAmount,
                booking.totalAmount,
                booking.paymentStatus
            );
            if (totals.balanceDue <= 0) {
                return res.status(409).json({ success: false, message: 'The final total is covered by the booking payment; no additional invoice balance is due.' });
            }
            try {
                invoice = await BookingInvoice.create({
                    booking: booking._id,
                    customer: booking.user._id,
                    items: [
                        ...normalized.items,
                        ...(totals.paymentCredit > 0
                            ? [{ name: 'Booking payment received', amount: -totals.paymentCredit }]
                            : [])
                    ],
                    totalAmount: totals.finalAmount,
                    currency: String(process.env.STRIPE_CURRENCY || 'usd').toLowerCase(),
                    customerEmail: booking.user.email,
                    createdBy: req.user._id,
                    status: 'processing'
                });
            } catch (error) {
                if (error.code === 11000) {
                    return res.status(409).json({ success: false, message: 'An invoice already exists for this booking.' });
                }
                throw error;
            }
        }

        try {
            await sendInvoiceThroughStripe(invoice, booking, booking.user);
        } catch (error) {
            invoice.status = 'failed';
            invoice.lastError = String(error.message || 'Stripe invoice creation failed.').slice(0, 500);
            await invoice.save();
            console.error('[BookingInvoice] Stripe invoice creation failed', {
                bookingId: String(booking._id),
                message: error.message
            });
            return res.status(502).json({ success: false, message: 'Stripe could not create or email the invoice. You can retry with the same items.' });
        }

        await Booking.updateOne({ _id: booking._id }, { $set: { totalAmount: invoice.totalAmount } });
        return res.status(201).json({
            success: true,
            message: 'Stripe invoice created and emailed to the customer.',
            data: { invoice: presentInvoice(invoice) }
        });
    } catch (error) {
        next(error);
    }
};
