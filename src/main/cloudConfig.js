// Public Supabase client configuration (protected by Postgres Row Level Security).
// Never store service_role keys or Cloudflare R2 secret keys here.
const CLOUD_CONFIG = {
  supabaseUrl: 'https://soiijmornuwrmbhtugte.supabase.co',
  supabasePublishableKey: 'sb_publishable_Ze1RfZkkkG4_cVdDUcMmxQ_agiruorM',
  // Optional Cloudflare R2 Worker URL (e.g. https://cardforge-media.<subdomain>.workers.dev).
  // When empty, CardForge automatically uses Supabase's private cardforge-media Storage bucket.
  defaultR2WorkerUrl: '',
  storageBucket: 'cardforge-media',
};

module.exports = { CLOUD_CONFIG };
