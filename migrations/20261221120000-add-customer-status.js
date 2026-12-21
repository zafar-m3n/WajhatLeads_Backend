module.exports = {
  up: async (queryInterface) => {
    await queryInterface.sequelize.query(`
      INSERT INTO lead_statuses (value, label)
      SELECT 'customer', 'Customer' FROM DUAL
      WHERE NOT EXISTS (SELECT 1 FROM lead_statuses WHERE value = 'customer')
    `);
  },

  // Leads may already use the status.
  down: async () => {},
};
