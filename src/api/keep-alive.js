export default async function handler(req, res) {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseKey) {
    return res.status(500).json({
      ok: false,
      error: 'Configure VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY nas Environment Variables da Vercel.'
    });
  }

  try {
    const response = await fetch(`${supabaseUrl}/rest/v1/keep_alive?id=eq.1`, {
      method: 'PATCH',
      headers: {
        'apikey': supabaseKey,
        'Authorization': `Bearer ${supabaseKey}`,
        'Content-Type': 'application/json',
        'Prefer': 'return=representation'
      },
      body: JSON.stringify({ last_ping: new Date().toISOString() })
    });

    if (!response.ok) {
      const detalhe = await response.text();
      throw new Error(`Supabase respondeu ${response.status}: ${detalhe}`);
    }

    const data = await response.json();
    return res.status(200).json({ ok: true, status: 'Supabase ativo', data });
  } catch (error) {
    return res.status(500).json({ ok: false, error: error.message });
  }
}