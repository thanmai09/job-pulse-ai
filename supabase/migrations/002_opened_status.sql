-- Add 'opened' status and opened_at timestamp so external link clicks do not count as confirmed applications.
alter table public.applications
  add column if not exists opened_at timestamptz;

do $$
declare
  c_name text;
begin
  select conname
  into c_name
  from pg_constraint
  where conrelid = 'public.applications'::regclass
    and contype = 'c'
    and pg_get_constraintdef(oid) like '%status%';

  if c_name is not null then
    execute format('alter table public.applications drop constraint %I', c_name);
  end if;
end $$;

alter table public.applications
  add constraint applications_status_check
  check (status in ('saved', 'opened', 'applied', 'interview'));

notify pgrst, 'reload schema';
