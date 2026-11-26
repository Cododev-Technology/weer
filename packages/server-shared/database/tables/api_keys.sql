-- API keys for connecting AI apps to weer, only their SHA-256 is saved
CREATE TABLE IF NOT EXISTS api_keys (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL,
  name VARCHAR(100) NOT NULL,
  key_hash CHAR(64) UNIQUE,
  key_prefix VARCHAR(16) NOT NULL,
  scopes TEXT[] NOT NULL,
  client_id VARCHAR(2000),
  redirect_uri VARCHAR(2000),
  code_hash CHAR(64) UNIQUE,
  code_challenge VARCHAR(128),
  code_expires_at TIMESTAMPTZ,
  refresh_hash CHAR(64) UNIQUE,
  expires_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  CONSTRAINT fk_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);