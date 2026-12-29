import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? '';
const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? '';

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

// Chỉ sử dụng VITE_SUPABASE_URL và VITE_SUPABASE_ANON_KEY (tuyệt đối không dùng service_role key)
export const supabase: SupabaseClient = createClient(
  supabaseUrl || 'https://placeholder.supabase.co',
  supabaseAnonKey || 'placeholder-anon-key',
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  }
);

export const DEFAULT_PAGE_SIZE = 1000;

/**
 * Helper phân trang tự động dùng `.range()` để lấy trọn bộ dữ liệu
 * vượt giới hạn mặc định 1.000 dòng của PostgREST.
 */
export async function fetchAllPaginated<T>(
  fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  pageSize = DEFAULT_PAGE_SIZE
): Promise<T[]> {
  const results: T[] = [];
  let from = 0;

  while (true) {
    const to = from + pageSize - 1;
    const { data, error } = await fetchPage(from, to);
    if (error) {
      throw new Error(error.message);
    }
    const batch = data ?? [];
    results.push(...batch);
    if (batch.length < pageSize) {
      break;
    }
    from += pageSize;
  }

  return results;
}
