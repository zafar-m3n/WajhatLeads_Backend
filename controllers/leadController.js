const { col, Op, UniqueConstraintError } = require("sequelize");
const validator = require("validator");
const { Lead, LeadStatus, LeadSource, User, Role, LeadNote } = require("../models");
const { sequelize } = require("../config/database");
const { resSuccess, resError } = require("../utils/responseUtil");
const { normalizeEmail, normalizePhone, assignLeads, syncSales } = require("../utils/leadUtil");
const { UNASSIGNED_LEADS, getVisibleUserIds, canAccessLead, findAssignableUsers } = require("../utils/accessUtil");
const { dayStart, dayEnd } = require("../utils/dateUtil");
const { parsePaging } = require("../utils/pagingUtil");
const { parseReminder, reminderRange } = require("../utils/reminderUtil");

const SORT_FIELDS = [
  "first_name",
  "last_name",
  "email",
  "company",
  "created_at",
  "updated_at",
  "assigned_at",
  "remind_at",
];
const MAX_DUE_REMINDERS = 50;
const DUPLICATE_LEAD_MESSAGE = "Lead with same email or phone already exists";

const findDuplicateLead = async ({ email, phone, ignoreId = null }) => {
  const matches = [];
  if (email) matches.push({ email });
  if (phone) matches.push({ phone });
  if (matches.length === 0) return null;

  return Lead.findOne({
    where: { [Op.or]: matches, ...(ignoreId && { id: { [Op.ne]: ignoreId } }) },
    attributes: ["id"],
  });
};

const createLead = async (req, res) => {
  try {
    const { first_name, last_name, company, country, status_id, source_id, notes } = req.body;
    const email = normalizeEmail(req.body.email);
    const phone = normalizePhone(req.body.phone);

    if (!status_id) return resError(res, "status_id is required", 400);
    if (email && !validator.isEmail(email)) return resError(res, "Invalid email format", 400);
    if (await findDuplicateLead({ email, phone })) return resError(res, DUPLICATE_LEAD_MESSAGE, 409);

    const lead = await sequelize.transaction(async (t) => {
      const created = await Lead.create(
        {
          first_name,
          last_name,
          company,
          email,
          phone,
          country,
          status_id,
          source_id,
          created_by: req.user.id,
        },
        { transaction: t },
      );

      await assignLeads({
        leadIds: [created.id],
        assigneeId: req.user.id,
        assignedBy: req.user.id,
        transaction: t,
      });
      await syncSales({ leadIds: [created.id], transaction: t });

      if (typeof notes === "string" && notes.trim().length > 0) {
        const note = await LeadNote.create(
          { lead_id: created.id, author_id: req.user.id, body: notes.trim() },
          { transaction: t },
        );

        await created.update({ updated_at: note.created_at }, { transaction: t });
      }

      return created.reload({ transaction: t });
    });

    return resSuccess(res, lead, 201);
  } catch (err) {
    if (err instanceof UniqueConstraintError) return resError(res, DUPLICATE_LEAD_MESSAGE, 409);
    console.error("CreateLead Error:", err);
    return resError(res, "Internal server error", 500);
  }
};

const getLeads = async (req, res) => {
  try {
    const {
      status_ids,
      source_ids,
      assignee_ids,
      orderBy,
      orderDir,
      search,
      assigned_from,
      assigned_to,
      reminder,
    } = req.query;

    const where = {};

    if (status_ids) {
      const ids = status_ids
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .map(Number)
        .filter(Boolean);

      if (ids.length > 0) {
        where.status_id = { [Op.in]: ids };
      }
    }

    if (source_ids) {
      const ids = source_ids
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .map(Number)
        .filter(Boolean);

      if (ids.length > 0) {
        where.source_id = { [Op.in]: ids };
      }
    }

    if (search) {
      const orClauses = [
        { first_name: { [Op.like]: `%${search}%` } },
        { last_name: { [Op.like]: `%${search}%` } },
        { email: { [Op.like]: `%${search}%` } },
      ];

      // Phones are stored as digits, so "+971 50 123" must be searched as "97150123".
      if (/^[\d\s()+.-]*\d[\d\s()+.-]*$/.test(search)) {
        orClauses.push({ phone: { [Op.like]: `%${String(search).replace(/\D+/g, "")}%` } });
      }

      where[Op.or] = orClauses;
    }

    const assignedFrom = dayStart(assigned_from);
    const assignedTo = dayEnd(assigned_to);

    const assigneeIds = String(assignee_ids || "")
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean);

    // The id comes last, so leads with equal values keep their place between pages.
    const order = [["id", "ASC"]];
    if (SORT_FIELDS.includes(orderBy)) order.unshift([orderBy, orderDir === "DESC" ? "DESC" : "ASC"]);

    const { page, limit, offset } = parsePaging(req.query);

    // The filter can only narrow what the user may see, never widen it.
    const visibleUserIds = await getVisibleUserIds(req.user);
    if (visibleUserIds) where[Op.and] = [{ assignee_id: visibleUserIds }];

    if (assigneeIds.length > 0) {
      const wanted = [{ assignee_id: assigneeIds.map(Number).filter(Boolean) }];
      if (assigneeIds.includes("unassigned")) wanted.push(UNASSIGNED_LEADS);
      where[Op.and] = [...(where[Op.and] || []), { [Op.or]: wanted }];
    }

    if (assignedFrom || assignedTo) {
      where.assigned_at = {
        ...(assignedFrom && { [Op.gte]: assignedFrom }),
        ...(assignedTo && { [Op.lte]: assignedTo }),
      };
    }

    const remindAt = reminderRange(reminder);
    if (remindAt) where.remind_at = remindAt;

    const { count, rows: leads } = await Lead.findAndCountAll({
      where,
      include: [
        { model: LeadStatus, attributes: ["id", "value", "label"] },
        { model: LeadSource, attributes: ["id", "value", "label"] },
        { model: User, as: "creator", attributes: ["id", "full_name", "email"] },
        { model: User, as: "updater", attributes: ["id", "full_name", "email"] },
        {
          model: User,
          as: "assignee",
          attributes: ["id", "full_name", "email", "role_id"],
          include: [{ model: Role, attributes: [] }],
        },
      ],
      distinct: true,
      col: "id",
      order,
      limit,
      offset,
    });

    return resSuccess(res, {
      leads,
      pagination: {
        total: count,
        page,
        limit,
        totalPages: Math.ceil(count / limit),
      },
    });
  } catch (err) {
    console.error("GetLeads Error:", err);
    return resError(res, "Internal server error", 500);
  }
};

const getLeadById = async (req, res) => {
  try {
    const { id } = req.params;

    const lead = await Lead.findByPk(id, {
      include: [
        { model: LeadStatus, attributes: ["id", "value", "label"] },
        { model: LeadSource, attributes: ["id", "value", "label"] },
        { model: User, as: "creator", attributes: ["id", "full_name", "email"] },
        { model: User, as: "updater", attributes: ["id", "full_name", "email"] },
        { model: User, as: "assignee", attributes: ["id", "full_name", "email"] },
        {
          model: LeadNote,
          as: "notes",
          required: false,
          separate: true,
          include: [{ model: User, as: "author", attributes: ["id", "full_name", "email"] }],
          order: [["created_at", "DESC"]],
        },
      ],
    });

    if (!lead || !(await canAccessLead(req.user, lead))) return resError(res, "Lead not found", 404);
    return resSuccess(res, lead);
  } catch (err) {
    console.error("GetLeadById Error:", err);
    return resError(res, "Internal server error", 500);
  }
};

const updateLead = async (req, res) => {
  try {
    const { id } = req.params;

    const lead = await Lead.findByPk(id);
    if (!lead || !(await canAccessLead(req.user, lead))) return resError(res, "Lead not found", 404);

    const { first_name, last_name, company, country, status_id, source_id, notes, note_datetime } = req.body;
    const { completes_reminder, reminder } = req.body;
    const email = req.body.email === undefined ? undefined : normalizeEmail(req.body.email);
    const phone = req.body.phone === undefined ? undefined : normalizePhone(req.body.phone);

    if (email && !validator.isEmail(email)) return resError(res, "Invalid email format", 400);
    if (await findDuplicateLead({ email, phone, ignoreId: lead.id })) {
      return resError(res, DUPLICATE_LEAD_MESSAGE, 409);
    }

    if (first_name !== undefined) lead.first_name = first_name;
    if (last_name !== undefined) lead.last_name = last_name;
    if (company !== undefined) lead.company = company;
    if (email !== undefined) lead.email = email;
    if (phone !== undefined) lead.phone = phone;
    if (country !== undefined) lead.country = country;
    if (status_id !== undefined) lead.status_id = status_id;
    if (source_id !== undefined) lead.source_id = source_id;

    let parsedNoteDateTime = null;

    if (note_datetime !== undefined && note_datetime !== null && String(note_datetime).trim() !== "") {
      parsedNoteDateTime = new Date(note_datetime);

      if (isNaN(parsedNoteDateTime.getTime())) return resError(res, "Invalid note date/time", 400);
      if (parsedNoteDateTime.getTime() > Date.now()) {
        return resError(res, "Note date/time cannot be in the future", 400);
      }
    }

    // "completes_reminder" is the time of the reminder this note answers.
    if (completes_reminder) {
      if (typeof notes !== "string" || !notes.trim()) return resError(res, "Write what happened first", 400);
      if (lead.remind_at?.getTime() !== new Date(completes_reminder).getTime()) {
        return resError(res, "This reminder was changed or already done", 409);
      }
      lead.set({ remind_at: null, reminder_note: null });
    }

    if (reminder) {
      const { error, fields } = parseReminder(reminder, lead);
      if (error) return resError(res, error, 400);
      lead.set(fields);
    }

    lead.updated_by = req.user.id;

    await sequelize.transaction(async (t) => {
      await lead.save({ transaction: t });
      await syncSales({ leadIds: [lead.id], transaction: t });

      if (typeof notes === "string" && notes.trim().length > 0) {
        const notePayload = {
          lead_id: lead.id,
          author_id: req.user.id,
          body: notes.trim(),
        };

        if (parsedNoteDateTime) {
          notePayload.created_at = parsedNoteDateTime;
        }

        const note = await LeadNote.create(notePayload, { transaction: t });

        await lead.update({ updated_at: note.created_at }, { transaction: t });
      }
    });

    return resSuccess(res, lead);
  } catch (err) {
    if (err instanceof UniqueConstraintError) return resError(res, DUPLICATE_LEAD_MESSAGE, 409);
    console.error("UpdateLead Error:", err);
    return resError(res, "Internal server error", 500);
  }
};

const deleteLead = async (req, res) => {
  try {
    const { id } = req.params;

    const lead = await Lead.findByPk(id);
    if (!lead || !(await canAccessLead(req.user, lead))) return resError(res, "Lead not found", 404);

    await lead.destroy();
    return resSuccess(res, { message: "Lead deleted successfully" });
  } catch (err) {
    console.error("DeleteLead Error:", err);
    return resError(res, "Internal server error", 500);
  }
};

const assignLead = async (req, res) => {
  try {
    const { id } = req.params;
    const { assignee_id } = req.body;

    const lead = await Lead.findByPk(id);
    if (!lead || !(await canAccessLead(req.user, lead))) return resError(res, "Lead not found", 404);

    const user = (await findAssignableUsers(req.user)).find((u) => u.id === Number(assignee_id));
    if (!user) return resError(res, "This person is deactivated or outside your team", 403);

    const [assignment] = await sequelize.transaction((t) =>
      assignLeads({ leadIds: [lead.id], assigneeId: user.id, assignedBy: req.user.id, transaction: t }),
    );

    return resSuccess(res, assignment, 201);
  } catch (err) {
    console.error("AssignLead Error:", err);
    return resError(res, "Internal server error", 500);
  }
};

const updateLeadNote = async (req, res) => {
  const t = await sequelize.transaction();
  try {
    const { leadId, noteId } = req.params;
    const { body } = req.body;

    if (typeof body !== "string" || body.trim().length === 0) {
      await t.rollback();
      return resError(res, "Note body is required", 400);
    }

    const lead = await Lead.findByPk(leadId, { transaction: t });
    if (!lead || !(await canAccessLead(req.user, lead, t))) {
      await t.rollback();
      return resError(res, "Lead not found", 404);
    }

    const note = await LeadNote.findOne({
      where: { id: noteId, lead_id: lead.id },
      transaction: t,
    });

    if (!note) {
      await t.rollback();
      return resError(res, "Note not found", 404);
    }

    if (req.user.role === "sales_rep" && note.author_id !== req.user.id) {
      await t.rollback();
      return resError(res, "You can only edit your own notes", 403);
    }

    note.body = body.trim();
    await note.save({ transaction: t });

    await lead.update({ updated_at: new Date() }, { transaction: t });

    await t.commit();
    return resSuccess(res, note);
  } catch (err) {
    console.error("UpdateLeadNote Error:", err);
    try {
      await t.rollback();
    } catch (_) {}
    return resError(res, "Internal server error", 500);
  }
};

const deleteLeadNote = async (req, res) => {
  try {
    const { leadId, noteId } = req.params;

    const lead = await Lead.findByPk(leadId);
    if (!lead || !(await canAccessLead(req.user, lead))) return resError(res, "Lead not found", 404);

    const note = await LeadNote.findOne({
      where: { id: noteId, lead_id: lead.id },
    });

    if (!note) {
      return resError(res, "Note not found.", 404);
    }

    await note.destroy();
    return resSuccess(res, { message: "Note deleted successfully." });
  } catch (err) {
    console.error("DeleteLeadNote Error:", err);
    return resError(res, "Internal server error", 500);
  }
};

// A planned call is not a call yet, so changing a reminder leaves updated_at (the last contact) alone.
const saveReminder = (lead, fields) =>
  Lead.update({ ...fields, updated_at: col("updated_at") }, { where: { id: lead.id } });

const setReminder = async (req, res) => {
  try {
    const lead = await Lead.findByPk(req.params.id);
    if (!lead || !(await canAccessLead(req.user, lead))) return resError(res, "Lead not found", 404);

    const { error, fields } = parseReminder(req.body, lead);
    if (error) return resError(res, error, 400);

    await saveReminder(lead, fields);
    return resSuccess(res, fields);
  } catch (err) {
    console.error("SetReminder Error:", err);
    return resError(res, "Internal server error", 500);
  }
};

const removeReminder = async (req, res) => {
  try {
    const lead = await Lead.findByPk(req.params.id);
    if (!lead || !(await canAccessLead(req.user, lead))) return resError(res, "Lead not found", 404);

    // Otherwise removing it would be a way around writing what happened.
    if (lead.remind_at && lead.remind_at.getTime() <= Date.now()) {
      return resError(res, "This reminder is due. Mark it as done with a note, or snooze it.", 400);
    }

    await saveReminder(lead, { remind_at: null, reminder_note: null });
    return resSuccess(res, { message: "Reminder removed" });
  } catch (err) {
    console.error("RemoveReminder Error:", err);
    return resError(res, "Internal server error", 500);
  }
};

// What the open CRM asks every minute: the user's own due reminders, and how many more there are today.
const getMyReminders = async (req, res) => {
  try {
    const mine = (group) => ({ assignee_id: req.user.id, remind_at: reminderRange(group) });

    const [{ count: overdue, rows: due }, today] = await Promise.all([
      Lead.findAndCountAll({
        where: mine("overdue"),
        attributes: ["id", "first_name", "last_name", "phone", "remind_at", "reminder_note"],
        order: [
          ["remind_at", "ASC"],
          ["id", "ASC"],
        ],
        limit: MAX_DUE_REMINDERS,
      }),
      Lead.count({ where: mine("today") }),
    ]);

    return resSuccess(res, { due, overdue, today });
  } catch (err) {
    console.error("GetMyReminders Error:", err);
    return resError(res, "Internal server error", 500);
  }
};

module.exports = {
  createLead,
  getLeads,
  getLeadById,
  updateLead,
  deleteLead,
  assignLead,
  updateLeadNote,
  deleteLeadNote,
  setReminder,
  removeReminder,
  getMyReminders,
};
