const { Op } = require("sequelize");
const { User, Role, TeamMember, TeamManager } = require("../models");

// New and imported leads start with an admin, so held by an admin means nobody works on it yet.
// The query must include the assignee and their Role.
const UNASSIGNED_LEADS = { [Op.or]: [{ assignee_id: null }, { "$assignee.Role.value$": "admin" }] };

const getManagedTeamIds = async (managerId, transaction) => {
  const rows = await TeamManager.findAll({
    where: { manager_id: managerId },
    attributes: ["team_id"],
    transaction,
  });
  return rows.map((row) => row.team_id);
};

// The people whose leads this user may see. null means no limit (admin).
const getVisibleUserIds = async (user, transaction) => {
  if (user.role === "admin") return null;
  if (user.role !== "manager") return [user.id];

  const members = await TeamMember.findAll({
    where: { team_id: await getManagedTeamIds(user.id, transaction) },
    attributes: ["user_id"],
    transaction,
  });
  return [...new Set([user.id, ...members.map((member) => member.user_id)])];
};

// Inside a transaction, pass it on: waiting for a second connection could block every request.
const canAccessLeads = async (user, leads, transaction) => {
  const visibleUserIds = await getVisibleUserIds(user, transaction);
  return !visibleUserIds || leads.every((lead) => visibleUserIds.includes(lead.assignee_id));
};

const canAccessLead = (user, lead, transaction) => canAccessLeads(user, [lead], transaction);

// The people this user may give leads to. Bulk assign by a manager is limited to the team's reps.
const findAssignableUsers = async (user, { bulk = false } = {}) => {
  const where = { is_active: true };

  if (user.role !== "admin") {
    const teamReps = { id: await getVisibleUserIds(user), "$Role.value$": "sales_rep" };
    where[Op.or] = bulk ? [teamReps] : [teamReps, { id: user.id }, { "$Role.value$": "admin" }];
  }

  return User.findAll({
    where,
    include: [{ model: Role, attributes: [] }],
    attributes: ["id", "full_name", "email"],
    order: [
      ["full_name", "ASC"],
      ["id", "ASC"],
    ],
  });
};

module.exports = {
  UNASSIGNED_LEADS,
  getManagedTeamIds,
  getVisibleUserIds,
  canAccessLeads,
  canAccessLead,
  findAssignableUsers,
};
