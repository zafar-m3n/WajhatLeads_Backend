const { Op, UniqueConstraintError } = require("sequelize");
const validator = require("validator");
const { Lead, LeadStatus, LeadSource, User, LeadAssignment, LeadNote } = require("../models");
const { sequelize } = require("../config/database");
const { resSuccess, resError } = require("../utils/responseUtil");
const { normalizeEmail, normalizePhone, assignLeads } = require("../utils/leadUtil");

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
    const { role, id: userId } = req.user;
    const {
      status_ids,
      source_ids,
      assignee_ids,
      orderBy,
      orderDir,
      search,
      page = 1,
      limit = 10,
      assigned_from,
      assigned_to,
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

    let assignedFrom = null;
    let assignedTo = null;

    if (assigned_from) {
      const d = new Date(assigned_from);
      if (!isNaN(d)) {
        assignedFrom = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0, 0));
      }
    }

    if (assigned_to) {
      const d = new Date(assigned_to);
      if (!isNaN(d)) {
        assignedTo = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 23, 59, 59, 999));
      }
    }

    const parsedAssigneeIds = assignee_ids
      ? assignee_ids
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
          .map(Number)
          .filter(Boolean)
      : [];

    let order = [["id", "ASC"]];
    if (orderBy) {
      const dir = (orderDir || "ASC").toUpperCase() === "DESC" ? "DESC" : "ASC";
      order = [[orderBy, dir]];
    }

    const pageNum = parseInt(page, 10);
    const pageLimit = parseInt(limit, 10);
    const offset = (pageNum - 1) * pageLimit;

    if (role === "sales_rep") {
      where.assignee_id = userId;
    } else if (parsedAssigneeIds.length > 0) {
      where.assignee_id = { [Op.in]: parsedAssigneeIds };
    }

    if (assignedFrom || assignedTo) {
      where.assigned_at = {
        ...(assignedFrom && { [Op.gte]: assignedFrom }),
        ...(assignedTo && { [Op.lte]: assignedTo }),
      };
    }

    const { count, rows: leads } = await Lead.findAndCountAll({
      where,
      include: [
        { model: LeadStatus, attributes: ["id", "value", "label"] },
        { model: LeadSource, attributes: ["id", "value", "label"] },
        { model: User, as: "creator", attributes: ["id", "full_name", "email"] },
        { model: User, as: "updater", attributes: ["id", "full_name", "email"] },
        { model: User, as: "assignee", attributes: ["id", "full_name", "email", "role_id"] },
      ],
      distinct: true,
      col: "id",
      order,
      limit: pageLimit,
      offset,
    });

    return resSuccess(res, {
      leads,
      pagination: {
        total: count,
        page: pageNum,
        limit: pageLimit,
        totalPages: Math.ceil(count / pageLimit),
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

    if (!lead) return resError(res, "Lead not found", 404);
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
    if (!lead) return resError(res, "Lead not found", 404);

    if (req.user.role === "sales_rep" && lead.assignee_id !== req.user.id) {
      return resError(res, "Sales rep can only update leads assigned to them", 403);
    }

    const { first_name, last_name, company, country, status_id, source_id, notes, note_datetime } = req.body;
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

    lead.updated_by = req.user.id;

    await sequelize.transaction(async (t) => {
      await lead.save({ transaction: t });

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
    if (!lead) return resError(res, "Lead not found", 404);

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
    if (!lead) return resError(res, "Lead not found", 404);

    const user = await User.findByPk(assignee_id);
    if (!user) return resError(res, "Assignee not found", 404);

    const [assignment] = await sequelize.transaction((t) =>
      assignLeads({ leadIds: [lead.id], assigneeId: user.id, assignedBy: req.user.id, transaction: t }),
    );

    return resSuccess(res, assignment, 201);
  } catch (err) {
    console.error("AssignLead Error:", err);
    return resError(res, "Internal server error", 500);
  }
};

const getLeadAssignments = async (req, res) => {
  try {
    const { id } = req.params;

    const lead = await Lead.findByPk(id);
    if (!lead) return resError(res, "Lead not found", 404);

    const assignments = await LeadAssignment.findAll({
      where: { lead_id: id },
      include: [
        { model: User, as: "assignee", attributes: ["id", "full_name", "email"] },
        { model: User, as: "assigner", attributes: ["id", "full_name", "email"] },
      ],
      order: [["assigned_at", "DESC"]],
    });

    return resSuccess(res, assignments);
  } catch (err) {
    console.error("GetLeadAssignments Error:", err);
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

    const note = await LeadNote.findOne({
      where: { id: noteId, lead_id: leadId },
      transaction: t,
    });

    if (!note) {
      await t.rollback();
      return resError(res, "Note not found", 404);
    }

    note.body = body.trim();
    await note.save({ transaction: t });

    const lead = await Lead.findByPk(leadId, { transaction: t });
    if (lead) {
      await lead.update({ updated_at: new Date() }, { transaction: t });
    }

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
    const { role } = req.user;

    if (role !== "admin" && role !== "manager") {
      return resError(res, "You are not authorized to delete notes.", 403);
    }

    const note = await LeadNote.findOne({
      where: { id: noteId, lead_id: leadId },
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

module.exports = {
  createLead,
  getLeads,
  getLeadById,
  updateLead,
  deleteLead,
  assignLead,
  getLeadAssignments,
  updateLeadNote,
  deleteLeadNote,
};
