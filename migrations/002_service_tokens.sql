-- Service tokens table for OAuth token storage
CREATE TABLE IF NOT EXISTS service_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  service_name text NOT NULL,
  access_token text NOT NULL,
  refresh_token text,
  token_type text DEFAULT 'Bearer',
  scope text,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(tenant_id, service_name)
);

-- Performance indexes
CREATE INDEX IF NOT EXISTS idx_service_tokens_tenant_service 
ON service_tokens (tenant_id, service_name);

CREATE INDEX IF NOT EXISTS idx_service_tokens_expires 
ON service_tokens (expires_at) 
WHERE expires_at IS NOT NULL;

-- Optional: Service registry table for dynamic service management
CREATE TABLE IF NOT EXISTS service_registry (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_name text UNIQUE NOT NULL,
  adapter_class text NOT NULL,
  configuration jsonb,
  is_active boolean DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_service_registry_active 
ON service_registry (service_name) 
WHERE is_active = true;
