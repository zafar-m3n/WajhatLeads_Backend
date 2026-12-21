const { col, Op } = require("sequelize");
const { Lead, LeadAssignment, LeadStatus } = require("../models");

const MIN_PHONE_DIGITS = 5;
const ASSIGNMENT_BATCH_SIZE = 1000;

const normalizeEmail = (value) =>
  String(value ?? "")
    .trim()
    .toLowerCase() || null;

// Fewer than 5 digits is only a country code or a half-typed number.
const normalizePhone = (value) => {
  const digits = String(value ?? "").replace(/\D+/g, "");
  return digits.length >= MIN_PHONE_DIGITS ? digits.slice(0, 32) : null;
};

// The only place that may assign a lead, so the lead and its history always agree.
const assignLeads = async ({ leadIds, assigneeId, assignedBy, transaction }) => {
  const assigned_at = new Date();

  // Leads go first: this locks them, so two people assigning at once cannot mix up the order.
  await Lead.update(
    { assignee_id: assigneeId, assigned_at, updated_at: col("updated_at") },
    { where: { id: leadIds }, transaction },
  );

  const history = [];
  for (let i = 0; i < leadIds.length; i += ASSIGNMENT_BATCH_SIZE) {
    const rows = leadIds.slice(i, i + ASSIGNMENT_BATCH_SIZE).map((lead_id) => ({
      lead_id,
      assignee_id: assigneeId,
      assigned_by: assignedBy,
      assigned_at,
    }));
    history.push(...(await LeadAssignment.bulkCreate(rows, { transaction })));
  }

  return history;
};

// Call after every status change. Records the sale when a lead becomes a customer, and clears it when it stops
// being one. A lead that is already a customer keeps its first date and seller.
const syncSales = async ({ leadIds, transaction }) => {
  const customer = await LeadStatus.findOne({ where: { value: "customer" }, attributes: ["id"], transaction });
  if (!customer) return;

  const updated_at = col("updated_at");
  await Lead.update(
    { converted_at: new Date(), converted_by: col("assignee_id"), updated_at },
    { where: { id: leadIds, status_id: customer.id, converted_at: null }, transaction },
  );
  await Lead.update(
    { converted_at: null, converted_by: null, updated_at },
    { where: { id: leadIds, status_id: { [Op.ne]: customer.id }, converted_at: { [Op.ne]: null } }, transaction },
  );
};

module.exports = { normalizeEmail, normalizePhone, assignLeads, syncSales };
