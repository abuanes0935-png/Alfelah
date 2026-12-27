-- Preserve the previous project stage when archiving so restore is lossless.
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS archived_from_status varchar(24);
