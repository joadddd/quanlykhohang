import type { DashboardSummary } from '../../types/inventory';
import { supabase } from './client';

/**
 * Gọi RPC `get_dashboard_summary` tính trực tiếp trên PostgreSQL
 * (không bị giới hạn 1.000 dòng PostgREST, theo múi giờ Asia/Ho_Chi_Minh).
 */
export async function getDashboardSummary(
  fromDate: string | null = null,
  toDate: string | null = null
): Promise<DashboardSummary> {
  const { data, error } = await supabase.rpc('get_dashboard_summary', {
    p_from_date: fromDate,
    p_to_date: toDate,
  });

  if (error) {
    throw new Error(error.message);
  }
  return data as DashboardSummary;
}
