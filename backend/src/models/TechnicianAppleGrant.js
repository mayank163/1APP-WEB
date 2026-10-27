const mongoose = require('mongoose');
const AppleGrant = require('./AppleGrant');

// A separate collection preserves customer grants and existing unique indexes.
module.exports = mongoose.model('TechnicianAppleGrant', AppleGrant.schema.clone());
