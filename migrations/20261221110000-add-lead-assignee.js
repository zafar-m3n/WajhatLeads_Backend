module.exports = {
  up: async (queryInterface) => {
    await queryInterface.sequelize.query(`
      ALTER TABLE leads
        ADD COLUMN assignee_id INT NULL,
        ADD COLUMN assigned_at TIMESTAMP NULL DEFAULT NULL,
        ADD INDEX idx_leads_assignee (assignee_id),
        ADD CONSTRAINT fk_leads_assignee FOREIGN KEY (assignee_id) REFERENCES users (id)
    `);
  },

  down: async (queryInterface) => {
    await queryInterface.sequelize.query(`
      ALTER TABLE leads
        DROP FOREIGN KEY fk_leads_assignee,
        DROP INDEX idx_leads_assignee,
        DROP COLUMN assignee_id,
        DROP COLUMN assigned_at
    `);
  },
};
