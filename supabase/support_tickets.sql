-- ============================================================================
-- CanteenCue Support Tickets Schema (Supabase PostgreSQL + Row Level Security)
-- ============================================================================
-- Run this once in Supabase Dashboard -> SQL Editor -> New Query.
-- This stores support & contact submissions safely while blocking any public
-- read/modify access from unauthenticated browser clients.

CREATE TABLE IF NOT EXISTS public.support_tickets (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  email TEXT NOT NULL CHECK (char_length(email) BETWEEN 5 AND 254),
  category TEXT NOT NULL CHECK (category IN (
    'General Contact',
    'Bug / Technical Issue',
    'Menu / Price Fix',
    'Feature Suggestion'
  )),
  message TEXT NOT NULL CHECK (char_length(message) BETWEEN 10 AND 2000),
  source_origin TEXT,
  delivered_telegram BOOLEAN DEFAULT FALSE NOT NULL
);

ALTER TABLE public.support_tickets ENABLE ROW LEVEL SECURITY;

-- Only server-side /support Cloudflare Function (using SUPABASE_SERVICE_ROLE_KEY) should insert rows.
-- Public/anonymous browser clients CANNOT insert, read, update, or delete tickets directly via PostgREST.
DROP POLICY IF EXISTS "Allow support ticket inserts" ON public.support_tickets;
REVOKE INSERT, SELECT, UPDATE, DELETE ON public.support_tickets FROM anon, authenticated;
