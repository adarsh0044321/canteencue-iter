-- ==============================================================================
-- CANTEEN CUE: SERVER-SIDE CHAT RETENTION & 7-DAY EXPIRY CLEANUP JOB
-- ==============================================================================
-- Run this script once in Supabase Dashboard -> SQL Editor -> New Query.
-- Enforces server-side 7-day data retention by deleting expired chat_sessions
-- (which cascades to chat_messages via ON DELETE CASCADE).
-- ==============================================================================

CREATE INDEX IF NOT EXISTS idx_chat_sessions_last_interaction
    ON public.chat_sessions(last_interaction);

CREATE OR REPLACE FUNCTION public.purge_expired_chat_sessions(
    retention_interval INTERVAL DEFAULT INTERVAL '7 days'
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    deleted_count INTEGER := 0;
BEGIN
    DELETE FROM public.chat_sessions
    WHERE COALESCE(last_interaction, created_at) < (NOW() - retention_interval);

    GET DIAGNOSTICS deleted_count = ROW_COUNT;
    RETURN deleted_count;
END;
$$;

REVOKE ALL ON FUNCTION public.purge_expired_chat_sessions(INTERVAL) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_expired_chat_sessions(INTERVAL) TO service_role;

-- Schedule hourly cleanup automatically when pg_cron is enabled in the Supabase project
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
        IF NOT EXISTS (
            SELECT 1 FROM cron.job WHERE jobname = 'canteencue-purge-expired-chats'
        ) THEN
            PERFORM cron.schedule(
                'canteencue-purge-expired-chats',
                '0 * * * *',
                'SELECT public.purge_expired_chat_sessions();'
            );
        END IF;
    END IF;
END $$;
