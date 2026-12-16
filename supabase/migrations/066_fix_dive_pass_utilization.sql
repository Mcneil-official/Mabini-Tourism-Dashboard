-- 066_fix_dive_pass_utilization.sql
-- Ensures _to_dive_pass() reflects real dive pass utilization from manifest_divers
-- even when dive_pass_inventory.remaining_passes has not been decremented by the operator app.
-- Preserves public.is_to_staff() authorization guard from 063_secure_analytics_functions.sql.
-- Idempotent: safe to re-run in Supabase SQL Editor.

create or replace function public._to_dive_pass(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  result jsonb;
begin
  if not public.is_to_staff() then
    raise exception 'Unauthorized: staff access required' using errcode = '42501';
  end if;

  with bounds as (
    select
      (p_from::timestamp at time zone 'Asia/Manila') as start_ts,
      ((p_to + 1)::timestamp at time zone 'Asia/Manila') as end_ts,
      (now() at time zone 'Asia/Manila')::date as today,
      (p_from - (p_to - p_from + 1))::date as prev_from,
      (p_from - 1)::date as prev_to
  ),
  current_revenue as (
    select coalesce(sum(amount), 0)::numeric as total
    from public.payment_transactions, bounds b
    where lower(status) = 'verified'
      and created_at >= b.start_ts and created_at < b.end_ts
  ),
  prev_revenue as (
    select coalesce(sum(amount), 0)::numeric as total
    from public.payment_transactions, bounds b
    where lower(status) = 'verified'
      and (created_at at time zone 'Asia/Manila')::date between b.prev_from and b.prev_to
  ),
  manifest_usage as (
    select
      count(*) filter (where md.created_at >= b.start_ts and md.created_at < b.end_ts)::int as current_used,
      count(*) filter (where (md.created_at at time zone 'Asia/Manila')::date between b.prev_from and b.prev_to)::int as prev_used,
      count(*)::int as lifetime_used
    from public.manifest_divers md, bounds b
  ),
  lifetime as (
    select
      coalesce(sum(total_passes), 0)::int as purchased,
      coalesce(sum(remaining_passes), 0)::int as remaining,
      coalesce(sum(greatest(total_passes - remaining_passes, 0)), 0)::int as inv_used
    from public.dive_pass_inventory
  ),
  current_inv as (
    select i.*, greatest(coalesce(i.total_passes, 0) - coalesce(i.remaining_passes, 0), 0) as used
    from public.dive_pass_inventory i, bounds b
    where i.created_at >= b.start_ts and i.created_at < b.end_ts
  ),
  prev_inv as (
    select i.*, greatest(coalesce(i.total_passes, 0) - coalesce(i.remaining_passes, 0), 0) as used
    from public.dive_pass_inventory i, bounds b
    where (i.created_at at time zone 'Asia/Manila')::date between b.prev_from and b.prev_to
  ),
  effective_usage as (
    select
      greatest(coalesce((select sum(used) from current_inv), 0)::int, (select current_used from manifest_usage)) as credits_used,
      greatest(coalesce((select sum(used) from prev_inv), 0)::int, (select prev_used from manifest_usage)) as credits_used_prev,
      greatest((select inv_used from lifetime), (select lifetime_used from manifest_usage)) as lifetime_used,
      coalesce((select sum(total_passes) from current_inv), 0)::int as current_purchased
  ),
  pending_summary as (
    select
      count(*)::int as count,
      coalesce(sum(amount), 0)::numeric as amount,
      coalesce(max(b.today - (created_at at time zone 'Asia/Manila')::date), 0)::int as oldest_days
    from public.payment_transactions, bounds b
    where lower(status) = 'pending'
  ),
  revenue_daily as (
    select (created_at at time zone 'Asia/Manila')::date as date,
      coalesce(sum(amount), 0)::numeric as revenue
    from public.payment_transactions, bounds b
    where lower(status) = 'verified'
      and created_at >= b.start_ts and created_at < b.end_ts
    group by 1
  ),
  pass_tiers as (
    select
      coalesce(nullif(trim(pass_type), ''), 'Other') as type,
      coalesce(sum(total_passes), 0)::int as purchased,
      coalesce(sum(used), 0)::int as inv_used,
      coalesce(sum(amount), 0)::numeric as amount
    from current_inv
    group by 1
  )
  select jsonb_build_object(
    'revenue', (select total from current_revenue),
    'revenuePrev', (select total from prev_revenue),
    'creditsUsed', (select credits_used from effective_usage),
    'creditsUsedPrev', (select credits_used_prev from effective_usage),
    'lifetimeUsed', (select lifetime_used from effective_usage),
    'purchased', (select current_purchased from effective_usage),
    'remaining', greatest((select current_purchased from effective_usage) - (select credits_used from effective_usage), 0),
    'lifetimePurchased', (select purchased from lifetime),
    'lifetimeRemaining', greatest((select purchased from lifetime) - (select lifetime_used from effective_usage), 0),
    'pendingReceipts', (select count from pending_summary),
    'pendingAmount', (select amount from pending_summary),
    'oldestPendingReceiptDays', (select oldest_days from pending_summary),
    'dailyRevenue', coalesce((
      select jsonb_agg(jsonb_build_object('date', date, 'revenue', revenue) order by date)
      from revenue_daily
    ), '[]'::jsonb),
    'inventory', coalesce((
      select jsonb_agg(jsonb_build_object(
        'date', date, 'passType', pass_type, 'purchased', purchased,
        'remaining', remaining, 'amount', amount
      ) order by date)
      from (
        select (created_at at time zone 'Asia/Manila')::date as date,
          coalesce(nullif(trim(pass_type), ''), 'Other') as pass_type,
          coalesce(sum(total_passes), 0)::int as purchased,
          coalesce(sum(remaining_passes), 0)::int as remaining,
          coalesce(sum(amount), 0)::numeric as amount
        from current_inv group by 1, 2
      ) i
    ), '[]'::jsonb),
    'passTypes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'type', pt.type,
        'purchased', pt.purchased,
        'used', case
          when pt.inv_used > 0 then pt.inv_used
          when eu.current_purchased > 0 then round((pt.purchased::numeric / eu.current_purchased::numeric) * eu.credits_used)::int
          else 0
        end,
        'amount', pt.amount
      ) order by pt.type)
      from pass_tiers pt, effective_usage eu
    ), '[]'::jsonb)
  ) into result;

  return result;
end;
$$;

revoke all on function public._to_dive_pass(date, date) from public, anon, authenticated;
