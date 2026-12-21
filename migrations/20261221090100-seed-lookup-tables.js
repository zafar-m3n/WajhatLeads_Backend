const LOOKUPS = {
  roles: [
    { id: 1, value: "admin", label: "Admin" },
    { id: 2, value: "manager", label: "Manager" },
    { id: 3, value: "sales_rep", label: "Sales Rep" },
  ],
  lead_statuses: [
    { id: 1, value: "new", label: "New" },
    { id: 2, value: "call_back", label: "Call Back" },
    { id: 3, value: "follow_up", label: "Follow-up" },
    { id: 4, value: "language_barrier", label: "Language barrier" },
    { id: 5, value: "no_answer", label: "No Answer" },
    { id: 6, value: "not_interested", label: "Not Interested" },
    { id: 7, value: "wrong_number", label: "Wrong Number" },
    { id: 8, value: "user_busy", label: "User Busy" },
    { id: 9, value: "not_reachable", label: "Not Reachable" },
  ],
  lead_sources: [
    { id: 1, value: "facebook", label: "Facebook" },
    { id: 2, value: "google", label: "Google" },
    { id: 3, value: "outsource", label: "Outsource" },
  ],
};

module.exports = {
  up: async (queryInterface) => {
    for (const [table, rows] of Object.entries(LOOKUPS)) {
      // Fill empty tables only, so statuses or sources changed in Settings are not overwritten.
      const [[{ total }]] = await queryInterface.sequelize.query(`SELECT COUNT(*) AS total FROM ${table}`);
      if (Number(total) > 0) continue;

      await queryInterface.bulkInsert(table, rows);
      await queryInterface.sequelize.query(`ALTER TABLE ${table} AUTO_INCREMENT = 1000`);
    }
  },

  down: async () => {
    throw new Error("The starting data cannot be undone, because users and leads depend on it.");
  },
};
