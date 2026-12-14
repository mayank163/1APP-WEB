const normalizeBookingInvoiceItems = input => {
    if (!Array.isArray(input) || input.length < 1 || input.length > 50) {
        throw new TypeError('Add between 1 and 50 invoice items.');
    }

    const items = input.map(item => {
        const name = typeof item?.name === 'string' ? item.name.trim() : '';
        const amount = Number(item?.amount);
        const cents = Math.round(amount * 100);

        if (!name || name.length > 120) {
            throw new TypeError('Each invoice item needs a name of 1 to 120 characters.');
        }
        if (!Number.isFinite(amount) || amount <= 0 || !Number.isSafeInteger(cents) || Math.abs(amount * 100 - cents) > 1e-7) {
            throw new TypeError('Each invoice item amount must be a positive amount with up to two decimal places.');
        }

        return { name, amount: cents / 100 };
    });

    const totalAmount = Math.round(items.reduce((total, item) => total + Math.round(item.amount * 100), 0)) / 100;
    if (!Number.isFinite(totalAmount) || totalAmount <= 0) {
        throw new TypeError('Invoice total must be greater than zero.');
    }

    return { items, totalAmount };
};

const calculateBookingInvoiceTotals = (grossAmount, bookingAmount, paymentStatus) => {
    const grossCents = Math.round(grossAmount * 100);
    const creditCents = paymentStatus === 'Paid'
        ? Math.max(0, Math.round((Number(bookingAmount) || 0) * 100))
        : 0;

    return {
        finalAmount: grossCents / 100,
        paymentCredit: creditCents / 100,
        balanceDue: (grossCents - creditCents) / 100
    };
};

module.exports = { normalizeBookingInvoiceItems, calculateBookingInvoiceTotals };
