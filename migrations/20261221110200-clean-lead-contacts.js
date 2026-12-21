// Keep these rules the same as normalizeEmail and normalizePhone in utils/leadUtil.js.
module.exports = {
  up: async (queryInterface) => {
    await queryInterface.sequelize.query(`
      UPDATE leads
      SET email = NULLIF(LOWER(REGEXP_REPLACE(email, '^[[:space:]]+|[[:space:]]+$', '')), ''),
          phone = IF(
            CHAR_LENGTH(REGEXP_REPLACE(phone, '[^0-9]', '')) >= 5,
            LEFT(REGEXP_REPLACE(phone, '[^0-9]', ''), 32),
            NULL
          ),
          updated_at = updated_at
    `);
  },

  down: async () => {
    throw new Error("Cleaned emails and phones cannot be undone, because the original formatting is gone.");
  },
};
