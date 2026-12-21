const express = require("express");
const morgan = require("morgan");
const colors = require("colors");
const dotenv = require("dotenv");
const cors = require("cors");
const { connectDB } = require("./config/database");
const { resError } = require("./utils/responseUtil");

// ✅ Load env variables
dotenv.config();

// ✅ Connect to Database
connectDB();

// ✅ Create Express App
const app = express();

// ✅ Middleware (CORS first, or the browser cannot read the errors of the ones after it)
app.use(
  cors({
    origin: [process.env.NODE_LEADHIVE_FRONTEND_URL],
    credentials: true,
    methods: "GET,HEAD,PUT,PATCH,POST,DELETE",
  }),
);
app.use(morgan("dev"));
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));

// ✅ Routes
const authRoutes = require("./routes/authRoutes");
const userRoutes = require("./routes/userRoutes");
const teamRoutes = require("./routes/teamRoutes");
const leadRoutes = require("./routes/leadRoutes");
const supportingRoutes = require("./routes/supportingRoutes");
const leadsUploadRoutes = require("./routes/leadsUploadRoutes");
const dashboardRoutes = require("./routes/dashboardRoutes");
const bulkLeadsRoutes = require("./routes/bulkLeadsRoutes");
const sourceStatusRoutes = require("./routes/sourceStatusRoutes");
const leadsExportRoutes = require("./routes/leadsExportRoutes");
const reportsRoutes = require("./routes/reportsRoutes");

// ✅ Use Routes
app.use("/api/v1/auth", authRoutes);
app.use("/api/v1/users", userRoutes);
app.use("/api/v1/teams", teamRoutes);
app.use("/api/v1/leads", leadRoutes);
app.use("/api/v1/supports", supportingRoutes);
app.use("/api/v1/leads/upload", leadsUploadRoutes);
app.use("/api/v1/dashboard", dashboardRoutes);
app.use("/api/v1/bulk", bulkLeadsRoutes);
app.use("/api/v1/lead", sourceStatusRoutes);
app.use("/api/v1/leads/export", leadsExportRoutes);
app.use("/api/v1/reports", reportsRoutes);

// ✅ Root Route
app.get("/", (req, res) => {
  res.status(200).json({ message: "LeadHive API is running..." });
});

// ✅ Unknown paths
app.use((req, res) => resError(res, "Not found", 404));

// ✅ Errors no controller handled
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.status === 413) return resError(res, "The upload is over the 10 MB limit.", 413);
  if (err.status >= 400 && err.status < 500) return resError(res, "The request could not be read.", 400);

  console.error("Unhandled Error:", err);
  return resError(res, "Internal server error", 500);
});

// ✅ Define Port
const PORT = process.env.NODE_LEADHIVE_PORT || 8080;

// ✅ Start Server
app.listen(PORT, () => {
  console.log(`LeadHive server running on port ${PORT} in ${process.env.NODE_LEADHIVE_MODE} mode`.bgCyan.white);
});
