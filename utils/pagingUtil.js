const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 200;
const MAX_PAGE = 1000000;

const clamp = (value, max, fallback) => Math.min(Math.max(parseInt(value, 10) || fallback, 1), max);

const parsePaging = (query) => {
  const page = clamp(query.page, MAX_PAGE, 1);
  const limit = clamp(query.limit, MAX_LIMIT, DEFAULT_LIMIT);
  return { page, limit, offset: (page - 1) * limit };
};

module.exports = { clamp, parsePaging };
