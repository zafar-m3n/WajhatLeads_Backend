module.exports = {
  up: async (queryInterface) => {
    await queryInterface.sequelize.query(`
      ALTER TABLE leads
        ADD COLUMN remind_at TIMESTAMP NULL DEFAULT NULL,
        ADD COLUMN reminder_note VARCHAR(255) NULL,
        ADD INDEX idx_leads_assignee_remind_at (assignee_id, remind_at)
    `);
  },

  down: async (queryInterface) => {
    await queryInterface.sequelize.query(`
      ALTER TABLE leads
        DROP INDEX idx_leads_assignee_remind_at,
        DROP COLUMN remind_at,
        DROP COLUMN reminder_note
    `);
  },
};
