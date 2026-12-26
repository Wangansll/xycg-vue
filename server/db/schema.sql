-- xycg-vue 新闻后台 MySQL 表结构（MySQL 8+ / MariaDB 10.5+）
-- 由 server/mysql-db.cjs 在首次请求时自动执行，也可通过 `npm run db:migrate` 手动执行。

CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(64) PRIMARY KEY,
  username VARCHAR(64) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  name VARCHAR(64) NOT NULL,
  role ENUM('admin', 'editor', 'user') NOT NULL DEFAULT 'editor',
  status TINYINT NOT NULL DEFAULT 1,
  last_login_at DATETIME NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sessions (
  id CHAR(64) PRIMARY KEY,
  user_id VARCHAR(64) NOT NULL,
  expires_at DATETIME NOT NULL,
  created_at DATETIME NOT NULL,
  last_seen_at DATETIME NOT NULL,
  ip VARCHAR(64) NULL,
  user_agent VARCHAR(255) NULL,
  INDEX idx_sessions_user (user_id),
  INDEX idx_sessions_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS news_categories (
  id VARCHAR(64) PRIMARY KEY,
  parent_id VARCHAR(64) NULL,
  name VARCHAR(128) NOT NULL,
  slug VARCHAR(128) NOT NULL UNIQUE,
  description VARCHAR(255) NULL,
  sort_order INT NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  INDEX idx_categories_parent (parent_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS news (
  id VARCHAR(64) PRIMARY KEY,
  title VARCHAR(300) NOT NULL,
  summary VARCHAR(1000) NOT NULL DEFAULT '',
  content MEDIUMTEXT NOT NULL,
  category_id VARCHAR(64) NOT NULL,
  author_id VARCHAR(64) NULL,
  author VARCHAR(128) NOT NULL DEFAULT '',
  source_name VARCHAR(160) NULL,
  source_url VARCHAR(1000) NULL,
  cover_url VARCHAR(1000) NULL,
  tags JSON NOT NULL,
  status ENUM('published', 'draft') NOT NULL DEFAULT 'published',
  featured TINYINT(1) NOT NULL DEFAULT 0,
  views INT UNSIGNED NOT NULL DEFAULT 0,
  published_at DATETIME NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  INDEX idx_news_status_published (status, published_at),
  INDEX idx_news_category_status (category_id, status, published_at),
  INDEX idx_news_author (author_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS news_comments (
  id VARCHAR(64) PRIMARY KEY,
  news_id VARCHAR(64) NOT NULL,
  parent_id VARCHAR(64) NULL,
  user_id VARCHAR(64) NULL,
  author VARCHAR(64) NOT NULL DEFAULT '本机访客',
  content VARCHAR(1000) NOT NULL,
  status ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'approved',
  created_at DATETIME NOT NULL,
  deleted_at DATETIME NULL,
  INDEX idx_comments_news (news_id, parent_id, created_at),
  INDEX idx_comments_status (status, created_at),
  INDEX idx_comments_user (user_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 账号联系方式：注册时完成邮箱验证后写入，用于登录与找回密码。
CREATE TABLE IF NOT EXISTS user_contacts (
  user_id VARCHAR(64) NOT NULL PRIMARY KEY,
  email VARCHAR(190) NULL,
  email_verified TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  UNIQUE KEY uq_contacts_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 邮箱验证码（数据库只存 sha256 摘要，10 分钟内有效）。
CREATE TABLE IF NOT EXISTS auth_codes (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  target VARCHAR(190) NOT NULL,
  purpose ENUM('register', 'reset', 'stepup', 'bind') NOT NULL DEFAULT 'register',
  code_hash CHAR(64) NOT NULL,
  expires_at DATETIME NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  used_at DATETIME NULL,
  created_at DATETIME NOT NULL,
  INDEX idx_auth_codes_target (target, purpose, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 第三方登录身份（QQ / 支付宝）与本站用户绑定。
CREATE TABLE IF NOT EXISTS oauth_identities (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  provider ENUM('qq', 'alipay') NOT NULL,
  open_id VARCHAR(190) NOT NULL,
  union_id VARCHAR(190) NULL,
  user_id VARCHAR(64) NOT NULL,
  nickname VARCHAR(100) NULL,
  created_at DATETIME NOT NULL,
  last_login_at DATETIME NULL,
  UNIQUE KEY uq_oauth_provider_openid (provider, open_id),
  INDEX idx_oauth_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 登录用户的个人数据云同步：每个用户一行整体 JSON 快照；revision 用于乐观并发控制（见 server/user-data.cjs）。
CREATE TABLE IF NOT EXISTS user_data (
  user_id VARCHAR(64) NOT NULL PRIMARY KEY,
  data JSON NOT NULL,
  revision INT UNSIGNED NOT NULL DEFAULT 1,
  deleted TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 管理员操作审计：只记录操作元数据，不记录密码、验证码、会话令牌或完整用户数据。
CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  actor_user_id VARCHAR(64) NULL,
  actor_username VARCHAR(64) NULL,
  action VARCHAR(64) NOT NULL,
  target_type VARCHAR(32) NULL,
  target_id VARCHAR(64) NULL,
  detail VARCHAR(500) NULL,
  ip VARCHAR(64) NULL,
  user_agent VARCHAR(255) NULL,
  created_at DATETIME NOT NULL,
  INDEX idx_audit_created (created_at),
  INDEX idx_audit_actor (actor_user_id, created_at),
  INDEX idx_audit_action (action, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 用户反馈 / 内容纠错：登录用户提交时关联 user_id，匿名也可以提交；后台可处理并留痕。
CREATE TABLE IF NOT EXISTS feedback (
  id VARCHAR(64) PRIMARY KEY,
  user_id VARCHAR(64) NULL,
  kind ENUM('bug', 'content', 'suggestion', 'other') NOT NULL DEFAULT 'other',
  content TEXT NOT NULL,
  contact VARCHAR(190) NULL,
  page_url VARCHAR(500) NULL,
  status ENUM('open', 'resolved', 'closed') NOT NULL DEFAULT 'open',
  admin_note VARCHAR(1000) NULL,
  reply VARCHAR(1000) NULL,
  replied_at DATETIME NULL,
  handled_by VARCHAR(64) NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  INDEX idx_feedback_status (status, created_at),
  INDEX idx_feedback_user (user_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 管理员两步验证（TOTP）：密钥加密存储；backup_codes 存一次性备用码哈希 JSON 数组。
CREATE TABLE IF NOT EXISTS admin_2fa (
  user_id VARCHAR(64) NOT NULL PRIMARY KEY,
  secret_enc VARCHAR(512) NULL,
  pending_secret_enc VARCHAR(512) NULL,
  enabled TINYINT(1) NOT NULL DEFAULT 0,
  backup_codes JSON NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 内容订阅偏好与退订 token：每用户一行；邮件通知使用已验证邮箱，站内通知不要求邮箱。
CREATE TABLE IF NOT EXISTS subscriptions (
  user_id VARCHAR(64) NOT NULL PRIMARY KEY,
  token VARCHAR(64) NOT NULL,
  news_in_app TINYINT(1) NOT NULL DEFAULT 0,
  news_email TINYINT(1) NOT NULL DEFAULT 0,
  feedback_email TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  UNIQUE KEY uq_subscriptions_token (token)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 站内通知中心：新闻更新、反馈回复、评论审核结果。source_id 用于防止同一来源重复通知。
CREATE TABLE IF NOT EXISTS notifications (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id VARCHAR(64) NOT NULL,
  kind ENUM('news', 'feedback', 'comment', 'system') NOT NULL DEFAULT 'system',
  title VARCHAR(200) NOT NULL,
  body VARCHAR(1000) NOT NULL DEFAULT '',
  link VARCHAR(500) NULL,
  source_id VARCHAR(100) NULL,
  read_at DATETIME NULL,
  created_at DATETIME NOT NULL,
  UNIQUE KEY uq_notifications_user_source (user_id, kind, source_id),
  INDEX idx_notifications_user_created (user_id, created_at),
  INDEX idx_notifications_user_unread (user_id, read_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 匿名/外部邮箱订阅：公开订阅 + 确认邮件双确认（double opt-in）+ 退订 token。
CREATE TABLE IF NOT EXISTS newsletter_subscriptions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  email VARCHAR(190) NOT NULL,
  status ENUM('pending', 'confirmed', 'unsubscribed') NOT NULL DEFAULT 'pending',
  confirm_token VARCHAR(64) NOT NULL,
  unsubscribe_token VARCHAR(64) NOT NULL,
  created_at DATETIME NOT NULL,
  confirmed_at DATETIME NULL,
  unsubscribed_at DATETIME NULL,
  updated_at DATETIME NOT NULL,
  UNIQUE KEY uq_newsletter_email (email),
  UNIQUE KEY uq_newsletter_confirm (confirm_token),
  UNIQUE KEY uq_newsletter_unsub (unsubscribe_token),
  INDEX idx_newsletter_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 邮件发件箱：通知邮件先入队，后台 worker 重试发送；不保存密码/验证码等敏感邮件。
CREATE TABLE IF NOT EXISTS email_outbox (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  dedupe_key VARCHAR(160) NULL,
  to_email VARCHAR(190) NOT NULL,
  subject VARCHAR(255) NOT NULL,
  body TEXT NOT NULL,
  kind VARCHAR(32) NOT NULL DEFAULT 'notification',
  status ENUM('pending', 'sending', 'sent', 'failed') NOT NULL DEFAULT 'pending',
  attempts INT UNSIGNED NOT NULL DEFAULT 0,
  max_attempts INT UNSIGNED NOT NULL DEFAULT 5,
  last_error VARCHAR(255) NULL,
  next_attempt_at DATETIME NOT NULL,
  sent_at DATETIME NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  UNIQUE KEY uq_outbox_dedupe (dedupe_key),
  INDEX idx_outbox_due (status, next_attempt_at),
  INDEX idx_outbox_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
