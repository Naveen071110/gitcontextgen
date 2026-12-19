import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';

export function isSupabaseConfigured(): boolean {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !key) return false;
  const k = key.trim().toLowerCase();
  if (
    supabaseUrl.includes('placeholder.supabase.co') ||
    supabaseUrl.trim() === '' ||
    k.includes('placeholder') ||
    k === 'placeholder_key' ||
    k === 'placeholder' ||
    k.includes('your_supabase')
  ) {
    return false;
  }
  try {
    const parsed = new URL(supabaseUrl);
    if (process.env.NODE_ENV === 'production') {
      return parsed.protocol === 'https:';
    }
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function getFetchUrlString(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  return input.url || '';
}

export async function createClient() {
  const cookieStore = await cookies();

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co';
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'placeholder_key';

  return createServerClient(
    supabaseUrl,
    supabaseAnonKey,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // The setAll method was called from a Server Component.
          }
        },
      },
      global: {
        fetch: (url, options = {}) => {
          if (getFetchUrlString(url).includes('placeholder.supabase.co')) {
            return Promise.reject(new Error('Supabase not configured (placeholder URL)'));
          }
          return fetch(url, {
            ...options,
            cache: 'no-store',
            signal: options.signal || AbortSignal.timeout(10000),
          });
        },
      },
    }
  );
}

export function isAdminSupabaseConfigured(): boolean {
  if (!isSupabaseConfigured()) return false;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!serviceKey) return false;
  const lower = serviceKey.toLowerCase();
  if (
    lower.includes('placeholder') ||
    lower.includes('your_supabase') ||
    lower.includes('your_service_role') ||
    lower.includes('i will add')
  ) {
    return false;
  }
  if (anonKey && serviceKey === anonKey) {
    return false;
  }
  return true;
}

export function createAdminClient() {
  if (!isSupabaseConfigured()) {
    const err = new Error('Database service unavailable: Supabase URL or configuration missing.') as Error & { status?: number };
    err.status = 503;
    throw err;
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();

  if (
    !serviceRoleKey ||
    serviceRoleKey.toLowerCase().includes('placeholder') ||
    serviceRoleKey.toLowerCase().includes('your_supabase') ||
    serviceRoleKey.toLowerCase().includes('your_service_role') ||
    serviceRoleKey.toLowerCase().includes('i will add') ||
    (anonKey && serviceRoleKey === anonKey)
  ) {
    const err = new Error(
      'Database admin client unavailable: SUPABASE_SERVICE_ROLE_KEY is missing or invalid; refusing to fall back to anonymous key.'
    ) as Error & { status?: number };
    err.status = 503;
    throw err;
  }

  return createSupabaseClient(supabaseUrl, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    global: {
      fetch: (url, options = {}) => {
        if (typeof url === 'string' && url.includes('placeholder.supabase.co')) {
          return Promise.reject(new Error('Supabase not configured (placeholder URL)'));
        }
        return fetch(url, {
          ...options,
          cache: 'no-store',
          signal: options.signal || AbortSignal.timeout(10000),
        });
      },
    },
  });
}
