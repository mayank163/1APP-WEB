const Blog = require('../models/Blog');
const publishDue = () => Blog.updateMany(
    { scheduledAt: { $lte: new Date(), $ne: null }, isArchived: { $ne: true } },
    { $set: { isPublished: true, scheduledAt: null } }
);
function startBlogPublication() {
    return require('../services/periodicTask').startPeriodicTask('blog-publication', publishDue, 30000);
}
module.exports = { publishDue, startBlogPublication };
