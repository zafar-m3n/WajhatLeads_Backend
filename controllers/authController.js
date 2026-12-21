const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const { Op, QueryTypes } = require("sequelize");
require("dotenv").config();

const { sequelize } = require("../config/database");
const { User, Role } = require("../models");
const { resSuccess, resError } = require("../utils/responseUtil");
const { sanitizeUser, normalizeEmail, passwordError } = require("../utils/userUtil");

const BCRYPT_ROUNDS = parseInt(process.env.NODE_LEADHIVE_BCRYPT_SALT_ROUNDS || "10", 10);
const JWT_SECRET = process.env.NODE_LEADHIVE_JWT_SECRET;
const MAX_LOGIN_ATTEMPTS = 10;
const LOCK_MINUTES = 15;

const generateToken = (user) => {
  return jwt.sign(
    {
      id: user.id,
      email: user.email,
      role: user.Role ? user.Role.value : null,
    },
    JWT_SECRET,
    { expiresIn: "1d" },
  );
};

const toSessionUser = (user) => {
  const { Role: role, ...plain } = sanitizeUser(user);
  return { ...plain, role: { value: role.value, label: role.label } };
};

// Counts the attempt before the password is checked, so guesses sent together cannot slip past the limit.
const registerLoginAttempt = async (userId) => {
  const now = new Date();

  await User.update(
    { failed_login_count: 0, locked_until: null },
    { where: { id: userId, locked_until: { [Op.lte]: now } } },
  );

  // locked_until comes first because MySQL applies these in order and it needs the old count.
  const [, counted] = await sequelize.query(
    `UPDATE users
     SET locked_until = IF(failed_login_count + 1 >= :max, :lockUntil, NULL),
         failed_login_count = failed_login_count + 1
     WHERE id = :userId AND locked_until IS NULL`,
    {
      replacements: { userId, max: MAX_LOGIN_ATTEMPTS, lockUntil: new Date(now.getTime() + LOCK_MINUTES * 60 * 1000) },
      type: QueryTypes.UPDATE,
    },
  );

  return counted > 0;
};

const login = async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || typeof password !== "string" || !password) {
      return resError(res, "Missing email or password", 400);
    }

    const user = await User.findOne({
      where: { email: normalizeEmail(email) },
      include: [{ model: Role, attributes: ["id", "value", "label"] }],
    });

    if (!user) return resError(res, "Invalid credentials", 401);

    if (!(await registerLoginAttempt(user.id))) {
      return resError(res, `Too many failed logins. Please try again in ${LOCK_MINUTES} minutes.`, 429);
    }

    const isMatch = await bcrypt.compare(password, user.password_hash);
    if (!isMatch) return resError(res, "Invalid credentials", 401);

    await User.update({ failed_login_count: 0, locked_until: null }, { where: { id: user.id } });

    if (!user.is_active) return resError(res, "Account is deactivated", 403);

    return resSuccess(res, { user: toSessionUser(user), token: generateToken(user) });
  } catch (err) {
    console.error("Login Error:", err);
    return resError(res, "Internal server error", 500);
  }
};

const getProfile = async (req, res) => {
  try {
    const user = await User.findByPk(req.user.id, {
      include: [{ model: Role, attributes: ["id", "value", "label"] }],
    });

    if (!user) return resError(res, "User not found", 404);

    return resSuccess(res, toSessionUser(user));
  } catch (err) {
    console.error("GetProfile Error:", err);
    return resError(res, "Internal server error", 500);
  }
};

const updatePassword = async (req, res) => {
  try {
    const { current_password, new_password } = req.body;

    if (!current_password || !new_password) {
      return resError(res, "Both current_password and new_password are required", 400);
    }

    const invalidPassword = passwordError(new_password);
    if (invalidPassword) return resError(res, invalidPassword, 400);

    const user = await User.findByPk(req.user.id, {
      include: [{ model: Role, attributes: ["id", "value", "label"] }],
    });
    if (!user) return resError(res, "User not found", 404);

    const isMatch = await bcrypt.compare(String(current_password), user.password_hash);
    if (!isMatch) return resError(res, "Current password is incorrect", 400);
    if (new_password === current_password) {
      return resError(res, "New password must be different from the current one", 400);
    }

    user.password_hash = await bcrypt.hash(new_password, BCRYPT_ROUNDS);
    user.password_changed_at = new Date().setMilliseconds(0);
    user.must_change_password = false;
    await user.save();

    // Older tokens stop working, so send a new one to keep this device logged in.
    return resSuccess(res, {
      message: "Password updated successfully",
      user: toSessionUser(user),
      token: generateToken(user),
    });
  } catch (err) {
    console.error("UpdatePassword Error:", err);
    return resError(res, "Internal server error", 500);
  }
};

module.exports = {
  login,
  getProfile,
  updatePassword,
};
