const mongoose = require('mongoose');

const bookingInvoiceSchema = new mongoose.Schema({
    booking: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Booking',
        required: true,
        unique: true
    },
    customer: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    items: [{
        name: { type: String, required: true, trim: true, maxlength: 120 },
        amount: { type: Number, required: true },
        stripeInvoiceItemId: { type: String, default: '' }
    }],
    // Positive item lines and, when applicable, a negative line for the amount
    // already paid against the booking.
    totalAmount: { type: Number, required: true, min: 0.01 },
    currency: { type: String, required: true, lowercase: true },
    status: {
        type: String,
        enum: ['processing', 'open', 'paid', 'void', 'uncollectible', 'failed'],
        default: 'processing'
    },
    stripeCustomerId: { type: String, default: '' },
    stripeInvoiceId: { type: String, default: '' },
    invoiceNumber: { type: String, default: '' },
    hostedInvoiceUrl: { type: String, default: '' },
    invoicePdf: { type: String, default: '' },
    customerEmail: { type: String, required: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', required: true },
    sentAt: { type: Date, default: null },
    paidAt: { type: Date, default: null },
    lastError: { type: String, default: '', maxlength: 500 }
}, { timestamps: true });

module.exports = mongoose.model('BookingInvoice', bookingInvoiceSchema);
