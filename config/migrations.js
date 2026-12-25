require("dotenv").config();

module.exports = {
  host: process.env.NODE_LEADHIVE_MYSQL_HOST,
  username: process.env.NODE_LEADHIVE_MYSQL_USER,
  password: process.env.NODE_LEADHIVE_MYSQL_PASSWORD,
  database: process.env.NODE_LEADHIVE_MYSQL_DATABASE,
  dialect: "mysql",
  logging: false,
  // MySQL needs this for the first login after it restarts.
  // shortcut: safe while MySQL is on this same server, use the ssl option if it moves to another one.
  dialectOptions: { allowPublicKeyRetrieval: true },
};
