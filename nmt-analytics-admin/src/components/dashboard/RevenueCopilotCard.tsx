import { useState } from 'react';
import Button from '../ui/button/Button';
import { analyzeRevenueDrop, type RevenueAnalysisResponse } from '../../api/ai';
import { useApp } from '../../context/AppContext';
import { useToast } from '../../context/ToastContext';
import { useT } from '../../lib/i18n/context';
import { hasAccess } from '../../types/roles';
import { formatCurrency } from '../../utils/business';

interface RevenueCopilotCardProps {
  currency: string;
}

export default function RevenueCopilotCard({ currency }: RevenueCopilotCardProps) {
  const { userContext } = useApp();
  const { t, lang } = useT();
  const locale = lang === 'en' ? 'en-US' : 'bs-BA';
  const { success, error: toastError } = useToast();
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisData, setAnalysisData] = useState<RevenueAnalysisResponse | null>(null);

  if (!hasAccess('manager', userContext?.role)) {
    return null;
  }

  const c = t.integrations.copilot;
  const severityMap = (c.severity || {}) as Record<string, string>;

  const handleAnalyze = async () => {
    if (!dateFrom || !dateTo) return;
    setAnalyzing(true);
    setAnalysisData(null);
    try {
      const data = await analyzeRevenueDrop(dateFrom, dateTo, currency || undefined);
      setAnalysisData(data);
      success(c.analysisComplete);
    } catch {
      toastError(c.analysisFailed);
    } finally {
      setAnalyzing(false);
    }
  };

  const activeCurrency = analysisData?.currency || currency;
  const formatSafeMoney = (value: number | null | undefined) => {
    if (value === null || value === undefined || analysisData?.multiCurrency || !activeCurrency) {
      return t.reports.selectCurrency;
    }
    return formatCurrency(value, activeCurrency, locale);
  };

  return (
    <section
      data-testid="revenue-copilot-card"
      className="mb-8 rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-white/[0.03]"
    >
      <div className="mb-4 flex items-center gap-3">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-400">
          <svg className="size-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" />
          </svg>
        </div>
        <div>
          <h3 className="text-base font-semibold text-gray-900 dark:text-white">{c.title}</h3>
          <p className="text-xs text-gray-500 dark:text-gray-400">{c.subtitle}</p>
        </div>
      </div>

      <div className="mb-4 grid grid-cols-1 items-end gap-3 md:grid-cols-3">
        <div>
          <label htmlFor="analytics-copilot-from" className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">
            {c.dateFrom}
          </label>
          <input
            id="analytics-copilot-from"
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-brand-500 focus:outline-hidden dark:border-gray-700 dark:bg-gray-900 dark:text-white"
          />
        </div>
        <div>
          <label htmlFor="analytics-copilot-to" className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">
            {c.dateTo}
          </label>
          <input
            id="analytics-copilot-to"
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-brand-500 focus:outline-hidden dark:border-gray-700 dark:bg-gray-900 dark:text-white"
          />
        </div>
        <Button onClick={handleAnalyze} disabled={analyzing || !dateFrom || !dateTo} className="w-full">
          {analyzing ? c.analyzing : c.analyzeButton}
        </Button>
      </div>

      <div
        className={`rounded-xl border p-4 transition-all ${
          analysisData
            ? 'border-brand-200 bg-brand-50/40 dark:border-brand-500/30 dark:bg-brand-500/10'
            : 'border-dashed border-gray-200 bg-gray-50/60 dark:border-gray-800 dark:bg-white/[0.02]'
        }`}
      >
        {analysisData ? (
          <div className="space-y-4">
            <h4 className="text-sm font-semibold text-gray-900 dark:text-white">{c.insightTitle}</h4>
            {analysisData.multiCurrency && analysisData.byCurrency && analysisData.byCurrency.length > 0 ? (
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                {analysisData.byCurrency.map((entry) => (
                  <div
                    key={entry.currency}
                    className="rounded-xl border border-gray-200 bg-white p-3.5 dark:border-gray-800 dark:bg-gray-900"
                  >
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="rounded-md bg-brand-50 px-2 py-0.5 text-xs font-bold text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">
                        {entry.currency}
                      </span>
                      {entry.metrics.revenue_change_pct !== null && (
                        <span
                          className={`text-xs font-semibold ${
                            entry.metrics.revenue_change_pct >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {entry.metrics.revenue_change_pct > 0 ? '+' : ''}
                          {entry.metrics.revenue_change_pct}% {c.vsPreviousPeriod}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div>
                        <span className="text-gray-500 dark:text-gray-400">{c.revenue}</span>
                        <div className="font-bold text-sm text-gray-900 dark:text-white">
                          {entry.metrics.revenue_current !== null
                            ? formatCurrency(entry.metrics.revenue_current, entry.currency, locale)
                            : '—'}
                        </div>
                      </div>
                      <div>
                        <span className="text-gray-500 dark:text-gray-400">{c.avgPayment}</span>
                        <div className="font-semibold text-sm text-gray-900 dark:text-white">
                          {entry.metrics.avg_payment_current !== null
                            ? formatCurrency(entry.metrics.avg_payment_current, entry.currency, locale)
                            : '—'}
                        </div>
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-gray-500 dark:text-gray-400">
                      <span>{c.paymentCount}: {entry.metrics.payment_count_current}</span>
                      <span>{c.failedPending}: {entry.metrics.failed_count_current} / {entry.metrics.pending_count_current}</span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-lg border border-gray-200 bg-white p-3 dark:border-gray-800 dark:bg-gray-900">
                <span className="text-[11px] font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">
                  {c.revenue}
                </span>
                <div className="mt-1 text-lg font-bold text-gray-900 dark:text-white">
                  {formatSafeMoney(analysisData.metrics.revenue_current)}
                </div>
                {analysisData.metrics.revenue_change_pct !== null && (
                  <div
                    className={`mt-1 text-xs ${
                      analysisData.metrics.revenue_change_pct >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {analysisData.metrics.revenue_change_pct > 0 ? '+' : ''}
                    {analysisData.metrics.revenue_change_pct}% {c.vsPreviousPeriod}
                  </div>
                )}
              </div>
              <div className="rounded-lg border border-gray-200 bg-white p-3 dark:border-gray-800 dark:bg-gray-900">
                <span className="text-[11px] font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">
                  {c.paymentCount}
                </span>
                <div className="mt-1 text-lg font-bold text-gray-900 dark:text-white">
                  {analysisData.metrics.payment_count_current}
                </div>
                <div className="mt-1 text-xs text-gray-400">
                  {c.previousPeriod} {analysisData.metrics.payment_count_previous}
                </div>
              </div>
              <div className="rounded-lg border border-gray-200 bg-white p-3 dark:border-gray-800 dark:bg-gray-900">
                <span className="text-[11px] font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">
                  {c.avgPayment}
                </span>
                <div className="mt-1 text-lg font-bold text-gray-900 dark:text-white">
                  {formatSafeMoney(analysisData.metrics.avg_payment_current)}
                </div>
                <div className="mt-1 text-xs text-gray-400">
                  {c.vsLabel} {formatSafeMoney(analysisData.metrics.avg_payment_previous)}
                </div>
              </div>
              <div className="rounded-lg border border-gray-200 bg-white p-3 dark:border-gray-800 dark:bg-gray-900">
                <span className="text-[11px] font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">
                  {c.failedPending}
                </span>
                <div className="mt-1 text-lg font-bold text-gray-900 dark:text-white">
                  {analysisData.metrics.failed_count_current} / {analysisData.metrics.pending_count_current}
                </div>
                <div className="mt-1 text-xs text-gray-400">
                  {c.previousShort} {analysisData.metrics.failed_count_previous} / {analysisData.metrics.pending_count_previous}
                </div>
              </div>
            </div>
            )}
            {analysisData.signals.length > 0 ? (
              <div className="space-y-2">
                {analysisData.signals.map((signal, idx) => (
                  <div
                    key={idx}
                    className={`rounded-lg border border-gray-200 border-l-4 bg-white p-3 dark:border-gray-800 dark:bg-gray-900 ${
                      signal.severity === 'high'
                        ? 'border-l-error-500'
                        : signal.severity === 'medium'
                        ? 'border-l-amber-500'
                        : 'border-l-brand-500'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-gray-900 dark:text-white">{signal.title}</p>
                        <p className="mt-0.5 text-xs text-gray-600 dark:text-gray-400">{signal.explanation}</p>
                      </div>
                      <span className="rounded bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-700 dark:bg-gray-800 dark:text-gray-300">
                        {severityMap[signal.severity] || signal.severity}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs italic text-gray-500 dark:text-gray-400">{c.noSignals}</p>
            )}
          </div>
        ) : (
          <p className="text-center text-xs text-gray-500 dark:text-gray-400">{c.emptyPrompt}</p>
        )}
      </div>
    </section>
  );
}
