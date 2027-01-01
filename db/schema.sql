CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(40) PRIMARY KEY,
  username VARCHAR(64) NOT NULL UNIQUE,
  password_hash VARCHAR(100) NOT NULL,
  name VARCHAR(60) NOT NULL,
  initials VARCHAR(4) NOT NULL,
  avatar_mime VARCHAR(16) NULL,
  avatar_data MEDIUMBLOB NULL,
  role ENUM('host','admin') NOT NULL DEFAULT 'host',
  active TINYINT(1) NOT NULL DEFAULT 1,
  created_at BIGINT NOT NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash CHAR(64) PRIMARY KEY,
  user_id VARCHAR(40) NOT NULL,
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  CONSTRAINT fk_auth_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  KEY idx_auth_user (user_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS studios (
  id VARCHAR(40) PRIMARY KEY,
  name VARCHAR(40) NOT NULL UNIQUE,
  sort_order INT NOT NULL DEFAULT 1,
  open_minute SMALLINT NOT NULL,
  close_minute SMALLINT NOT NULL,
  early_tolerance_min SMALLINT NOT NULL DEFAULT 10,
  late_tolerance_min SMALLINT NOT NULL DEFAULT 15,
  per_session_minutes SMALLINT NOT NULL DEFAULT 60,
  allow_per_session TINYINT(1) NOT NULL DEFAULT 1,
  allow_fulltime TINYINT(1) NOT NULL DEFAULT 1,
  active TINYINT(1) NOT NULL DEFAULT 1,
  CONSTRAINT chk_studio_hours CHECK (open_minute >= 0 AND close_minute <= 1440 AND open_minute < close_minute),
  CONSTRAINT chk_studio_tolerance CHECK (early_tolerance_min + late_tolerance_min < per_session_minutes)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS studio_hosts (
  studio_id VARCHAR(40) NOT NULL,
  user_id VARCHAR(40) NOT NULL,
  PRIMARY KEY (studio_id, user_id),
  CONSTRAINT fk_sh_studio FOREIGN KEY (studio_id) REFERENCES studios(id) ON DELETE CASCADE,
  CONSTRAINT fk_sh_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS live_sessions (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  studio_id VARCHAR(40) NOT NULL,
  host_id VARCHAR(40) NOT NULL,
  type ENUM('per_session','fulltime','backup') NOT NULL,
  parent_session_id BIGINT UNSIGNED NULL,
  business_date CHAR(10) NOT NULL,
  slot_start_minute SMALLINT NULL,
  target_end_ms BIGINT NULL,
  actual_start_ms BIGINT NOT NULL,
  actual_end_ms BIGINT NULL,
  status ENUM('running','awaiting_viewers','done') NOT NULL DEFAULT 'running',
  viewers INT NULL,
  verified TINYINT(1) NOT NULL DEFAULT 0,
  source ENUM('live','manual') NOT NULL DEFAULT 'live',
  note VARCHAR(500) NULL,
  version INT NOT NULL DEFAULT 1,
  created_by VARCHAR(40) NOT NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  UNIQUE KEY uniq_session_slot (studio_id, business_date, slot_start_minute),
  KEY idx_sessions_studio_status (studio_id, status),
  KEY idx_sessions_host_status (host_id, status),
  KEY idx_sessions_parent (parent_session_id),
  KEY idx_sessions_start (actual_start_ms),
  KEY idx_sessions_date (business_date),
  CONSTRAINT fk_sess_studio FOREIGN KEY (studio_id) REFERENCES studios(id),
  CONSTRAINT fk_sess_host FOREIGN KEY (host_id) REFERENCES users(id),
  CONSTRAINT fk_sess_parent FOREIGN KEY (parent_session_id) REFERENCES live_sessions(id),
  CONSTRAINT chk_sess_viewers CHECK (viewers IS NULL OR viewers >= 0)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS session_corrections (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  session_id BIGINT UNSIGNED NOT NULL,
  admin_id VARCHAR(40) NOT NULL,
  action VARCHAR(30) NOT NULL,
  reason VARCHAR(500) NOT NULL,
  before_json JSON NULL,
  after_json JSON NULL,
  created_at BIGINT NOT NULL,
  KEY idx_corr_session (session_id),
  KEY idx_corr_time (created_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS import_batches (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  filename VARCHAR(255) NOT NULL,
  file_hash CHAR(64) NOT NULL,
  studio_id VARCHAR(40) NULL,
  total_rows INT NOT NULL DEFAULT 0,
  new_count INT NOT NULL DEFAULT 0,
  changed_count INT NOT NULL DEFAULT 0,
  unchanged_count INT NOT NULL DEFAULT 0,
  issue_count INT NOT NULL DEFAULT 0,
  warning_count INT NOT NULL DEFAULT 0,
  status ENUM('committed','noop','failed') NOT NULL,
  summary_json JSON NULL,
  created_by VARCHAR(40) NOT NULL,
  created_at BIGINT NOT NULL,
  KEY idx_import_time (created_at),
  KEY idx_import_studio (studio_id),
  KEY idx_import_hash (file_hash)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS import_issues (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  batch_id BIGINT UNSIGNED NOT NULL,
  row_no INT NOT NULL DEFAULT 0,
  code VARCHAR(60) NOT NULL,
  severity ENUM('error','warning') NOT NULL DEFAULT 'error',
  message VARCHAR(500) NOT NULL,
  KEY idx_issues_batch (batch_id),
  CONSTRAINT fk_issue_batch FOREIGN KEY (batch_id) REFERENCES import_batches(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS orders (
  order_id VARCHAR(64) NOT NULL,
  sku_id VARCHAR(64) NOT NULL,
  product_id VARCHAR(64) NULL,
  product_name VARCHAR(500) NULL,
  shop_name VARCHAR(200) NULL,
  shop_code VARCHAR(80) NULL,
  order_type VARCHAR(120) NULL,
  content_type VARCHAR(40) NOT NULL,
  status_raw VARCHAR(120) NOT NULL,
  status_class ENUM('paid','pending','review','tms') NOT NULL,
  price BIGINT NULL,
  gmv BIGINT NOT NULL,
  units INT NULL,
  returned INT NULL,
  est_commission BIGINT NULL,
  est_commission_standard BIGINT NULL,
  est_commission_ads BIGINT NULL,
  est_bonus BIGINT NULL,
  commission_standard BIGINT NULL,
  commission_ads BIGINT NULL,
  total_income BIGINT NULL,
  order_time_ms BIGINT NOT NULL,
  order_time_raw VARCHAR(40) NOT NULL,
  settlement_time_ms BIGINT NULL,
  settlement_raw VARCHAR(40) NULL,
  content_id VARCHAR(80) NULL,
  studio_id VARCHAR(40) NULL,
  session_id BIGINT UNSIGNED NULL,
  actual_host_id VARCHAR(40) NULL,
  attribution_method ENUM('auto','manual') NULL,
  attribution_reason VARCHAR(500) NULL,
  attributed_at BIGINT NULL,
  import_batch_id BIGINT UNSIGNED NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (order_id, sku_id),
  KEY idx_orders_time (order_time_ms),
  KEY idx_orders_studio_time (studio_id, order_time_ms),
  KEY idx_orders_session (session_id),
  KEY idx_orders_content (content_type),
  KEY idx_orders_host (actual_host_id),
  KEY idx_orders_settlement (settlement_time_ms)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS monthly_reports (
  month CHAR(7) PRIMARY KEY,
  status ENUM('draft','final') NOT NULL DEFAULT 'draft',
  snapshot_json JSON NULL,
  finalized_at BIGINT NULL,
  finalized_by VARCHAR(40) NULL,
  reopened_at BIGINT NULL,
  reopen_reason VARCHAR(500) NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  actor_id VARCHAR(40) NULL,
  actor_name VARCHAR(60) NULL,
  action VARCHAR(80) NOT NULL,
  entity VARCHAR(60) NOT NULL,
  entity_id VARCHAR(80) NULL,
  detail_json JSON NULL,
  created_at BIGINT NOT NULL,
  KEY idx_audit_time (created_at),
  KEY idx_audit_entity (entity, entity_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS idempotency_keys (
  key_hash CHAR(64) PRIMARY KEY,
  user_id VARCHAR(40) NOT NULL,
  action VARCHAR(60) NOT NULL,
  response_json JSON NOT NULL,
  created_at BIGINT NOT NULL,
  KEY idx_idem_time (created_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS host_targets (
  month CHAR(7) NOT NULL,
  host_id VARCHAR(40) NOT NULL,
  target_gmv BIGINT NOT NULL,
  updated_by VARCHAR(40) NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (month, host_id),
  CONSTRAINT fk_target_host FOREIGN KEY (host_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT chk_target_nonneg CHECK (target_gmv >= 0)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS finance_bank_accounts (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  bank_name VARCHAR(100) NOT NULL,
  account_hint VARCHAR(40) NULL,
  opening_month CHAR(7) NOT NULL,
  opening_balance BIGINT NOT NULL,
  active TINYINT(1) NOT NULL DEFAULT 1,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS finance_withdrawals (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  reference VARCHAR(120) NOT NULL UNIQUE,
  studio_id VARCHAR(40) NOT NULL,
  account_id BIGINT UNSIGNED NOT NULL,
  gross_amount BIGINT NOT NULL,
  fee_amount BIGINT NOT NULL DEFAULT 0,
  status ENUM('requested','transferring','received','failed') NOT NULL DEFAULT 'requested',
  requested_at BIGINT NOT NULL,
  received_at BIGINT NULL,
  failed_at BIGINT NULL,
  proof_mime VARCHAR(32) NULL,
  proof_data MEDIUMBLOB NULL,
  proof_uploaded_at BIGINT NULL,
  note VARCHAR(500) NULL,
  updated_at BIGINT NOT NULL,
  updated_by VARCHAR(40) NOT NULL,
  KEY idx_fin_withdrawal_received (received_at),
  KEY idx_fin_withdrawal_studio (studio_id),
  CONSTRAINT chk_fin_withdrawal_amount CHECK (gross_amount > 0 AND fee_amount >= 0 AND fee_amount <= gross_amount),
  CONSTRAINT fk_fin_withdrawal_studio FOREIGN KEY (studio_id) REFERENCES studios(id),
  CONSTRAINT fk_fin_withdrawal_account FOREIGN KEY (account_id) REFERENCES finance_bank_accounts(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS finance_expenses (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  paid_at BIGINT NOT NULL,
  category VARCHAR(80) NOT NULL,
  studio_id VARCHAR(40) NULL,
  account_id BIGINT UNSIGNED NOT NULL,
  amount BIGINT NOT NULL,
  note VARCHAR(500) NULL,
  correction_reason VARCHAR(500) NULL,
  updated_at BIGINT NOT NULL,
  updated_by VARCHAR(40) NOT NULL,
  KEY idx_fin_expense_paid (paid_at),
  CONSTRAINT chk_fin_expense_amount CHECK (amount > 0),
  CONSTRAINT fk_fin_expense_account FOREIGN KEY (account_id) REFERENCES finance_bank_accounts(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS suppliers (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  phone VARCHAR(30) NOT NULL,
  address VARCHAR(500) NOT NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  updated_by VARCHAR(40) NOT NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS finance_assets (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(160) NOT NULL,
  category ENUM('fixed','sample') NOT NULL,
  ownership ENUM('owned','borrowed','supplier_rental') NOT NULL DEFAULT 'owned',
  supplier_id BIGINT UNSIGNED NULL,
  inventory_ref VARCHAR(120) NULL UNIQUE,
  book_value BIGINT NULL,
  is_rented TINYINT(1) NOT NULL DEFAULT 0,
  acquired_at BIGINT NOT NULL,
  disposed_at BIGINT NULL,
  note VARCHAR(500) NULL,
  correction_reason VARCHAR(500) NULL,
  updated_at BIGINT NOT NULL,
  updated_by VARCHAR(40) NOT NULL,
  KEY idx_fin_asset_supplier (supplier_id),
  CONSTRAINT fk_fin_asset_supplier FOREIGN KEY (supplier_id) REFERENCES suppliers(id),
  CONSTRAINT chk_fin_asset_value CHECK (book_value IS NULL OR book_value >= 0)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS finance_bank_movements (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  kind ENUM('capital_in','asset_purchase','owner_draw','other_in','other_out','transfer') NOT NULL,
  from_account_id BIGINT UNSIGNED NULL,
  to_account_id BIGINT UNSIGNED NULL,
  amount BIGINT NOT NULL,
  occurred_at BIGINT NOT NULL,
  note VARCHAR(500) NOT NULL,
  updated_by VARCHAR(40) NOT NULL,
  KEY idx_fin_movement_time (occurred_at),
  CONSTRAINT chk_fin_movement_amount CHECK (amount > 0),
  CONSTRAINT fk_fin_movement_from FOREIGN KEY (from_account_id) REFERENCES finance_bank_accounts(id),
  CONSTRAINT fk_fin_movement_to FOREIGN KEY (to_account_id) REFERENCES finance_bank_accounts(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS finance_bank_reconciliations (
  month CHAR(7) NOT NULL,
  account_id BIGINT UNSIGNED NOT NULL,
  statement_balance BIGINT NOT NULL,
  confirmed_at BIGINT NOT NULL,
  confirmed_by VARCHAR(40) NOT NULL,
  PRIMARY KEY (month, account_id),
  CONSTRAINT fk_fin_recon_account FOREIGN KEY (account_id) REFERENCES finance_bank_accounts(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS finance_commission_openings (
  studio_id VARCHAR(40) PRIMARY KEY,
  opening_month CHAR(7) NOT NULL,
  pending_amount BIGINT NOT NULL DEFAULT 0,
  available_amount BIGINT NOT NULL DEFAULT 0,
  transfer_amount BIGINT NOT NULL DEFAULT 0,
  confirmed_at BIGINT NOT NULL,
  confirmed_by VARCHAR(40) NOT NULL,
  note VARCHAR(500) NULL,
  CONSTRAINT fk_fin_open_studio FOREIGN KEY (studio_id) REFERENCES studios(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS finance_close_versions (
  month CHAR(7) NOT NULL,
  version INT NOT NULL,
  snapshot_json JSON NOT NULL,
  finalized_at BIGINT NOT NULL,
  finalized_by VARCHAR(40) NOT NULL,
  reopen_reason VARCHAR(500) NULL,
  PRIMARY KEY (month, version)
) ENGINE=InnoDB;
