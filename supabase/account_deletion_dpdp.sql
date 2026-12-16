-- ==============================================================================
-- CANTEEN CUE: DPDP ACT COMPLIANCE, CONSENT LOGS & 7-DAY SOFT-DELETE SCHEMA
-- ==============================================================================
-- Run this once in Supabase Dashboard -> SQL Editor -> New Query.
-- Enables:
--   1. public.account_deletion_requests (7-day recoverable grace period)
--   2. public.user_consent_logs (DPDP consent audit trail)
--   3. public.purge_due_deleted_accounts() + hourly pg_cron job
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.account_deletion_requests (
    user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    scheduled_purge_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '7 days'),
    cancelled_at TIMESTAMPTZ,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'cancelled')),
    reason TEXT CHECK (reason IS NULL OR char_length(reason) <= 500),
    source_channel TEXT DEFAULT 'web' CHECK (source_channel IN ('web', 'android', 'web_portal')),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_account_deletion_scheduled
    ON public.account_deletion_requests(scheduled_purge_at)
    WHERE status = 'pending';

ALTER TABLE public.account_deletion_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own deletion request" ON public.account_deletion_requests;
CREATE POLICY "Users can view own deletion request" ON public.account_deletion_requests
    FOR SELECT TO authenticated
    USING (auth.uid() = user_id);

-- Mutations go strictly through Cloudflare /account using SUPABASE_SERVICE_ROLE_KEY
REVOKE INSERT, UPDATE, DELETE ON public.account_deletion_requests FROM anon, authenticated;

-- ------------------------------------------------------------------------------
-- DPDP Consent Audit Log Table
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.user_consent_logs (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    consent_version TEXT NOT NULL CHECK (char_length(consent_version) BETWEEN 1 AND 32),
    accepted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    channel TEXT NOT NULL DEFAULT 'web' CHECK (channel IN ('web', 'android')),
    scopes TEXT[] NOT NULL DEFAULT ARRAY['account_auth', 'chat_sync_7d']
);

CREATE INDEX IF NOT EXISTS idx_user_consent_logs_user_id
    ON public.user_consent_logs(user_id);

ALTER TABLE public.user_consent_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own consent logs" ON public.user_consent_logs;
CREATE POLICY "Users can view own consent logs" ON public.user_consent_logs
    FOR SELECT TO authenticated
    USING (auth.uid() = user_id);

REVOKE INSERT, UPDATE, DELETE ON public.user_consent_logs FROM anon, authenticated;

-- ------------------------------------------------------------------------------
-- Automated 7-Day Grace Period Purge Function (SECURITY DEFINER)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.purge_due_deleted_accounts()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    due_rec RECORD;
    purged_count INTEGER := 0;
BEGIN
    FOR due_rec IN
        SELECT user_id, lower(email) AS normalized_email
        FROM public.account_deletion_requests
        WHERE status = 'pending'
          AND scheduled_purge_at <= NOW()
    LOOP
        DELETE FROM public.support_tickets
        WHERE lower(email) = due_rec.normalized_email;

        DELETE FROM public.product_reviews
        WHERE user_id = due_rec.user_id;

        DELETE FROM public.chat_sessions
        WHERE user_id = due_rec.user_id
           OR (user_id IS NULL AND lower(user_name) = due_rec.normalized_email);

        DELETE FROM auth.users
        WHERE id = due_rec.user_id;

        purged_count := purged_count + 1;
    END LOOP;

    RETURN purged_count;
END;
$$;

REVOKE ALL ON FUNCTION public.purge_due_deleted_accounts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_due_deleted_accounts() TO service_role;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
        IF NOT EXISTS (
            SELECT 1 FROM cron.job WHERE jobname = 'canteencue-purge-due-accounts'
        ) THEN
            PERFORM cron.schedule(
                'canteencue-purge-due-accounts',
                '15 * * * *',
                'SELECT public.purge_due_deleted_accounts();'
            );
        END IF;
    END IF;
END $$;
