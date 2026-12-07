import { get } from './client';

export interface RevenueAnalysisMetrics {
    revenue_current: number | null;
    revenue_previous: number | null;
    revenue_change_pct: number | null;
    payment_count_current: number;
    payment_count_previous: number;
    avg_payment_current: number | null;
    avg_payment_previous: number | null;
    failed_count_current: number;
    failed_count_previous: number;
    pending_count_current: number;
    pending_count_previous: number;
    refunded_count_current: number;
    refunded_count_previous: number;
}

export interface RevenueAnalysisSignal {
    key: string;
    title: string;
    severity: 'low' | 'medium' | 'high';
    explanation: string;
    evidence: any;
}

export interface RevenueAnalysisResponse {
    period: { from: string; to: string };
    previous: { from: string; to: string };
    currency?: string | null;
    multiCurrency?: boolean;
    availableCurrencies?: string[];
    byCurrency?: Array<{
        currency: string;
        metrics: RevenueAnalysisMetrics;
        signals: RevenueAnalysisSignal[];
    }>;
    metrics: RevenueAnalysisMetrics;
    signals: RevenueAnalysisSignal[];
}

export async function analyzeRevenueDrop(from: string, to: string, currency?: string): Promise<RevenueAnalysisResponse> {
    const params = new URLSearchParams({ from, to });
    if (currency) params.set('currency', currency);
    const { data } = await get<RevenueAnalysisResponse>(`/ai/revenue-down?${params.toString()}`);
    return data;
}
