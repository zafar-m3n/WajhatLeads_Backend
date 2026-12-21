module.exports = {
  up: async (queryInterface) => {
    await queryInterface.sequelize.query(`
      ALTER TABLE users
        ADD COLUMN must_change_password TINYINT(1) NOT NULL DEFAULT 0,
        ADD COLUMN password_changed_at DATETIME NULL,
        ADD COLUMN failed_login_count INT NOT NULL DEFAULT 0,
        ADD COLUMN locked_until DATETIME NULL
    `);
  },

  down: async (queryInterface) => {
    await queryInterface.sequelize.query(`
      ALTER TABLE users
        DROP COLUMN must_change_password,
        DROP COLUMN password_changed_at,
        DROP COLUMN failed_login_count,
        DROP COLUMN locked_until
    `);
  },
};
