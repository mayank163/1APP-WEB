function startBackgroundJobs() {
    const stops = [];
    try {
        const stopPayouts = require('./bankPayoutWorker').start();
        if (stopPayouts) stops.push(stopPayouts);
        stops.push(require('../utils/blogPublication').startBlogPublication());
        stops.push(require('./offerReservationCleanup').startOfferReservationCleanup());
        stops.push(require('./adminAlertWorker').start());
    } catch (error) {
        stops.forEach(stop => stop?.());
        throw error;
    }
    return () => Promise.all(stops.map(stop => stop?.()));
}
module.exports = { startBackgroundJobs };
