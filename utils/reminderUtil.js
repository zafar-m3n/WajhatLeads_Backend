const { Op } = require("sequelize");
const { toDay, dayEnd } = require("./dateUtil");

const MAX_NOTE_LENGTH = 255;
const MAX_DAYS_AHEAD = 730;

// Checks { at, note } from a request. Returns { error } or { fields } to put on the lead.
const parseReminder = (reminder, lead) => {
  // Nobody would be told when it is due.
  if (!lead.assignee_id) return { error: "Give this lead to someone before setting a reminder" };

  const at = new Date(reminder?.at ?? NaN);
  if (Number.isNaN(at.getTime())) return { error: "Choose a valid date and time for the reminder" };
  at.setMilliseconds(0); // the database keeps whole seconds
  if (at.getTime() <= Date.now()) return { error: "The reminder must be in the future" };
  if (at.getTime() > Date.now() + MAX_DAYS_AHEAD * 24 * 60 * 60 * 1000) {
    return { error: "The reminder can be at most 2 years ahead" };
  }

  const note = String(reminder.note ?? "").trim();
  if (note.length > MAX_NOTE_LENGTH) {
    return { error: `The reminder note can have at most ${MAX_NOTE_LENGTH} characters` };
  }

  return { fields: { remind_at: at, reminder_note: note || null } };
};

// The remind_at condition for each group of reminders, or undefined for an unknown one
const reminderRange = (group) => {
  const now = new Date();
  const endOfToday = dayEnd(toDay(now));

  return {
    overdue: { [Op.lte]: now },
    today: { [Op.gt]: now, [Op.lte]: endOfToday },
    until_today: { [Op.lte]: endOfToday },
    upcoming: { [Op.gt]: endOfToday },
  }[group];
};

module.exports = { parseReminder, reminderRange };
