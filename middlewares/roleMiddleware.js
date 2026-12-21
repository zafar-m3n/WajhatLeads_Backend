const { resError } = require("../utils/responseUtil");

const roleMiddleware = (allowedRoles = []) => {
  return (req, res, next) => {
    if (!req.user || !req.user.role) {
      return resError(res, "Access denied. No role found.", 403);
    }

    if (!allowedRoles.includes(req.user.role)) {
      return resError(res, "Forbidden. You do not have permission to perform this action.", 403);
    }

    next();
  };
};

module.exports = roleMiddleware;
