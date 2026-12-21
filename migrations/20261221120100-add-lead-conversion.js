module.exports = {
  up: async (queryInterface) => {
    await queryInterface.sequelize.query(`
      ALTER TABLE leads
        ADD COLUMN converted_at TIMESTAMP NULL DEFAULT NULL,
        ADD COLUMN converted_by INT NULL,
        ADD INDEX idx_leads_converted_at (converted_at),
        ADD CONSTRAINT fk_leads_converted_by FOREIGN KEY (converted_by) REFERENCES users (id)
    `);
  },

  down: async (queryInterface) => {
    await queryInterface.sequelize.query(`
      ALTER TABLE leads
        DROP FOREIGN KEY fk_leads_converted_by,
        DROP INDEX idx_leads_converted_at,
        DROP COLUMN converted_at,
        DROP COLUMN converted_by
    `);
  },
};
