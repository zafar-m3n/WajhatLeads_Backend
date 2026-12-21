const findDuplicates = async (queryInterface, column) => {
  const [rows] = await queryInterface.sequelize.query(`
    SELECT GROUP_CONCAT(id ORDER BY id SEPARATOR ', ') AS lead_ids
    FROM leads
    WHERE ${column} IS NOT NULL
    GROUP BY ${column}
    HAVING COUNT(*) > 1
  `);
  return rows.map((row) => `Same ${column}: leads ${row.lead_ids}`);
};

module.exports = {
  up: async (queryInterface) => {
    const duplicates = [
      ...(await findDuplicates(queryInterface, "email")),
      ...(await findDuplicates(queryInterface, "phone")),
    ];

    if (duplicates.length > 0) {
      throw new Error(`Fix these duplicate leads, then run the migration again.\n${duplicates.join("\n")}`);
    }

    await queryInterface.sequelize.query(`
      ALTER TABLE leads
        ADD UNIQUE INDEX uq_leads_email (email),
        ADD UNIQUE INDEX uq_leads_phone (phone)
    `);
  },

  down: async (queryInterface) => {
    await queryInterface.sequelize.query(`
      ALTER TABLE leads
        DROP INDEX uq_leads_email,
        DROP INDEX uq_leads_phone
    `);
  },
};
