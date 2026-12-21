// IF NOT EXISTS lets this run safely on databases made before migrations existed.
const TABLES = [
  `CREATE TABLE IF NOT EXISTS roles (
    id INT AUTO_INCREMENT PRIMARY KEY,
    value VARCHAR(40) NOT NULL UNIQUE,
    label VARCHAR(80) NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS lead_statuses (
    id INT AUTO_INCREMENT PRIMARY KEY,
    value VARCHAR(40) NOT NULL UNIQUE,
    label VARCHAR(80) NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS lead_sources (
    id INT AUTO_INCREMENT PRIMARY KEY,
    value VARCHAR(40) NOT NULL UNIQUE,
    label VARCHAR(80) NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS users (
    id INT AUTO_INCREMENT PRIMARY KEY,
    role_id INT NOT NULL,
    full_name VARCHAR(120) NOT NULL,
    email VARCHAR(160) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    phone VARCHAR(40),
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_users_role FOREIGN KEY (role_id)
      REFERENCES roles (id)
  )`,
  `CREATE TABLE IF NOT EXISTS teams (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(120) NOT NULL UNIQUE
  )`,
  `CREATE TABLE IF NOT EXISTS team_managers (
    team_id INT NOT NULL,
    manager_id INT NOT NULL,
    PRIMARY KEY (team_id, manager_id),
    CONSTRAINT fk_team_managers_team FOREIGN KEY (team_id)
      REFERENCES teams (id) ON DELETE CASCADE,
    CONSTRAINT fk_team_managers_manager FOREIGN KEY (manager_id)
      REFERENCES users (id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS team_members (
    team_id INT NOT NULL,
    user_id INT NOT NULL,
    PRIMARY KEY (team_id, user_id),
    CONSTRAINT fk_team_members_team FOREIGN KEY (team_id)
      REFERENCES teams (id) ON DELETE CASCADE,
    CONSTRAINT fk_team_members_user FOREIGN KEY (user_id)
      REFERENCES users (id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS leads (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    first_name VARCHAR(100),
    last_name VARCHAR(100),
    company VARCHAR(160),
    email VARCHAR(160),
    phone VARCHAR(40),
    country VARCHAR(80),
    status_id INT NOT NULL,
    source_id INT,
    created_by INT NOT NULL,
    updated_by INT,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_leads_status FOREIGN KEY (status_id)
      REFERENCES lead_statuses (id),
    CONSTRAINT fk_leads_source FOREIGN KEY (source_id)
      REFERENCES lead_sources (id),
    CONSTRAINT fk_leads_created_by FOREIGN KEY (created_by)
      REFERENCES users (id),
    CONSTRAINT fk_leads_updated_by FOREIGN KEY (updated_by)
      REFERENCES users (id)
  )`,
  `CREATE TABLE IF NOT EXISTS lead_notes (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    lead_id BIGINT NOT NULL,
    author_id INT NULL,
    body TEXT NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_lead_notes_lead FOREIGN KEY (lead_id)
      REFERENCES leads (id) ON DELETE CASCADE,
    CONSTRAINT fk_lead_notes_author FOREIGN KEY (author_id)
      REFERENCES users (id) ON DELETE SET NULL,
    KEY idx_lead_notes_lead_created (lead_id, created_at)
  )`,
  `CREATE TABLE IF NOT EXISTS lead_assignments (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    lead_id BIGINT NOT NULL,
    assignee_id INT NOT NULL,
    assigned_by INT NOT NULL,
    assigned_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_assignments_lead FOREIGN KEY (lead_id)
      REFERENCES leads (id) ON DELETE CASCADE,
    CONSTRAINT fk_assignments_assignee FOREIGN KEY (assignee_id)
      REFERENCES users (id),
    CONSTRAINT fk_assignments_assigned_by FOREIGN KEY (assigned_by)
      REFERENCES users (id)
  )`,
];

module.exports = {
  up: async (queryInterface) => {
    for (const sql of TABLES) {
      await queryInterface.sequelize.query(sql);
    }
  },

  down: async () => {
    throw new Error("The base tables cannot be undone, because that would delete all data.");
  },
};
