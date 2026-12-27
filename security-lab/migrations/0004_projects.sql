-- Projects and service delivery pipeline, tenant-scoped.
CREATE TABLE IF NOT EXISTS public.projects (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
 client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE RESTRICT,
 name varchar(180) NOT NULL,
 service_type varchar(100) NOT NULL DEFAULT '',
 description varchar(3000) NOT NULL DEFAULT '',
 status varchar(24) NOT NULL DEFAULT 'lead' CHECK (status IN ('lead','quoted','approved','in_progress','review','completed','on_hold','cancelled','archived')),
 budget numeric(14,2) NOT NULL DEFAULT 0 CHECK (budget >= 0),
 amount_paid numeric(14,2) NOT NULL DEFAULT 0 CHECK (amount_paid >= 0 AND amount_paid <= budget),
 currency varchar(3) NOT NULL DEFAULT 'ETB' CHECK (currency IN ('ETB','USD','SAR')),
 due_date date,
 created_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
 updated_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS projects_tenant_status_updated_idx ON public.projects(tenant_id,status,updated_at DESC);
CREATE INDEX IF NOT EXISTS projects_tenant_client_idx ON public.projects(tenant_id,client_id);
