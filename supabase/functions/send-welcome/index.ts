// send-welcome: fires via pg_net when a new profile is created.
// Sends a branded Wispy welcome email to the new user.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { sendEmail, welcomeEmail } from '../_shared/emails.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const { user_id } = await req.json()
    if (!user_id) return new Response(JSON.stringify({ error: 'user_id required' }), { status: 400, headers: corsHeaders })

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    )

    // Get user email from auth.users
    const { data: { user }, error: userErr } = await supabase.auth.admin.getUserById(user_id)
    if (userErr || !user?.email) {
      console.error('[send-welcome] user lookup failed:', userErr?.message)
      return new Response(JSON.stringify({ error: 'user not found' }), { status: 404, headers: corsHeaders })
    }

    // Get display name from profile
    const { data: profile } = await supabase.from('profiles').select('display_name').eq('id', user_id).maybeSingle()
    const displayName = profile?.display_name || user.user_metadata?.full_name || null

    const { subject, html } = welcomeEmail(displayName)
    const sent = await sendEmail({ to: user.email, subject, html })

    return new Response(JSON.stringify({ sent }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
  } catch (err) {
    console.error('[send-welcome] error:', err)
    return new Response(JSON.stringify({ error: String(err) }), { status: 500, headers: corsHeaders })
  }
})
