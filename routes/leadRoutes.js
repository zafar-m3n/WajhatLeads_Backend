// routes/leadRoutes.js
const express = require("express");
const router = express.Router();

const {
  createLead,
  getLeads,
  getLeadById,
  updateLead,
  deleteLead,
  assignLead,
  updateLeadNote,
  deleteLeadNote,
  setReminder,
  removeReminder,
  getMyReminders,
} = require("../controllers/leadController");

const authMiddleware = require("../middlewares/authMiddleware");
const roleMiddleware = require("../middlewares/roleMiddleware");

// All routes require authentication
router.use(authMiddleware);

/**
 * =============================
 * View Leads (all roles, filtered in controller)
 * =============================
 */
router.get("/", roleMiddleware(["admin", "manager", "sales_rep"]), getLeads);
router.get("/reminders", roleMiddleware(["admin", "manager", "sales_rep"]), getMyReminders);
router.get("/:id", roleMiddleware(["admin", "manager", "sales_rep"]), getLeadById);
router.put("/:leadId/notes/:noteId", roleMiddleware(["admin", "manager", "sales_rep"]), updateLeadNote);
router.put("/:id/reminder", roleMiddleware(["admin", "manager", "sales_rep"]), setReminder);
router.delete("/:id/reminder", roleMiddleware(["admin", "manager", "sales_rep"]), removeReminder);

/**
 * =============================
 * Admin & Manager only
 * =============================
 */
router.post("/", roleMiddleware(["admin", "manager"]), createLead);
router.put("/:id", roleMiddleware(["admin", "manager", "sales_rep"]), updateLead);
router.delete("/:id", roleMiddleware(["admin", "manager"]), deleteLead);
router.post("/:id/assign", roleMiddleware(["admin", "manager"]), assignLead);
router.delete("/:leadId/notes/:noteId", roleMiddleware(["admin", "manager"]), deleteLeadNote);

module.exports = router;
