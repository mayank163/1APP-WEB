const assert = require('node:assert/strict');
const test = require('node:test');
const { normalizeBookingInvoiceItems, calculateBookingInvoiceTotals } = require('../src/utils/bookingInvoiceItems');

test('normalizes item names and totals amounts in cents', () => {
    const result = normalizeBookingInvoiceItems([
        { name: '  Extra materials  ', amount: 12.5 },
        { name: 'Labor', amount: '25.00' }
    ]);

    assert.deepEqual(result, {
        items: [
            { name: 'Extra materials', amount: 12.5 },
            { name: 'Labor', amount: 25 }
        ],
        totalAmount: 37.5
    });
});

test('rejects empty names, invalid amounts, and unsupported precision', () => {
    for (const items of [
        [{ name: ' ', amount: 2 }],
        [{ name: 'Materials', amount: 0 }],
        [{ name: 'Materials', amount: 1.234 }],
        []
    ]) {
        assert.throws(() => normalizeBookingInvoiceItems(items), TypeError);
    }
});

test('deducts a paid booking charge from the final invoice balance', () => {
    assert.deepEqual(calculateBookingInvoiceTotals(125, 75, 'Paid'), {
        finalAmount: 125,
        paymentCredit: 75,
        balanceDue: 50
    });
});

test('does not deduct an unpaid booking charge', () => {
    assert.deepEqual(calculateBookingInvoiceTotals(125, 75, 'Pending'), {
        finalAmount: 125,
        paymentCredit: 0,
        balanceDue: 125
    });
});
