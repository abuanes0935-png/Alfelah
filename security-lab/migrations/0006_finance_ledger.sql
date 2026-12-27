-- Tenant-scoped finance ledger for Al-Felah Digital Studio.
-- Existing project payments are carried forward as opening-balance income entries.
CREATE TABLE IF NOT EXISTS public.finance_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  entry_type varchar(10) NOT NULL CHECK (entry_type IN ('income','expense')),
  category varchar(100) NOT NULL,
  description varchar(2000) NOT NULL DEFAULT '',
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  currency varchar(3) NOT NULL CHECK (currency IN ('ETB','USD','SAR')),
  client_id uuid REFERENCES public.clients(id) ON DELETE RESTRICT,
  project_id uuid REFERENCES public.projects(id) ON DELETE RESTRICT,
  payment_method varchar(40) NOT NULL DEFAULT '',
  reference varchar(120) NOT NULL DEFAULT '',
  occurred_on date NOT NULL DEFAULT CURRENT_DATE,
  created_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
);
CREATE INDEX IF NOT EXISTS finance_entries_tenant_date_idx
  ON public.finance_entries(tenant_id, occurred_on DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS finance_entries_tenant_type_date_idx
  ON public.finance_entries(tenant_id, entry_type, occurred_on DESC);
CREATE INDEX IF NOT EXISTS finance_entries_tenant_project_idx
  ON public.finance_entries(tenant_id, project_id) WHERE project_id IS NOT NULL;

-- Preserve historical amounts already recorded on projects, without changing projects.
WITH carried AS (
  INSERT INTO public.finance_entries
    (tenant_id, entry_type, category, description, amount, currency, client_id, project_id, reference, occurred_on, created_by)
  SELECT p.tenant_id, 'income', 'Opening balance',
         'Opening balance carried forward from the existing project payment record.',
         p.amount_paid, p.currency, p.client_id, p.id,
         'PROJECT-OPENING-' || p.id::text, CURRENT_DATE, p.created_by
    FROM public.projects p
   WHERE p.amount_paid > 0
     AND NOT EXISTS (
       SELECT 1 FROM public.finance_entries f
        WHERE f.tenant_id = p.tenant_id
          AND f.reference = 'PROJECT-OPENING-' || p.id::text
     )
  RETURNING tenant_id, created_by, id, amount, currency, project_id
)
INSERT INTO public.audit_events(tenant_id,actor_user_id,event_type,target_type,target_id,details)
SELECT tenant_id,created_by,'finance.opening_balance_migrated','finance_entry',id::text,
       jsonb_build_object('amount',amount,'currency',currency,'projectId',project_id)
  FROM carried;
