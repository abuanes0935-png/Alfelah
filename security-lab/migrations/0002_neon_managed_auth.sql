-- Al-Felah Digital Studio application identity layer.
-- Neon Managed Better Auth owns credentials and sessions in neon_auth.
-- This migration adds only application profiles, tenant memberships and audit records.
-- It is safe to apply repeatedly to the target Neon branch.

CREATE TABLE IF NOT EXISTS public.tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar(160) NOT NULL,
  status varchar(20) NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','suspended','closed')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.users (
  id uuid PRIMARY KEY REFERENCES neon_auth."user"(id) ON DELETE RESTRICT,
  email_normalized varchar(254) NOT NULL UNIQUE,
  display_name varchar(160) NOT NULL,
  status varchar(20) NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','disabled','pending')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.tenant_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  role varchar(24) NOT NULL
    CHECK (role IN ('owner','admin','manager','staff','finance','viewer')),
  status varchar(20) NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','suspended','revoked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,user_id),
  UNIQUE (id,tenant_id,user_id)
);

CREATE INDEX IF NOT EXISTS tenant_memberships_user_status_idx
  ON public.tenant_memberships(user_id,status);
CREATE INDEX IF NOT EXISTS tenant_memberships_tenant_role_idx
  ON public.tenant_memberships(tenant_id,role,status);

CREATE TABLE IF NOT EXISTS public.audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid REFERENCES public.tenants(id) ON DELETE RESTRICT,
  actor_user_id uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  event_type varchar(100) NOT NULL,
  target_type varchar(80),
  target_id varchar(160),
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS audit_events_tenant_time_idx
  ON public.audit_events(tenant_id,created_at DESC);
CREATE INDEX IF NOT EXISTS audit_events_actor_time_idx
  ON public.audit_events(actor_user_id,created_at DESC);

CREATE OR REPLACE FUNCTION public.reject_audit_event_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_events are append-only';
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'audit_events_append_only'
      AND tgrelid = 'public.audit_events'::regclass
  ) THEN
    CREATE TRIGGER audit_events_append_only
    BEFORE UPDATE OR DELETE ON public.audit_events
    FOR EACH ROW EXECUTE FUNCTION public.reject_audit_event_mutation();
  END IF;
END
$$;
