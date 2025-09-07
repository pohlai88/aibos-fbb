-- Enable pgcrypto for gen_random_uuid (safe no-op if already enabled)
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Core audit table (id default via pgcrypto)
CREATE TABLE IF NOT EXISTS audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text,
  user_id text,
  request_id text,
  trace_id text,
  action text NOT NULL,
  resource text NOT NULL,
  resource_id text,
  details jsonb,
  ip_address text,
  user_agent text,
  timestamp timestamptz NOT NULL DEFAULT now(),
  success boolean NOT NULL,
  error_message text
);

-- Useful indexes (idempotent)
CREATE INDEX IF NOT EXISTS idx_audit_logs_ts       ON audit_logs (timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_user     ON audit_logs (user_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_tenant   ON audit_logs (tenant_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action   ON audit_logs (action);
CREATE INDEX IF NOT EXISTS idx_audit_logs_resource ON audit_logs (resource);


