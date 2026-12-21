// shortcut: fixed offset, use a time zone library if the business moves somewhere with daylight saving
const UTC_OFFSET_HOURS = 4; // Dubai
const HOUR_MS = 60 * 60 * 1000;

// The business day a moment falls on, as "YYYY-MM-DD".
const toDay = (date) => new Date(date.getTime() + UTC_OFFSET_HOURS * HOUR_MS).toISOString().slice(0, 10);

// First moment of a business day, or null if "YYYY-MM-DD" is not a real date.
const dayStart = (day) => {
  const midnightUtc = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(midnightUtc.getTime()) || midnightUtc.toISOString().slice(0, 10) !== day) return null;
  return new Date(midnightUtc.getTime() - UTC_OFFSET_HOURS * HOUR_MS);
};

const dayEnd = (day) => {
  const start = dayStart(day);
  return start && new Date(start.getTime() + 24 * HOUR_MS - 1);
};

module.exports = { UTC_OFFSET_HOURS, toDay, dayStart, dayEnd };
