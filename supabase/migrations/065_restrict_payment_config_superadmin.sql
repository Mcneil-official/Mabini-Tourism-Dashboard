-- 065_restrict_payment_config_superadmin.sql
-- Restricts GCash payment QR uploads (payment-assets bucket) and payment_config writes
-- to Super Admin only. Public read access remains intact so operators and staff can view the QR.
-- Idempotent: safe to re-run in Supabase SQL Editor.

-- 1. Storage bucket 'payment-assets': Super Admin only for INSERT / UPDATE
drop policy if exists "Staff can upload payment assets" on storage.objects;
drop policy if exists "Superadmin can upload payment assets" on storage.objects;
create policy "Superadmin can upload payment assets"
  on storage.objects for insert
  with check (bucket_id = 'payment-assets' and public.is_to_superadmin());

drop policy if exists "Staff can update payment assets" on storage.objects;
drop policy if exists "Superadmin can update payment assets" on storage.objects;
create policy "Superadmin can update payment assets"
  on storage.objects for update
  using (bucket_id = 'payment-assets' and public.is_to_superadmin());

-- 2. public.payment_config: Super Admin only for INSERT / UPDATE
drop policy if exists "Staff can insert payment config" on public.payment_config;
drop policy if exists "Superadmin can insert payment config" on public.payment_config;
create policy "Superadmin can insert payment config"
  on public.payment_config for insert
  with check (public.is_to_superadmin());

drop policy if exists "Staff can update payment config" on public.payment_config;
drop policy if exists "Superadmin can update payment config" on public.payment_config;
create policy "Superadmin can update payment config"
  on public.payment_config for update
  using (public.is_to_superadmin());
