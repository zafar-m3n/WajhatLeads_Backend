const { Lead, LeadStatus, LeadSource, User, Role } = require("../models");
const { Op, fn, col, literal } = require("sequelize");
const { resSuccess, resError } = require("../utils/responseUtil");
const { UNASSIGNED_LEADS, getVisibleUserIds } = require("../utils/accessUtil");
const { UTC_OFFSET_HOURS, toDay, dayStart } = require("../utils/dateUtil");
const { clamp } = require("../utils/pagingUtil");
const { reminderRange } = require("../utils/reminderUtil");

const MAX_RECENT = 50;

// ==============================
// Shared helpers
// ==============================

/** Normalize breakdown so it returns ALL statuses with zeroes where missing */
const normalizeStatusBreakdown = (allStatuses, countedRows) => {
  const map = new Map();
  for (const r of countedRows) {
    const statusId = r.status_id ?? r["status_id"];
    map.set(String(statusId), Number(r.count || 0));
  }
  return allStatuses.map((s) => ({
    status_id: s.id,
    count: map.get(String(s.id)) || 0,
    LeadStatus: { id: s.id, value: s.value, label: s.label },
  }));
};

/** Normalize breakdown so it returns ALL sources with zeroes where missing */
const normalizeSourceBreakdown = (allSources, countedRows) => {
  const map = new Map();
  for (const r of countedRows) {
    const sourceId = r.source_id ?? r["source_id"];
    map.set(String(sourceId), Number(r.count || 0));
  }
  return allSources.map((s) => ({
    source_id: s.id,
    count: map.get(String(s.id)) || 0,
    LeadSource: { id: s.id, value: s.value, label: s.label },
  }));
};

/** The leads a user holds now, latest assigned first */
const findRecentAssignments = async (userId, limit) => {
  const leads = await Lead.findAll({
    attributes: ["id", "first_name", "last_name", "email", "company", "created_at", "updated_at", "assigned_at"],
    where: { assignee_id: userId },
    include: [
      { model: LeadStatus, attributes: ["id", "value", "label"] },
      { model: LeadSource, attributes: ["id", "value", "label"] },
    ],
    order: [
      ["assigned_at", "DESC"],
      ["id", "DESC"],
    ],
    limit,
  });

  return leads.map((lead) => ({
    id: lead.id,
    lead_id: lead.id,
    assignee_id: userId,
    assigned_at: lead.assigned_at,
    Lead: lead,
  }));
};

// ==============================
// Role-specific summaries
// ==============================

/**
 * GET /api/v1/dashboard/summary/admin?recentLimit=5
 */
const getAdminSummary = async (req, res) => {
  try {
    const recentLimit = clamp(req.query.recentLimit, MAX_RECENT, 10);

    // Fetch master lists (for zero-filling)
    const [allStatuses, allSources] = await Promise.all([
      LeadStatus.findAll({ attributes: ["id", "value", "label"], order: [["id", "ASC"]] }),
      LeadSource.findAll({ attributes: ["id", "value", "label"], order: [["id", "ASC"]] }),
    ]);

    const totalLeads = await Lead.count();

    const unassignedLeads = await Lead.count({
      where: UNASSIGNED_LEADS,
      include: [{ model: User, as: "assignee", attributes: [], include: [{ model: Role, attributes: [] }] }],
    });

    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
    const newThisWeek = await Lead.count({ where: { created_at: { [Op.gte]: sevenDaysAgo } } });

    const overdueReminders = await Lead.count({ where: { remind_at: reminderRange("overdue") } });

    const rawStatusRows = await Lead.findAll({
      attributes: ["status_id", [fn("COUNT", col("id")), "count"]],
      group: ["status_id"],
      raw: true,
    });
    const rawSourceRows = await Lead.findAll({
      attributes: ["source_id", [fn("COUNT", col("id")), "count"]],
      group: ["source_id"],
      raw: true,
    });

    const recentLeads = await Lead.findAll({
      attributes: ["id", "first_name", "last_name", "email", "company", "created_at"],
      include: [
        { model: LeadStatus, attributes: ["id", "value", "label"] },
        { model: LeadSource, attributes: ["id", "value", "label"] },
      ],
      order: [["created_at", "DESC"]],
      limit: recentLimit,
    });

    return resSuccess(res, {
      totalLeads,
      leadsByStatus: normalizeStatusBreakdown(allStatuses, rawStatusRows),
      leadsBySource: normalizeSourceBreakdown(allSources, rawSourceRows),
      recentLeads,
      unassignedLeads,
      newThisWeek,
      overdueReminders,
    });
  } catch (err) {
    console.error("Dashboard Admin Summary Error:", err);
    return resError(res, "Failed to fetch admin summary");
  }
};

/**
 * GET /api/v1/dashboard/summary/manager?recentLimit=5
 * Returns: { self_leads, team_leads, overdue_reminders, leads_by_status, leads_by_member, recent_team_leads }
 * NOTE: leads_by_member includes ALL team members (zero-filled).
 */
const getManagerSummary = async (req, res) => {
  try {
    const recentLimit = clamp(req.query.recentLimit, MAX_RECENT, 10);
    const manager_id = req.user.id;

    // Resolve manager scope (self + team members)
    const assignee_ids = await getVisibleUserIds(req.user);

    // Counts
    const [self_leads, team_leads, overdue_reminders, allStatuses, statusRows] = await Promise.all([
      Lead.count({ where: { assignee_id: manager_id } }),
      Lead.count({ where: { assignee_id: assignee_ids } }),
      Lead.count({ where: { assignee_id: assignee_ids, remind_at: reminderRange("overdue") } }),
      LeadStatus.findAll({ attributes: ["id", "value", "label"], order: [["id", "ASC"]] }),
      Lead.findAll({
        attributes: ["status_id", [fn("COUNT", col("id")), "count"]],
        where: { assignee_id: assignee_ids },
        group: ["status_id"],
        raw: true,
      }),
    ]);

    // ------- Leads by member (normalize to include ALL team members with 0s) -------
    // Fetch team users (display info)
    const teamUsers = await User.findAll({
      where: { id: { [Op.in]: assignee_ids } },
      attributes: ["id", "full_name", "email"],
      order: [["full_name", "ASC"]],
      raw: true,
    });

    const leadCountRows = await Lead.findAll({
      attributes: ["assignee_id", [fn("COUNT", col("id")), "count"]],
      where: { assignee_id: assignee_ids },
      group: ["assignee_id"],
      raw: true,
    });

    const countMap = new Map();
    for (const r of leadCountRows) {
      countMap.set(String(r.assignee_id), Number(r.count || 0));
    }

    const leads_by_member = teamUsers
      .map((u) => ({
        assignee_id: u.id,
        count: countMap.get(String(u.id)) || 0,
        assignee: { id: u.id, full_name: u.full_name, email: u.email },
      }))
      .sort((a, b) => {
        if (b.count !== a.count) return b.count - a.count;
        return (a.assignee.full_name || "").localeCompare(b.assignee.full_name || "");
      });

    // Recent team leads (by created_at) within current team scope
    const recent_team_leads = await Lead.findAll({
      attributes: ["id", "first_name", "last_name", "email", "company", "created_at"],
      where: { assignee_id: assignee_ids },
      include: [
        { model: LeadStatus, attributes: ["id", "value", "label"] },
        { model: LeadSource, attributes: ["id", "value", "label"] },
      ],
      order: [["created_at", "DESC"]],
      limit: recentLimit,
    });

    return resSuccess(res, {
      self_leads,
      team_leads,
      overdue_reminders,
      leads_by_status: normalizeStatusBreakdown(allStatuses, statusRows),
      leads_by_member,
      recent_team_leads,
    });
  } catch (err) {
    console.error("Dashboard Manager Summary Error:", err);
    return resError(res, "Failed to fetch manager summary");
  }
};

/**
 * GET /api/v1/dashboard/summary/sales_rep?recentLimit=8
 */
const getSalesRepSummary = async (req, res) => {
  try {
    const recentLimit = clamp(req.query.recentLimit, MAX_RECENT, 8);
    const userId = req.user.id;

    // Master lists (for zero-filling + metadata)
    const [allStatuses, allSources] = await Promise.all([
      LeadStatus.findAll({ attributes: ["id", "value", "label"], order: [["id", "ASC"]] }),
      LeadSource.findAll({ attributes: ["id", "value", "label"], order: [["id", "ASC"]] }),
    ]);

    // Find the numeric status_id for 'new' (case-insensitive)
    const newStatus = allStatuses.find((s) => String(s.value || "").toLowerCase() === "new");
    const newStatusId = newStatus?.id ?? null;

    // ---------- KPIs ----------
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

    // Total in my pipeline
    const assigned = await Lead.count({
      where: { assignee_id: userId },
    });

    // New this week (by created_at) in my pipeline
    const newThisWeek = await Lead.count({
      where: {
        assignee_id: userId,
        created_at: { [Op.gte]: sevenDaysAgo },
      },
    });

    // Inbox/New (status value == 'new') in my pipeline (use status_id to avoid joins/aliases)
    const inboxNew = newStatusId
      ? await Lead.count({
          where: {
            assignee_id: userId,
            status_id: newStatusId,
          },
        })
      : 0;

    // Avg age (days) of leads in my pipeline
    const avgAgeRow = await Lead.findOne({
      attributes: [[fn("AVG", literal("DATEDIFF(NOW(), created_at)")), "avg_days"]],
      where: { assignee_id: userId },
      raw: true,
    });
    const avgAgeDays = Number(avgAgeRow?.avg_days || 0);

    // ---------- Breakdown: by Status / by Source ----------
    const rawStatusRows = await Lead.findAll({
      attributes: ["status_id", [fn("COUNT", literal("*")), "count"]],
      where: { assignee_id: userId },
      group: ["status_id"],
      raw: true,
    });

    const rawSourceRows = await Lead.findAll({
      attributes: ["source_id", [fn("COUNT", literal("*")), "count"]],
      where: { assignee_id: userId },
      group: ["source_id"],
      raw: true,
    });

    // zero-fill + attach metadata
    const statusCountMap = new Map(rawStatusRows.map((r) => [String(r.status_id), Number(r.count || 0)]));
    const byStatus = allStatuses.map((s) => ({
      status_id: s.id,
      count: statusCountMap.get(String(s.id)) || 0,
      LeadStatus: { id: s.id, value: s.value, label: s.label },
    }));

    const sourceCountMap = new Map(
      rawSourceRows
        .filter((r) => r.source_id != null) // ignore NULL sources in breakdown
        .map((r) => [String(r.source_id), Number(r.count || 0)])
    );
    const bySource = allSources.map((s) => ({
      source_id: s.id,
      count: sourceCountMap.get(String(s.id)) || 0,
      LeadSource: { id: s.id, value: s.value, label: s.label },
    }));

    // ---------- Recent assigned to me ----------
    const recentAssigned = await findRecentAssignments(userId, recentLimit);

    // ---------- Recent updates in my pipeline ----------
    const recentUpdates = await Lead.findAll({
      attributes: ["id", "first_name", "last_name", "email", "company", "created_at", "updated_at"],
      where: { assignee_id: userId },
      include: [
        { model: LeadStatus, attributes: ["id", "value", "label"] },
        { model: LeadSource, attributes: ["id", "value", "label"] },
      ],
      order: [["updated_at", "DESC"]],
      limit: recentLimit,
    });

    // ---------- Daily intake (last 14 days) ----------
    const thirteenDaysAgo = new Date();
    thirteenDaysAgo.setDate(thirteenDaysAgo.getDate() - 13);
    const businessDay = literal(`DATE(created_at + INTERVAL ${UTC_OFFSET_HOURS} HOUR)`);

    const dailyRows = await Lead.findAll({
      attributes: [
        [businessDay, "day"],
        [fn("COUNT", literal("*")), "count"],
      ],
      where: {
        assignee_id: userId,
        created_at: { [Op.gte]: dayStart(toDay(thirteenDaysAgo)) },
      },
      group: [businessDay],
      order: [[businessDay, "ASC"]],
      raw: true,
    });

    const dailyIntakeLast14 = dailyRows.map((r) => ({
      day: r.day, // 'YYYY-MM-DD'
      count: Number(r.count || 0),
    }));

    return resSuccess(res, {
      totals: { assigned, newThisWeek, inboxNew, avgAgeDays },
      byStatus,
      bySource,
      recentAssigned,
      recentUpdates,
      dailyIntakeLast14,
    });
  } catch (err) {
    console.error("Dashboard Sales Rep Summary Error:", err);
    return resError(res, "Failed to fetch sales rep summary");
  }
};

// ==============================
// Assignments (self)
// ==============================

/**
 * GET /api/v1/dashboard/assignments
 * Returns the current user's assignments (latest first).
 */
const getMyAssignments = async (req, res) => {
  try {
    return resSuccess(res, await findRecentAssignments(req.user.id, 25));
  } catch (err) {
    console.error("Dashboard MyAssignments Error:", err);
    return resError(res, "Failed to fetch my assignments");
  }
};

module.exports = {
  // role-specific summaries
  getAdminSummary,
  getManagerSummary,
  getSalesRepSummary,

  // self assignments
  getMyAssignments,
};
