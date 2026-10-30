const test = require('node:test');
const assert = require('node:assert/strict');
const { discountFor } = require('../src/utils/offerRules');
const offer = { publicationStatus: 'active', used: 0, totalLimit: 2, minimumOrderValue: 0, eligibility: 'all', applicability: 'all', discountType: 'percentage', discountValue: 50, maximumDiscount: 10 };
test('coupon discounts honor caps and never exceed the eligible total', () => {
    assert.equal(discountFor(offer, [{ price: 100, quantity: 1 }], 'user').discount, 10);
    assert.equal(discountFor({ ...offer, discountType: 'flat', discountValue: 100, maximumDiscount: null }, [{ price: 5, quantity: 1 }], 'user').total, 0);
});
test('expired, exhausted and ineligible coupons cannot be applied', () => {
    for (const change of [{ endsAt: new Date(0) }, { used: 2 }, { eligibility: 'new' }, { eligibility: 'selected', customers: ['other'] }]) {
        assert.throws(() => discountFor({ ...offer, ...change }, [{ price: 100, quantity: 1 }], 'user', true));
    }
});
