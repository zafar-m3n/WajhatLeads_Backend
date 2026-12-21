module.exports = {
  // The real dates of old sales were never saved, so the last edit is the closest there is.
  up: async (queryInterface) => {
    await queryInterface.sequelize.query(`
      UPDATE leads
      JOIN lead_statuses ON lead_statuses.id = leads.status_id AND lead_statuses.value = 'customer'
      SET leads.converted_at = leads.updated_at,
          leads.converted_by = leads.assignee_id,
          leads.updated_at = leads.updated_at
      WHERE leads.converted_at IS NULL
    `);
  },

  down: async () => {},
};
