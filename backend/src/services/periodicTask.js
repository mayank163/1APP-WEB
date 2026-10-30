// Prevent overlapping runs and wait for an in-flight task during graceful shutdown.
function startPeriodicTask(name, task, intervalMs) {
    let stopped = false;
    let pending = null;
    const tick = () => {
        if (stopped || pending) return;
        pending = Promise.resolve().then(task).catch(() => {
            console.error(JSON.stringify({ level: 'error', event: 'background_job_failed', job: name }));
        }).finally(() => { pending = null; });
    };
    const timer = setInterval(tick, intervalMs);
    timer.unref();
    tick();
    return async () => { stopped = true; clearInterval(timer); await pending; };
}
module.exports = { startPeriodicTask };
