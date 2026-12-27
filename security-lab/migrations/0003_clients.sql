-- Tenant-scoped client CRM records for Al-Felah Digital Studio.
-- Client data is always filtered by the verified tenant membership in the API.

CREATE TABLE IF NOT EXISTS public.clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  name varchar(160) NOT NULL,
  contact_name varchar(160) NOT NULL DEFAULT '',
  email varchar(254),
  phone varchar(40) NOT NULL DEFAULT '',
  industry varchar(100) NOT NULL DEFAULT '',
  notes varchar(4000) NOT NULL DEFAULT '',
  status varchar(20) NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','inactive','archived')),
  created_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  updated_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (email IS NULL OR length(email) <= 254)
);

CREATE INDEX IF NOT EXISTS clients_tenant_status_updated_idx
  ON public.clients(tenant_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS clients_tenant_name_idx
  ON public.clients(tenant_id, lower(name));
