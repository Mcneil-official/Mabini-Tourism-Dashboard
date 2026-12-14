-- 064_manifest_verification_flow.sql
-- Aligns dive_manifests staff review with payment_transactions (Pending / Verified / Rejected + reason).
-- Separate from the operator lifecycle status ('active'/'done'), which the dashboard never writes.
-- Keeps verified (boolean) and verified_at (timestamptz) in sync for backward compatibility.
-- Idempotent: safe to re-run in Supabase SQL Editor.

alter table public.dive_manifests
  add column if not exists verification_status text not null default 'pending'
    check (verification_status in ('pending', 'verified', 'rejected'));

alter table public.dive_manifests
  add column if not exists rejection_reason text;

-- Backfill already-verified manifests so existing verified records stay Approved.
update public.dive_manifests
   set verification_status = 'verified'
 where verified = true
   and verification_status = 'pending';

-- Verification probe:
--   select column_name, column_default from information_schema.columns
--    where table_schema = 'public' and table_name = 'dive_manifests'
--      and column_name in ('verification_status', 'rejection_reason', 'verified', 'verified_at');
