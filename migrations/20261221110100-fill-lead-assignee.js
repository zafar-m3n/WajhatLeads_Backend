module.exports = {
  up: async (queryInterface) => {
    await queryInterface.sequelize.query(`
      UPDATE leads
      JOIN (SELECT lead_id, MAX(id) AS id FROM lead_assignments GROUP BY lead_id) latest ON latest.lead_id = leads.id
      JOIN lead_assignments ON lead_assignments.id = latest.id
      SET leads.assignee_id = lead_assignments.assignee_id,
          leads.assigned_at = lead_assignments.assigned_at,
          leads.updated_at = leads.updated_at
    `);
  },

  down: async () => {},
};
