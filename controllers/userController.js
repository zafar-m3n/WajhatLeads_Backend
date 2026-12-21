const bcrypt = require("bcrypt");
const validator = require("validator");
const { User, Role } = require("../models");
const { resSuccess, resError } = require("../utils/responseUtil");
const { sanitizeUser, normalizeEmail, passwordError } = require("../utils/userUtil");

const BCRYPT_ROUNDS = parseInt(process.env.NODE_LEADHIVE_BCRYPT_SALT_ROUNDS || "10", 10);

const createUser = async (req, res) => {
  try {
    const { full_name, password, role_id } = req.body;
    const email = normalizeEmail(req.body.email || "");

    if (!full_name || !email || !password || !role_id) {
      return resError(res, "Missing required fields", 400);
    }

    if (!validator.isEmail(email)) return resError(res, "Invalid email", 400);

    const invalidPassword = passwordError(password);
    if (invalidPassword) return resError(res, invalidPassword, 400);

    const role = await Role.findByPk(role_id);
    if (!role) return resError(res, "Invalid role_id", 400);

    const password_hash = await bcrypt.hash(password, BCRYPT_ROUNDS);

    const user = await User.create({
      full_name,
      email,
      password_hash,
      role_id,
      is_active: true,
      must_change_password: true,
    });

    const created = await User.findByPk(user.id, {
      include: [{ model: Role, attributes: ["id", "value", "label"] }],
    });

    return resSuccess(res, sanitizeUser(created), 201);
  } catch (err) {
    if (err.name === "SequelizeUniqueConstraintError") return resError(res, "Email already in use", 409);
    console.error("CreateUser Error:", err);
    return resError(res, "Internal server error", 500);
  }
};

const getUsers = async (req, res) => {
  try {
    let { page = 1, limit = 10 } = req.query;

    page = parseInt(page, 10);
    limit = parseInt(limit, 10);

    if (isNaN(page) || page < 1) page = 1;
    if (isNaN(limit) || limit < 1) limit = 10;

    const offset = (page - 1) * limit;

    const { rows, count } = await User.findAndCountAll({
      where: { is_active: true },
      include: [{ model: Role, attributes: ["id", "value", "label"] }],
      order: [["id", "ASC"]],
      offset,
      limit,
    });

    const safe = rows.map(sanitizeUser);

    return resSuccess(res, {
      users: safe,
      pagination: {
        total: count,
        page,
        limit,
        totalPages: Math.ceil(count / limit),
      },
    });
  } catch (err) {
    console.error("GetUsers Error:", err);
    return resError(res, "Internal server error", 500);
  }
};

const getUserById = async (req, res) => {
  try {
    const { id } = req.params;

    const user = await User.findByPk(id, {
      include: [{ model: Role, attributes: ["id", "value", "label"] }],
    });

    if (!user) return resError(res, "User not found", 404);

    return resSuccess(res, sanitizeUser(user));
  } catch (err) {
    console.error("GetUserById Error:", err);
    return resError(res, "Internal server error", 500);
  }
};

const updateUser = async (req, res) => {
  try {
    const { id } = req.params;
    const { full_name, email, role_id, is_active, password } = req.body;

    const user = await User.findByPk(id);
    if (!user) return resError(res, "User not found", 404);

    const isSelf = user.id === req.user.id;

    // Only admins reach this, so blocking these two on yourself always leaves one active admin.
    if (isSelf && is_active !== undefined && !is_active) {
      return resError(res, "You cannot deactivate your own account", 400);
    }
    if (isSelf && role_id !== undefined && Number(role_id) !== user.role_id) {
      return resError(res, "You cannot change your own role", 400);
    }

    if (email !== undefined) {
      if (!validator.isEmail(normalizeEmail(email))) return resError(res, "Invalid email", 400);
      user.email = normalizeEmail(email);
    }

    if (role_id !== undefined) {
      const role = await Role.findByPk(role_id);
      if (!role) return resError(res, "Invalid role_id", 400);
      user.role_id = role.id;
    }

    if (full_name !== undefined) user.full_name = full_name;
    if (is_active !== undefined) user.is_active = is_active;

    if (password !== undefined && String(password).trim() !== "") {
      const invalidPassword = passwordError(password);
      if (invalidPassword) return resError(res, invalidPassword, 400);

      user.password_hash = await bcrypt.hash(password, BCRYPT_ROUNDS);
      user.password_changed_at = new Date().setMilliseconds(0);
      user.must_change_password = !isSelf;
      user.failed_login_count = 0;
      user.locked_until = null;
    }

    await user.save();

    const updated = await User.findByPk(id, {
      include: [{ model: Role, attributes: ["id", "value", "label"] }],
    });

    return resSuccess(res, sanitizeUser(updated));
  } catch (err) {
    if (err.name === "SequelizeUniqueConstraintError") return resError(res, "Email already in use", 409);
    console.error("UpdateUser Error:", err);
    return resError(res, "Internal server error", 500);
  }
};

const deleteUser = async (req, res) => {
  try {
    const { id } = req.params;

    const user = await User.findByPk(id);
    if (!user) return resError(res, "User not found", 404);
    if (user.id === req.user.id) return resError(res, "You cannot deactivate your own account", 400);

    user.is_active = false;
    await user.save();

    return resSuccess(res, { message: "User deactivated successfully" });
  } catch (err) {
    console.error("DeleteUser Error:", err);
    return resError(res, "Internal server error", 500);
  }
};

module.exports = {
  createUser,
  getUsers,
  getUserById,
  updateUser,
  deleteUser,
};
