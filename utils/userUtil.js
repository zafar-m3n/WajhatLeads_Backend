const MIN_PASSWORD_LENGTH = 8;
const PRIVATE_FIELDS = ["password_hash", "password_changed_at", "failed_login_count", "locked_until"];

const sanitizeUser = (user) => {
  const plain = user.toJSON();
  PRIVATE_FIELDS.forEach((field) => delete plain[field]);
  return plain;
};

const normalizeEmail = (email) => String(email).trim().toLowerCase();

const passwordError = (password) =>
  typeof password === "string" && password.trim().length >= MIN_PASSWORD_LENGTH
    ? null
    : `Password must be at least ${MIN_PASSWORD_LENGTH} characters`;

module.exports = { sanitizeUser, normalizeEmail, passwordError };
