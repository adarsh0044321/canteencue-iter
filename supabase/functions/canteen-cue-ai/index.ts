// DEPRECATED LEGACY EDGE FUNCTION
// CanteenCue now serves AI via Cloudflare Pages Functions (/adaption and /gemini) with server-side protections.
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "https://canteencue-iter.pages.dev",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Vary": "Origin",
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  // Require valid authenticated Supabase user JWT (blocks unauthenticated abuse if still deployed)
  const authHeader = req.headers.get("Authorization") ?? "";
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  if (!authHeader.startsWith("Bearer ") || !supabaseUrl || !supabaseAnonKey) {
    return new Response(
      JSON.stringify({ success: false, error: "Endpoint deprecated. Authentication required." }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 401 }
    );
  }

  const authClient = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData, error: authErr } = await authClient.auth.getUser();
  if (authErr || !userData?.user) {
    return new Response(
      JSON.stringify({ success: false, error: "Invalid or expired user session." }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 401 }
    );
  }

  return new Response(
    JSON.stringify({
      success: false,
      error: "This legacy endpoint is retired. Use CanteenCue web endpoints (/adaption or /gemini).",
    }),
    { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 410 }
  );
});
