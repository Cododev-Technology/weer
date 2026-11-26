CREATE TABLE IF NOT EXISTS ai_audit_log (
  id BIGSERIAL PRIMARY KEY,
  user_id INT NOT NULL,
  api_key_id INT,
  tool VARCHAR(64) NOT NULL,
  arguments JSONB NOT NULL,
  is_error BOOLEAN NOT NULL,
  result TEXT NOT NULL,
  duration_ms INT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  CONSTRAINT fk_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_api_key FOREIGN KEY (api_key_id) REFERENCES api_keys(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS ai_audit_log_user_created ON ai_audit_log (user_id, created_at DESC);
