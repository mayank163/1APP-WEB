/**
 * Haversine formula — returns distance in metres between two GPS coordinates.
 * Returns null if any coordinate is missing or invalid.
 */
const haversineDistanceMeters = (lat1, lng1, lat2, lng2) => {
  if (lat1 == null || lng1 == null || lat2 == null || lng2 == null) {
    return null;
  }

  const R = 6_371_000;

  const toRad = (deg) => (deg * Math.PI) / 180;

  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) ** 2;

  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

const haversineMeters = (lat1, lng1, lat2, lng2) => {
  const distanceMeters = haversineDistanceMeters(lat1, lng1, lat2, lng2);
  return distanceMeters == null ? null : Math.round(distanceMeters);
};

/**
 * Convert date to YYYY-MM-DD using India timezone.
 */
const toYMD = (dt) => {
  if (!dt) return null;

  const d = new Date(dt);

  if (isNaN(d.getTime())) return null;

  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
};

/**
 * Get start of a date in India timezone.
 *
 * Example:
 * 2026-09-08
 * => 2026-09-07T18:30:00.000Z
 */
const startOfIndiaDate = (dateString) => {
  return new Date(`${dateString}T00:00:00+05:30`);
};

/**
 * Get end of a date in India timezone.
 *
 * Example:
 * 2026-09-08
 * => 2026-09-08T18:29:59.999Z
 */
const endOfIndiaDate = (dateString) => {
  return new Date(`${dateString}T23:59:59.999+05:30`);
};

/**
 * Check whether a jobDate window overlaps a selected date/range.
 *
 * Job:
 *   jobDate.from
 *   jobDate.to
 *
 * Selected range:
 *   fromDate
 *   toDate
 *
 * Overlap condition:
 *
 * jobFrom <= rangeTo
 * AND
 * jobTo >= rangeFrom
 *
 * This means:
 *
 * Job: Sep 8 12:00 -> Sep 8 14:00
 * Today: Sep 8
 * => TRUE
 *
 * Job: Sep 8 -> Sep 10
 * Today: Sep 9
 * => TRUE
 *
 * Job: Sep 8 -> Sep 10
 * Custom: Sep 9 -> Sep 12
 * => TRUE
 */
const isJobDateInRange = (job, fromDate, toDate) => {
  if (!job?.jobDate?.from || !job?.jobDate?.to) {
    return false;
  }

  const jobFrom = new Date(job.jobDate.from);
  const jobTo = new Date(job.jobDate.to);

  if (
    isNaN(jobFrom.getTime()) ||
    isNaN(jobTo.getTime())
  ) {
    return false;
  }

  const rangeFrom = startOfIndiaDate(fromDate);
  const rangeTo = endOfIndiaDate(toDate);

  if (
    isNaN(rangeFrom.getTime()) ||
    isNaN(rangeTo.getTime())
  ) {
    return false;
  }

  return jobFrom <= rangeTo && jobTo >= rangeFrom;
};

/**
 * Sort jobs by jobDate.from.
 */
const sortJobsByJobDate = (jobs) => {
  return jobs.sort((a, b) => {
    const aDate = new Date(a.jobDate?.from || 0).getTime();
    const bDate = new Date(b.jobDate?.from || 0).getTime();

    return aDate - bDate;
  });
};

const matchesServiceType = (job, selectedServiceType) => {
  if (!selectedServiceType.length) return true;

  const jobServiceType = job.serviceType || {};

  return selectedServiceType.some((selected) =>
    [jobServiceType._id, jobServiceType.name]
      .filter(Boolean)
      .some((value) => String(value).trim().toLowerCase() === selected)
  );
};

const parseMultiValueQuery = (value) => {
  const values = Array.isArray(value) ? value : [value];

  return values
    .filter((item) => item != null)
    .flatMap((item) => String(item).split(','))
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
};

const getDistanceMiles = (fromLat, fromLng, toLat, toLng) => {
  const distanceMeters = haversineMeters(fromLat, fromLng, toLat, toLng);
  return distanceMeters == null ? null : distanceMeters / 1609.344;
};



module.exports = { haversineDistanceMeters, haversineMeters, toYMD, startOfIndiaDate, endOfIndiaDate, isJobDateInRange, sortJobsByJobDate, matchesServiceType, parseMultiValueQuery, getDistanceMiles };
