const bcrypt = require("bcrypt");
require("dotenv").config();

const { sequelize } = require("../config/database");
const { User, Role } = require("../models");
const { normalizeEmail, passwordError } = require("../utils/userUtil");

const BCRYPT_ROUNDS = parseInt(process.env.NODE_LEADHIVE_BCRYPT_SALT_ROUNDS || "10", 10);

const createAdmin = async () => {
  const role = await Role.findOne({ where: { value: "admin" } });
  if (!role) throw new Error("The admin role is missing. Run npm run db:migrate first.");

  const existingAdmin = await User.findOne({ where: { role_id: role.id } });
  if (existingAdmin) {
    console.log("An admin already exists. Nothing was changed.");
    return;
  }

  const full_name = (process.env.NODE_LEADHIVE_ADMIN_NAME || "").trim();
  const email = normalizeEmail(process.env.NODE_LEADHIVE_ADMIN_EMAIL || "");
  const password = process.env.NODE_LEADHIVE_ADMIN_PASSWORD || "";

  if (!full_name || !email || !password) {
    throw new Error(
      "Set NODE_LEADHIVE_ADMIN_NAME, NODE_LEADHIVE_ADMIN_EMAIL and NODE_LEADHIVE_ADMIN_PASSWORD in .env first.",
    );
  }

  const invalidPassword = passwordError(password);
  if (invalidPassword) throw new Error(invalidPassword);

  const emailInUse = await User.findOne({ where: { email } });
  if (emailInUse) throw new Error("That email already belongs to a user who is not an admin.");

  const password_hash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  await User.create({ full_name, email, password_hash, role_id: role.id });

  console.log(`Admin created: ${email}`);
};

createAdmin()
  .catch((err) => {
    console.error(`Could not create the admin: ${err.message}`);
    process.exitCode = 1;
  })
  .finally(() => sequelize.close());
