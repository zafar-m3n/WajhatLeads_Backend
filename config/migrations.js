require("dotenv").config();

module.exports = {
  host: process.env.NODE_LEADHIVE_MYSQL_HOST,
  username: process.env.NODE_LEADHIVE_MYSQL_USER,
  password: process.env.NODE_LEADHIVE_MYSQL_PASSWORD,
  database: process.env.NODE_LEADHIVE_MYSQL_DATABASE,
  dialect: "mysql",
  logging: false,
};
