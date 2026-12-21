const { Op } = require("sequelize");
const { Lead, LeadAssignment, LeadSource, LeadStatus } = require("../models");
const { sequelize } = require("../config/database");
const { resSuccess, resError } = require("../utils/responseUtil");
const { assignLeads, syncSales } = require("../utils/leadUtil");
const { canAccessLeads, findAssignableUsers } = require("../utils/accessUtil");

const OUTSIDE_TEAM_MESSAGE = "Some of these leads are outside your team. Nothing was changed.";

// --- Controllers -----------------------------------------------------------

/**
 * POST /api/v1/leads/bulk-assign
 * Body: { lead_ids: number[], assignee_id: number, overwrite?: boolean }
 * Rules:
 *  - admin  -> assignee can be any active user
 *  - manager-> assignee must be sales_rep AND within manager's teams
 * Effect:
 *  - set the assignee on each lead and add a row to lead_assignments
 *  - if overwrite=false, skip leads whose latest assignee is someone else
 */
const bulkAssign = async (req, res) => {
  try {
    const { lead_ids = [], assignee_id, overwrite = false, status_id } = req.body || {};
    const actorId = req.user?.id;

    if (!Array.isArray(lead_ids) || !lead_ids.length) {
      return resError(res, "lead_ids[] is required.", 400);
    }
    if (!assignee_id) return resError(res, "assignee_id is required.", 400);

    // Optional: validate status if provided
    if (status_id !== undefined && status_id !== null) {
      const status = await LeadStatus.findByPk(status_id);
      if (!status) return resError(res, "Target status not found.", 404);
    }

    const assignee = (await findAssignableUsers(req.user, { bulk: true })).find((u) => u.id === Number(assignee_id));
    if (!assignee) return resError(res, "This person is deactivated or outside your team", 403);

    // Validate that requested leads exist
    const leads = await Lead.findAll({
      where: { id: { [Op.in]: lead_ids } },
      attributes: ["id", "assignee_id"],
    });
    if (!(await canAccessLeads(req.user, leads))) return resError(res, OUTSIDE_TEAM_MESSAGE, 403);

    const foundIds = new Set(leads.map((l) => l.id));
    const missing = lead_ids.filter((id) => !foundIds.has(id));

    const idsToAssign = [];
    const skipped = []; // { id, reason }

    for (const { id, assignee_id: current } of leads) {
      // If overwrite=false and a different assignee exists, skip
      if (!overwrite && current && current !== assignee.id) {
        skipped.push({ id, reason: "already_assigned" });
        continue;
      }
      // If overwrite=false and already assigned to target, skip (no-op)
      if (!overwrite && current === assignee.id) {
        skipped.push({ id, reason: "already_assigned_to_target" });
        continue;
      }

      idsToAssign.push(id);
    }

    let statusUpdated = 0;

    if (idsToAssign.length) {
      await sequelize.transaction(async (t) => {
        await assignLeads({
          leadIds: idsToAssign,
          assigneeId: assignee.id,
          assignedBy: actorId,
          transaction: t,
        });

        // Optional: update status for exactly those leads we just assigned
        if (status_id !== undefined && status_id !== null) {
          const [count] = await Lead.update(
            { status_id, updated_by: actorId },
            { where: { id: { [Op.in]: idsToAssign } }, transaction: t }
          );
          await syncSales({ leadIds: idsToAssign, transaction: t });
          statusUpdated = count;
        }
      });
    }

    return resSuccess(res, {
      total_requested: lead_ids.length,
      updated: idsToAssign.length,
      status_updated: statusUpdated, // how many had status changed
      skipped,
      missing,
      assignee_id,
      overwrite: !!overwrite,
      ...(status_id !== undefined ? { status_id } : {}),
    });
  } catch (err) {
    console.error("BulkAssign Error:", err);
    return resError(res, "Bulk assign failed.", 500);
  }
};

/**
 * GET /api/v1/leads/assignable-targets
 * Return only valid targets for the actor:
 *  - admin: active users
 *  - manager: active sales reps in any of their managed teams
 */
const getAssignableTargets = async (req, res) => {
  try {
    const targets = await findAssignableUsers(req.user, { bulk: true });
    return resSuccess(res, { role: req.user.role, targets });
  } catch (err) {
    console.error("getAssignableTargets Error:", err);
    return resError(res, "Failed to load assignable targets.", 500);
  }
};

/**
 * DELETE /api/v1/leads/bulk-delete
 * Body: { lead_ids: number[] }
 *
 * Rules:
 *  - admin  -> may delete any of the provided leads
 *  - manager-> only leads held by them or their team
 *  - sales_rep -> forbidden
 *
 * Effect:
 *  - Hard delete leads and their LeadAssignments (no schema change).
 *  - Returns: { requested, deleted, missing }
 */
const bulkDeleteLeads = async (req, res) => {
  const t = await sequelize.transaction();
  try {
    const { lead_ids = [] } = req.body || {};
    const actorRole = req.user?.role; // "admin" | "manager" | "sales_rep"

    if (!Array.isArray(lead_ids) || lead_ids.length === 0) {
      await t.rollback();
      return resError(res, "lead_ids[] is required.", 400);
    }

    if (actorRole === "sales_rep") {
      await t.rollback();
      return resError(res, "Forbidden.", 403);
    }

    // 1) Load the leads that exist
    const leads = await Lead.findAll({
      where: { id: { [Op.in]: lead_ids } },
      attributes: ["id", "assignee_id"],
      transaction: t,
    });
    if (!(await canAccessLeads(req.user, leads, t))) {
      await t.rollback();
      return resError(res, OUTSIDE_TEAM_MESSAGE, 403);
    }

    const foundIds = new Set(leads.map((l) => l.id));
    const missing = lead_ids.filter((id) => !foundIds.has(id));

    if (foundIds.size === 0) {
      await t.rollback();
      return resSuccess(res, {
        requested: lead_ids.length,
        deleted: 0,
        missing,
      });
    }

    const idsToDelete = [...foundIds];

    // 2) Hard-delete: remove assignments, then leads
    //    If you have ON DELETE CASCADE on lead_assignments.lead_id, you can omit the first destroy.
    await LeadAssignment.destroy({
      where: { lead_id: { [Op.in]: idsToDelete } },
      transaction: t,
    });

    const deletedCount = await Lead.destroy({
      where: { id: { [Op.in]: idsToDelete } },
      transaction: t,
    });

    await t.commit();

    return resSuccess(res, {
      requested: lead_ids.length,
      deleted: deletedCount,
      missing,
    });
  } catch (err) {
    console.error("BulkDeleteLeads Error:", err);
    try {
      await t.rollback();
    } catch (_) {}
    return resError(res, "Bulk delete failed.", 500);
  }
};

const bulkUpdateStatus = async (req, res) => {
  const t = await sequelize.transaction();
  try {
    const { lead_ids = [], status_id } = req.body || {};
    const actorId = req.user?.id;

    if (!Array.isArray(lead_ids) || lead_ids.length === 0) {
      await t.rollback();
      return resError(res, "lead_ids[] is required.", 400);
    }
    if (!status_id) {
      await t.rollback();
      return resError(res, "status_id is required.", 400);
    }

    // Validate FK target to give a clear message instead of a generic DB error
    const status = await LeadStatus.findByPk(status_id, { transaction: t });
    if (!status) {
      await t.rollback();
      return resError(res, "Target status not found.", 404);
    }

    // Load existing leads
    const leads = await Lead.findAll({
      where: { id: { [Op.in]: lead_ids } },
      attributes: ["id", "assignee_id", "status_id"],
      transaction: t,
    });
    if (!(await canAccessLeads(req.user, leads, t))) {
      await t.rollback();
      return resError(res, OUTSIDE_TEAM_MESSAGE, 403);
    }

    const foundIds = new Set(leads.map((l) => l.id));
    const missing = lead_ids.filter((id) => !foundIds.has(id));

    // Partition into already_set vs to_update
    const byId = new Map(leads.map((l) => [l.id, l]));
    const skipped = [];
    const idsToUpdate = [];
    for (const id of foundIds) {
      const rec = byId.get(id);
      if (Number(rec.status_id) === Number(status_id)) {
        skipped.push({ id, reason: "already_set" });
      } else {
        idsToUpdate.push(id);
      }
    }

    // Apply update
    let updated = 0;
    if (idsToUpdate.length > 0) {
      const [count] = await Lead.update(
        { status_id, updated_by: actorId },
        { where: { id: { [Op.in]: idsToUpdate } }, transaction: t }
      );
      await syncSales({ leadIds: idsToUpdate, transaction: t });
      updated = count;
    }

    await t.commit();
    return resSuccess(res, {
      requested: lead_ids.length,
      updated,
      missing,
      skipped,
      status_id,
    });
  } catch (err) {
    console.error("bulkUpdateStatus Error:", err);
    try {
      await t.rollback();
    } catch {}
    return resError(res, "Bulk status update failed.", 500);
  }
};

const bulkUpdateSource = async (req, res) => {
  const t = await sequelize.transaction();
  try {
    const { lead_ids = [], source_id } = req.body || {};
    const actorId = req.user?.id;

    if (!Array.isArray(lead_ids) || lead_ids.length === 0) {
      await t.rollback();
      return resError(res, "lead_ids[] is required.", 400);
    }
    if (!source_id) {
      await t.rollback();
      return resError(res, "source_id is required.", 400);
    }

    // Validate FK target
    const source = await LeadSource.findByPk(source_id, { transaction: t });
    if (!source) {
      await t.rollback();
      return resError(res, "Target source not found.", 404);
    }

    // Load existing leads
    const leads = await Lead.findAll({
      where: { id: { [Op.in]: lead_ids } },
      attributes: ["id", "assignee_id", "source_id"],
      transaction: t,
    });
    if (!(await canAccessLeads(req.user, leads, t))) {
      await t.rollback();
      return resError(res, OUTSIDE_TEAM_MESSAGE, 403);
    }

    const foundIds = new Set(leads.map((l) => l.id));
    const missing = lead_ids.filter((id) => !foundIds.has(id));

    // Partition into already_set vs to_update
    const byId = new Map(leads.map((l) => [l.id, l]));
    const skipped = [];
    const idsToUpdate = [];
    for (const id of foundIds) {
      const rec = byId.get(id);
      if (Number(rec.source_id) === Number(source_id)) {
        skipped.push({ id, reason: "already_set" });
      } else {
        idsToUpdate.push(id);
      }
    }

    // Apply update
    let updated = 0;
    if (idsToUpdate.length > 0) {
      const [count] = await Lead.update(
        { source_id, updated_by: actorId },
        { where: { id: { [Op.in]: idsToUpdate } }, transaction: t }
      );
      updated = count;
    }

    await t.commit();
    return resSuccess(res, {
      requested: lead_ids.length,
      updated,
      missing,
      skipped,
      source_id,
    });
  } catch (err) {
    console.error("bulkUpdateSource Error:", err);
    try {
      await t.rollback();
    } catch {}
    return resError(res, "Bulk source update failed.", 500);
  }
};

// --------------------------------------------------------------------------

module.exports = {
  bulkAssign,
  getAssignableTargets,
  bulkDeleteLeads,
  bulkUpdateStatus,
  bulkUpdateSource,
};
