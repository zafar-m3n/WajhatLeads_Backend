const jwt = require("jsonwebtoken");
require("dotenv").config();

const { User, Role } = require("../models");
const { resError } = require("../utils/responseUtil");

const authMiddleware = async (req, res, next) => {
  const authHeader = req.headers["authorization"];

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return resError(res, "No token provided. Authorization denied.", 401);
  }

  let decoded;
  try {
    decoded = jwt.verify(authHeader.split(" ")[1], process.env.NODE_LEADHIVE_JWT_SECRET);
  } catch (err) {
    console.error("Auth Error:", err.message);
    return resError(res, "Invalid or expired token.", 401);
  }

  try {
    const user = await User.findByPk(decoded.id, { include: [{ model: Role, attributes: ["value"] }] });

    // Token times are whole seconds, and password_changed_at is saved without milliseconds.
    const isOldToken = user?.password_changed_at && decoded.iat * 1000 < user.password_changed_at.getTime();

    if (!user || !user.is_active || isOldToken) {
      return resError(res, "Your session has ended. Please log in again.", 401);
    }

    // The auth routes hold only the profile and the password change.
    if (user.must_change_password && req.baseUrl !== "/api/v1/auth") {
      return resError(res, "Please choose a new password first.", 403);
    }

    req.user = { id: user.id, email: user.email, role: user.Role?.value };
    return next();
  } catch (err) {
    console.error("Auth Error:", err);
    return resError(res, "Internal server error", 500);
  }
};

module.exports = authMiddleware;
