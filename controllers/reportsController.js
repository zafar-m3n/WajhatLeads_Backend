const { Op, fn, col } = require("sequelize");
const { Lead, LeadStatus, LeadSource, LeadNote, User, Role } = require("../models");
const { resSuccess, resError } = require("../utils/responseUtil");
const { getVisibleUserIds } = require("../utils/accessUtil");
const { dayStart, dayEnd } = require("../utils/dateUtil");

const FIRST_YEAR = 2025;
const LAST_YEAR = 2035;
const REPORT_TYPES = {
  MONTHLY: "monthly",
  DAILY: "daily",
  CUSTOM_RANGE: "custom_range",
};

// =============================
// Helpers
// =============================

const monthNames = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const buildMonthlyRange = (year, month) => {
  if (!Number.isInteger(year) || year < FIRST_YEAR || year > LAST_YEAR) {
    throw new Error(`Year must be between ${FIRST_YEAR} and ${LAST_YEAR}`);
  }

  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error("Month must be between 1 and 12");
  }

  const yearMonth = `${year}-${String(month).padStart(2, "0")}`;
  const from_date = `${yearMonth}-01`;
  const to_date = `${yearMonth}-${new Date(Date.UTC(year, month, 0)).getUTCDate()}`;

  return {
    report_type: REPORT_TYPES.MONTHLY,
    year,
    month,
    date: null,
    from_date,
    to_date,
    start: dayStart(from_date),
    end: dayEnd(to_date),
    label: `${monthNames[month - 1]} ${year}`,
  };
};

const buildDailyRange = (dateStr) => {
  const start = dayStart(dateStr);
  const end = dayEnd(dateStr);

  if (!start || !end) {
    throw new Error("A valid date is required for daily reports");
  }

  return {
    report_type: REPORT_TYPES.DAILY,
    year: null,
    month: null,
    date: dateStr,
    from_date: dateStr,
    to_date: dateStr,
    start,
    end,
    label: dateStr,
  };
};

const buildCustomRange = (fromDateStr, toDateStr) => {
  const start = dayStart(fromDateStr);
  const end = dayEnd(toDateStr);

  if (!start || !end) {
    throw new Error("Valid from_date and to_date are required for custom range reports");
  }

  if (start > end) {
    throw new Error("from_date cannot be after to_date");
  }

  return {
    report_type: REPORT_TYPES.CUSTOM_RANGE,
    year: null,
    month: null,
    date: null,
    from_date: fromDateStr,
    to_date: toDateStr,
    start,
    end,
    label: `${fromDateStr} to ${toDateStr}`,
  };
};

function parseReportPeriod(req) {
  const reportType = String(req.query.report_type || "")
    .trim()
    .toLowerCase();

  if (!reportType) {
    throw new Error("report_type is required");
  }

  if (reportType === REPORT_TYPES.MONTHLY) {
    const year = parseInt(req.query.year, 10);
    const month = parseInt(req.query.month, 10);
    return buildMonthlyRange(year, month);
  }

  if (reportType === REPORT_TYPES.DAILY) {
    return buildDailyRange(req.query.date);
  }

  if (reportType === REPORT_TYPES.CUSTOM_RANGE) {
    return buildCustomRange(req.query.from_date, req.query.to_date);
  }

  throw new Error("report_type must be one of: monthly, daily, custom_range");
}

const SCOPE_TYPES = { admin: "all", manager: "team", sales_rep: "self" };

const duringPeriod = ({ start, end }) => ({ [Op.gte]: start, [Op.lte]: end });

// Reps with calls or sales in the period, so deactivating someone does not change a past report.
const findRepIdsWithActivity = async (period) => {
  const [callers, sellers] = await Promise.all([
    LeadNote.findAll({ attributes: ["author_id"], where: { created_at: duringPeriod(period) }, group: ["author_id"] }),
    Lead.findAll({ attributes: ["converted_by"], where: { converted_at: duringPeriod(period) }, group: ["converted_by"] }),
  ]);

  return [...callers.map((note) => note.author_id), ...sellers.map((lead) => lead.converted_by)].filter(Boolean);
};

const getAccessibleAgents = async (user, period) => {
  const visibleUserIds = await getVisibleUserIds(user);
  const agentWhere = { [Op.or]: [{ is_active: true }] };
  if (visibleUserIds) agentWhere.id = visibleUserIds;
  if (period) agentWhere[Op.or].push({ id: await findRepIdsWithActivity(period) });

  return User.findAll({
    where: agentWhere,
    include: [{ model: Role, attributes: [], where: { value: "sales_rep" } }],
    attributes: ["id", "full_name", "email"],
    order: [["full_name", "ASC"]],
  });
};

const resolveSelectedAgentIds = ({ req, accessibleAgents, role, userId }) => {
  const rawAgentId = req.query.agent_id;

  if (
    rawAgentId === undefined ||
    rawAgentId === null ||
    rawAgentId === "" ||
    String(rawAgentId).toLowerCase() === "all"
  ) {
    return accessibleAgents.map((agent) => agent.id);
  }

  const agentId = Number(rawAgentId);
  if (!Number.isInteger(agentId) || agentId <= 0) {
    throw new Error("agent_id must be a valid integer or 'all'");
  }

  const isAccessible = accessibleAgents.some((agent) => agent.id === agentId);

  if (!isAccessible) {
    if (role === "sales_rep" && agentId !== userId) {
      throw new Error("You can only view your own reports");
    }
    throw new Error("Selected agent is outside your allowed scope");
  }

  return [agentId];
};

const buildCallStatistics = async ({ agentUsers, notesWhere }) => {
  let callStatistics = {
    totalCalls: 0,
    byAgent: [],
  };

  let callCountsMap = new Map();

  if (!agentUsers.length) {
    return { callStatistics, callCountsMap };
  }

  const callStatsRows = await LeadNote.findAll({
    where: notesWhere,
    attributes: ["author_id", [fn("COUNT", col("LeadNote.id")), "call_count"]],
    group: ["author_id"],
    raw: true,
  });

  callCountsMap = new Map(callStatsRows.map((row) => [Number(row.author_id), Number(row.call_count || 0)]));

  const byAgent = agentUsers.map((user) => {
    const callCount = callCountsMap.get(user.id) || 0;

    return {
      user_id: user.id,
      full_name: user.full_name,
      email: user.email,
      call_count: callCount,
    };
  });

  const totalCalls = byAgent.reduce((sum, item) => sum + item.call_count, 0);

  callStatistics = {
    totalCalls,
    byAgent: byAgent.sort((a, b) => b.call_count - a.call_count || a.full_name.localeCompare(b.full_name)),
  };

  return { callStatistics, callCountsMap };
};

const buildCallsBySource = async ({ notesWhere }) => {
  const rows = await LeadNote.findAll({
    where: notesWhere,
    attributes: [
      [col("Lead.source_id"), "source_id"],
      [fn("COUNT", col("LeadNote.id")), "call_count"],
    ],
    include: [{ model: Lead, attributes: [], include: [{ model: LeadSource, attributes: ["label", "value"] }] }],
    group: ["Lead.source_id", "Lead->LeadSource.id", "Lead->LeadSource.label", "Lead->LeadSource.value"],
    raw: true,
  });

  return rows.map((row) => ({
    source_id: row.source_id,
    label: row["Lead.LeadSource.label"] || null,
    value: row["Lead.LeadSource.value"] || null,
    call_count: Number(row.call_count || 0),
  }));
};

const buildSales = async ({ agentIds, period }) => {
  const rows = await Lead.findAll({
    where: { converted_at: duringPeriod(period), converted_by: agentIds },
    attributes: ["converted_by", "source_id", [fn("COUNT", col("Lead.id")), "count"]],
    include: [{ model: LeadSource, attributes: ["label", "value"] }],
    group: ["converted_by", "source_id", "LeadSource.id", "LeadSource.label", "LeadSource.value"],
    raw: true,
  });

  const conversionsMap = new Map();
  const bySourceMap = new Map();

  for (const row of rows) {
    const count = Number(row.count);
    conversionsMap.set(row.converted_by, (conversionsMap.get(row.converted_by) || 0) + count);

    const source_id = row.source_id || 0;
    const source = bySourceMap.get(source_id) || {
      source_id,
      label: row["LeadSource.label"],
      value: row["LeadSource.value"],
      count: 0,
    };
    source.count += count;
    bySourceMap.set(source_id, source);
  }

  const bySource = [...bySourceMap.values()].sort((a, b) => b.count - a.count);

  return {
    salesFromCalls: { totalCustomers: bySource.reduce((sum, source) => sum + source.count, 0), bySource },
    conversionsMap,
  };
};

// How many leads assigned in the period each agent holds, per status or source as it is today.
const countLeadsByAgent = async ({ column, agentIds, period }) => {
  const rows = await Lead.findAll({
    attributes: ["assignee_id", column, [fn("COUNT", col("id")), "lead_count"]],
    where: { assignee_id: agentIds, assigned_at: duringPeriod(period) },
    group: ["assignee_id", column],
    raw: true,
  });

  return new Map(rows.map((row) => [`${row.assignee_id}:${row[column]}`, Number(row.lead_count)]));
};

const buildAgentPerformance = async ({
  agentUsers,
  allStatuses,
  allSources,
  period,
  callCountsMap,
  conversionsMap,
}) => {
  let agentPerformance = {
    statuses: allStatuses.map((status) => ({
      id: status.id,
      value: status.value,
      label: status.label,
    })),
    sources: allSources.map((source) => ({
      id: source.id,
      value: source.value,
      label: source.label,
    })),
    agents: [],
  };

  const agentIds = agentUsers.map((user) => user.id);

  if (!agentIds.length) {
    return agentPerformance;
  }

  const [statusCountsMap, sourceCountsMap] = await Promise.all([
    countLeadsByAgent({ column: "status_id", agentIds, period }),
    countLeadsByAgent({ column: "source_id", agentIds, period }),
  ]);

  const agents = agentUsers.map((user) => {
    const agentId = user.id;

    const statusCounts = allStatuses.map((status) => ({
      status_id: status.id,
      status_value: status.value,
      status_label: status.label,
      count: statusCountsMap.get(`${agentId}:${status.id}`) || 0,
    }));

    const sourceCounts = allSources.map((source) => ({
      source_id: source.id,
      source_value: source.value,
      source_label: source.label,
      count: sourceCountsMap.get(`${agentId}:${source.id}`) || 0,
    }));

    const callsThisPeriod = callCountsMap.get(agentId) || 0;
    const conversionsThisPeriod = conversionsMap.get(agentId) || 0;
    const conversionRate = callsThisPeriod > 0 ? conversionsThisPeriod / callsThisPeriod : 0;

    return {
      user_id: agentId,
      full_name: user.full_name,
      email: user.email,
      calls_this_period: callsThisPeriod,
      conversions_this_period: conversionsThisPeriod,
      conversion_rate: conversionRate,
      status_counts: statusCounts,
      source_counts: sourceCounts,
    };
  });

  agentPerformance = {
    statuses: agentPerformance.statuses,
    sources: agentPerformance.sources,
    agents: agents.sort((a, b) => b.calls_this_period - a.calls_this_period || a.full_name.localeCompare(b.full_name)),
  };

  return agentPerformance;
};

// =============================
// Controllers
// =============================

/**
 * GET /api/v1/reports/agents
 *
 * Returns the list of sales reps the logged-in user is allowed to report on.
 */
const getReportAgents = async (req, res) => {
  try {
    const { id: userId, role } = req.user;

    const accessibleAgents = await getAccessibleAgents(req.user);

    return resSuccess(res, {
      scope: {
        type: SCOPE_TYPES[role],
        user_id: userId,
      },
      agents: accessibleAgents.map((agent) => ({
        id: agent.id,
        full_name: agent.full_name,
        email: agent.email,
      })),
    });
  } catch (err) {
    console.error("getReportAgents Error:", err);
    return resError(res, "Failed to load report agents.", 500);
  }
};

/**
 * GET /api/v1/reports
 *
 * Supported filters:
 *  - monthly:
 *      ?report_type=monthly&year=2026&month=3&agent_id=all
 *  - daily:
 *      ?report_type=daily&date=2026-04-02&agent_id=12
 *  - custom range:
 *      ?report_type=custom_range&from_date=2026-04-01&to_date=2026-04-15&agent_id=all
 */
const getReports = async (req, res) => {
  try {
    const { id: userId, role } = req.user;

    let period;
    try {
      period = parseReportPeriod(req);
    } catch (err) {
      return resError(res, err.message, 400);
    }

    const allStatuses = await LeadStatus.findAll({
      attributes: ["id", "value", "label"],
      order: [["id", "ASC"]],
    });

    const allSources = await LeadSource.findAll({
      attributes: ["id", "value", "label"],
      order: [["id", "ASC"]],
    });

    const accessibleAgents = await getAccessibleAgents(req.user, period);

    let selectedAgentIds;
    try {
      selectedAgentIds = resolveSelectedAgentIds({
        req,
        accessibleAgents,
        role,
        userId,
      });
    } catch (err) {
      return resError(res, err.message, 400);
    }

    const filteredAgentUsers = accessibleAgents.filter((agent) => selectedAgentIds.includes(agent.id));
    const notesWhere = { created_at: duringPeriod(period), author_id: selectedAgentIds };

    const { callStatistics, callCountsMap } = await buildCallStatistics({
      agentUsers: filteredAgentUsers,
      notesWhere,
    });

    const callsBySource = await buildCallsBySource({ notesWhere });

    const { salesFromCalls, conversionsMap } = await buildSales({ agentIds: selectedAgentIds, period });

    const agentPerformance = await buildAgentPerformance({
      agentUsers: filteredAgentUsers,
      allStatuses,
      allSources,
      period,
      callCountsMap,
      conversionsMap,
    });

    return resSuccess(res, {
      period: {
        report_type: period.report_type,
        year: period.year,
        month: period.month,
        date: period.date,
        from_date: period.from_date,
        to_date: period.to_date,
        start: period.start,
        end: period.end,
        label: period.label,
      },
      scope: {
        type: SCOPE_TYPES[role],
        user_id: userId,
      },
      filters: {
        selected_agent_id: selectedAgentIds.length === 1 ? selectedAgentIds[0] : "all",
        available_agents: accessibleAgents.map((agent) => ({
          id: agent.id,
          full_name: agent.full_name,
          email: agent.email,
        })),
      },
      cards: {
        callStatistics,
        callsBySource,
        salesFromCalls,
        agentPerformance,
      },
    });
  } catch (err) {
    console.error("getReports Error:", err);
    return resError(res, "Failed to build reports.", 500);
  }
};

module.exports = {
  getReports,
  getReportAgents,
};
