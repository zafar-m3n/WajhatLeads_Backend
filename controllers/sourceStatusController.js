const { Op, fn, col, where } = require("sequelize");
const { Lead, LeadSource, LeadStatus } = require("../models");
const { resSuccess, resError } = require("../utils/responseUtil");
const { parsePaging } = require("../utils/pagingUtil");

// Reports and imports look these statuses up by their value.
const PROTECTED_STATUSES = ["new", "customer"];

// ---------- helpers ----------
const toSnakeValue = (label) => {
  if (!label) return null;
  return String(label)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40); // keep within model limit
};

const buildSearchWhere = (q) => {
  if (!q || !String(q).trim()) return {};
  const needle = String(q).trim().toLowerCase();
  return {
    [Op.or]: [
      where(fn("LOWER", col("label")), { [Op.like]: `%${needle}%` }),
      where(fn("LOWER", col("value")), { [Op.like]: `%${needle}%` }),
    ],
  };
};

const buildSort = (req, allowed = ["label", "value", "id"]) => {
  const sortBy = (req.query.sortBy || "label").toString();
  const dir = (req.query.sortDir || "asc").toString().toUpperCase() === "DESC" ? "DESC" : "ASC";
  return [allowed.includes(sortBy) ? [sortBy, dir] : ["label", "ASC"], ["id", "ASC"]];
};

// ==========================
// Lead Sources CRUD
// ==========================

/**
 * GET /api/v1/admin/lead-sources
 * Query: q?, page?, limit?, sortBy? (label|value|id), sortDir? (asc|desc)
 */
const listLeadSources = async (req, res) => {
  try {
    const { page, limit, offset } = parsePaging(req.query);
    const whereClause = buildSearchWhere(req.query.q);
    const order = buildSort(req, ["label", "value", "id"]);

    const { rows, count } = await LeadSource.findAndCountAll({
      where: whereClause,
      order,
      offset,
      limit,
    });

    return resSuccess(res, { items: rows, page, pages: Math.ceil(count / limit), total: count });
  } catch (err) {
    console.error("listLeadSources error:", err);
    return resError(res, "Failed to list lead sources.", 500);
  }
};

/**
 * GET /api/v1/admin/lead-sources/:id
 */
const getLeadSource = async (req, res) => {
  try {
    const item = await LeadSource.findByPk(req.params.id);
    if (!item) return resError(res, "Lead source not found.", 404);
    return resSuccess(res, item);
  } catch (err) {
    console.error("getLeadSource error:", err);
    return resError(res, "Failed to fetch lead source.", 500);
  }
};

/**
 * POST /api/v1/admin/lead-sources
 * Body: { label }
 * - value is generated from label
 */
const createLeadSource = async (req, res) => {
  try {
    const label = req.body?.label ? String(req.body.label).trim() : "";
    if (!label) return resError(res, "Label is required.", 400);

    const value = toSnakeValue(label);
    if (!value) return resError(res, "Invalid label.", 400);

    // uniqueness by value
    const existing = await LeadSource.findOne({ where: { value } });
    if (existing) {
      return resError(res, "Lead source already exists.", 409);
    }

    const created = await LeadSource.create({ label: label.slice(0, 80), value });
    return resSuccess(res, created, 201);
  } catch (err) {
    console.error("createLeadSource error:", err);
    return resError(res, "Failed to create lead source.", 500);
  }
};

/**
 * PUT /api/v1/admin/lead-sources/:id
 * Body: { label }
 * - value is regenerated from label
 */
const updateLeadSource = async (req, res) => {
  try {
    const id = req.params.id;
    const item = await LeadSource.findByPk(id);
    if (!item) return resError(res, "Lead source not found.", 404);

    const label = req.body?.label ? String(req.body.label).trim() : "";
    if (!label) return resError(res, "Label is required.", 400);

    const value = toSnakeValue(label);
    if (!value) return resError(res, "Invalid label.", 400);

    // check unique against others
    const conflict = await LeadSource.findOne({
      where: { value, id: { [Op.ne]: id } },
      attributes: ["id"],
    });
    if (conflict) {
      return resError(res, "Another lead source with this label/value exists.", 409);
    }

    item.label = label.slice(0, 80);
    item.value = value;
    await item.save();

    return resSuccess(res, item);
  } catch (err) {
    console.error("updateLeadSource error:", err);
    return resError(res, "Failed to update lead source.", 500);
  }
};

/**
 * DELETE /api/v1/admin/lead-sources/:id
 * - Blocks delete if any Lead uses this source (409)
 */
const deleteLeadSource = async (req, res) => {
  try {
    const id = req.params.id;
    const item = await LeadSource.findByPk(id);
    if (!item) return resError(res, "Lead source not found.", 404);

    const inUse = await Lead.count({ where: { source_id: id } });
    if (inUse > 0) {
      return resError(res, "Cannot delete: lead source is in use by existing leads.", 409, { in_use_count: inUse });
    }

    await item.destroy();
    return resSuccess(res, { message: "Lead source deleted." });
  } catch (err) {
    console.error("deleteLeadSource error:", err);
    return resError(res, "Failed to delete lead source.", 500);
  }
};

// ==========================
// Lead Statuses CRUD
// ==========================

/**
 * GET /api/v1/admin/lead-statuses
 * Query: q?, page?, limit?, sortBy? (label|value|id), sortDir? (asc|desc)
 */
const listLeadStatuses = async (req, res) => {
  try {
    const { page, limit, offset } = parsePaging(req.query);
    const whereClause = buildSearchWhere(req.query.q);
    const order = buildSort(req, ["label", "value", "id"]);

    const { rows, count } = await LeadStatus.findAndCountAll({
      where: whereClause,
      order,
      offset,
      limit,
    });

    return resSuccess(res, { items: rows, page, pages: Math.ceil(count / limit), total: count });
  } catch (err) {
    console.error("listLeadStatuses error:", err);
    return resError(res, "Failed to list lead statuses.", 500);
  }
};

/**
 * GET /api/v1/admin/lead-statuses/:id
 */
const getLeadStatus = async (req, res) => {
  try {
    const item = await LeadStatus.findByPk(req.params.id);
    if (!item) return resError(res, "Lead status not found.", 404);
    return resSuccess(res, item);
  } catch (err) {
    console.error("getLeadStatus error:", err);
    return resError(res, "Failed to fetch lead status.", 500);
  }
};

/**
 * POST /api/v1/admin/lead-statuses
 * Body: { label }
 * - value is generated from label
 */
const createLeadStatus = async (req, res) => {
  try {
    const label = req.body?.label ? String(req.body.label).trim() : "";
    if (!label) return resError(res, "Label is required.", 400);

    const value = toSnakeValue(label);
    if (!value) return resError(res, "Invalid label.", 400);

    // A renamed status keeps its value, so it can clash with a label nobody sees any more.
    const existing = await LeadStatus.findOne({ where: { [Op.or]: [{ value }, { label }] } });
    if (existing) {
      return resError(res, `This lead status already exists as "${existing.label}".`, 409);
    }

    const created = await LeadStatus.create({ label: label.slice(0, 80), value });
    return resSuccess(res, created, 201);
  } catch (err) {
    console.error("createLeadStatus error:", err);
    return resError(res, "Failed to create lead status.", 500);
  }
};

/**
 * PUT /api/v1/admin/lead-statuses/:id
 * Body: { label }
 * - value stays the same, because reports and imports depend on it
 */
const updateLeadStatus = async (req, res) => {
  try {
    const id = req.params.id;
    const item = await LeadStatus.findByPk(id);
    if (!item) return resError(res, "Lead status not found.", 404);

    const label = req.body?.label ? String(req.body.label).trim() : "";
    if (!label) return resError(res, "Label is required.", 400);

    const value = toSnakeValue(label);
    if (!value) return resError(res, "Invalid label.", 400);

    // unique against others
    const conflict = await LeadStatus.findOne({
      where: { [Op.or]: [{ value }, { label }], id: { [Op.ne]: item.id } },
      attributes: ["id"],
    });
    if (conflict) {
      return resError(res, "Another lead status with this label/value exists.", 409);
    }

    item.label = label.slice(0, 80);
    await item.save();

    return resSuccess(res, item);
  } catch (err) {
    console.error("updateLeadStatus error:", err);
    return resError(res, "Failed to update lead status.", 500);
  }
};

/**
 * DELETE /api/v1/admin/lead-statuses/:id
 * - Blocks delete if any Lead uses this status (409)
 */
const deleteLeadStatus = async (req, res) => {
  try {
    const id = req.params.id;
    const item = await LeadStatus.findByPk(id);
    if (!item) return resError(res, "Lead status not found.", 404);
    if (PROTECTED_STATUSES.includes(item.value)) {
      return resError(res, `"${item.label}" is needed by the system. You can rename it instead.`, 409);
    }

    const inUse = await Lead.count({ where: { status_id: id } });
    if (inUse > 0) {
      return resError(res, "Cannot delete: lead status is in use by existing leads.", 409, { in_use_count: inUse });
    }

    await item.destroy();
    return resSuccess(res, { message: "Lead status deleted." });
  } catch (err) {
    console.error("deleteLeadStatus error:", err);
    return resError(res, "Failed to delete lead status.", 500);
  }
};

module.exports = {
  // sources
  listLeadSources,
  getLeadSource,
  createLeadSource,
  updateLeadSource,
  deleteLeadSource,
  // statuses
  listLeadStatuses,
  getLeadStatus,
  createLeadStatus,
  updateLeadStatus,
  deleteLeadStatus,
};
