import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import PageMeta from '../../components/common/PageMeta';
import PageToolbar from '../../components/ui/PageToolbar';
import Badge from '../../components/ui/badge/Badge';
import Button from '../../components/ui/button/Button';
import {
  CheckCircleIcon,
  CopyIcon,
  ExternalWorkspaceIcon,
  GlobeIcon,
  MailIcon,
  PlaneIcon,
  PlugInIcon,
  ShieldCheckIcon,
  SparklesIcon,
  WalletIcon,
} from '../../icons';
import { useToast } from '../../context/ToastContext';
import { useApp } from '../../context/AppContext';
import { useT } from '../../lib/i18n/context';
import { formatDate } from '../../utils/business';
import {
  getETuristaHistory,
  getETuristaStatus,
  submitETurista,
  type ETuristaSubmission,
} from '../../api/eturista';
import { getDepartures, type Departure } from '../../api/departures';

const Integrations = () => {
  const { t, lang } = useT();
  const locale = lang === 'en' ? 'en-US' : 'bs-BA';
  const i = t.integrations;
  const w = i.widget;
  const { success, error: toastError } = useToast();
  const { userContext } = useApp();

  const orgId = userContext?.org?.id || '';
  const configuredOrigin = (import.meta.env.VITE_PUBLIC_WIDGET_ORIGIN as string | undefined)?.trim().replace(/\/+$/, '');
  const runtimeOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const publicOrigin = configuredOrigin || runtimeOrigin;
  const isVercelPreviewOrigin = Boolean(publicOrigin && /\.vercel\.app$/i.test(publicOrigin));

  const [widgetLang, setWidgetLang] = useState<'bs' | 'en'>(lang === 'en' ? 'en' : 'bs');
  const [widgetPreviewDevice, setWidgetPreviewDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [copiedMode, setCopiedMode] = useState<'link' | 'embed' | null>(null);

  const widgetUrl = orgId ? `${publicOrigin}/api/public/${orgId}/widget?lang=${widgetLang}` : '';
  const embedCode = orgId
    ? `<!-- Travline Booking Widget -->\n<iframe src="${widgetUrl}" width="100%" height="620" frameborder="0" style="border:none;max-width:440px;margin:0 auto;display:block;border-radius:12px;"></iframe>`
    : '';

  const [eTuristaConfigured, setETuristaConfigured] = useState(false);
  const [eTuristaEndpoint, setETuristaEndpoint] = useState<string | null>(null);
  const [isETuristaSubmitting, setETuristaSubmitting] = useState(false);
  const [eTuristaHistory, setETuristaHistory] = useState<ETuristaSubmission[]>([]);
  const [eTuristaHistoryError, setETuristaHistoryError] = useState(false);
  const [departures, setDepartures] = useState<Departure[]>([]);
  const [selectedDepartureId, setSelectedDepartureId] = useState('');

  const copyToClipboard = async (text: string, mode: 'link' | 'embed') => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopiedMode(mode);
    setTimeout(() => setCopiedMode(null), 2000);
  };

  const loadComplianceState = useCallback(async () => {
    try {
      setETuristaHistoryError(false);
      const [statusRes, historyRes, depsRes] = await Promise.all([
        getETuristaStatus().catch(() => ({ configured: false, endpoint: null })),
        getETuristaHistory(),
        getDepartures({ status: 'active', limit: 50 }).catch(() => ({ data: [] as Departure[] })),
      ]);
      setETuristaConfigured(Boolean(statusRes?.configured));
      setETuristaEndpoint(statusRes?.endpoint || null);
      setETuristaHistory(historyRes);
      const depList = Array.isArray(depsRes?.data) ? depsRes.data : [];
      setDepartures(depList);
      setSelectedDepartureId((prev) => prev || depList[0]?.id || '');
    } catch {
      setETuristaHistoryError(true);
    }
  }, []);

  useEffect(() => {
    void loadComplianceState();
  }, [loadComplianceState]);

  const handleETuristaSubmit = async () => {
    if (!selectedDepartureId || !eTuristaConfigured || isETuristaSubmitting) return;
    setETuristaSubmitting(true);
    try {
      await submitETurista(selectedDepartureId);
      success(i.eTurista.submitSuccess);
      const history = await getETuristaHistory();
      setETuristaHistory(history);
    } catch {
      toastError(i.eTurista.submitError);
    } finally {
      setETuristaSubmitting(false);
    }
  };

  return (
    <>
      <PageMeta title={`${i.pageTitle} | Travline`} description={i.pageDescription} />

      <div className="space-y-6">
        <PageToolbar title={i.pageTitle} description={i.pageDescription} />

        {/* Website & Booking */}
        <section
          aria-labelledby="integrations-website-heading"
          className="rounded-xl border border-gray-200 bg-white p-5 dark:border-white/[0.06] dark:bg-white/[0.03]"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-gray-100 pb-4 dark:border-white/[0.06]">
            <div className="flex items-start gap-3">
              <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-400">
                <GlobeIcon className="h-5 w-5" />
              </span>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">
                    {i.categories.websiteBooking}
                  </span>
                  <Badge variant="light" color="success" size="sm">
                    {i.statuses.active}
                  </Badge>
                </div>
                <h2 id="integrations-website-heading" className="mt-0.5 text-lg font-bold text-gray-900 dark:text-white">
                  {w.title}
                </h2>
                <p className="text-sm text-gray-500 dark:text-gray-400">{w.subtitle}</p>
              </div>
            </div>

            <Link
              to="/public-forms"
              className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-700 transition hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-white/[0.05]"
            >
              {w.openPublicForms}
              <ExternalWorkspaceIcon className="h-3.5 w-3.5" />
            </Link>
          </div>

          {!orgId ? (
            <p className="mt-4 text-sm text-gray-400">{w.loadingOrg}</p>
          ) : (
            <div className="mt-4 grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="space-y-4 lg:col-span-6">
                {isVercelPreviewOrigin && !configuredOrigin && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-700/60 dark:bg-amber-900/20 dark:text-amber-200">
                    {w.previewOriginWarning}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <label htmlFor="widget-lang-select" className="text-xs font-medium text-gray-600 dark:text-gray-300">
                    {w.languageLabel}
                  </label>
                  <select
                    id="widget-lang-select"
                    value={widgetLang}
                    onChange={(e) => setWidgetLang(e.target.value === 'en' ? 'en' : 'bs')}
                    className="rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs text-gray-800 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                  >
                    <option value="bs">Bosanski (BS)</option>
                    <option value="en">English (EN)</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300">
                    {w.directLink}
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={widgetUrl}
                      className="flex-1 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 font-mono text-xs text-gray-700 dark:border-gray-700 dark:bg-white/[0.04] dark:text-gray-200"
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void copyToClipboard(widgetUrl, 'link')}
                      className="inline-flex items-center gap-1.5"
                    >
                      <CopyIcon className="h-3.5 w-3.5" />
                      {copiedMode === 'link' ? w.copied : w.copyLink}
                    </Button>
                    <a
                      href={widgetUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-9 items-center gap-1 rounded-lg border border-gray-200 px-2.5 text-xs font-medium text-gray-700 transition hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-white/[0.05]"
                      aria-label={w.directLink}
                    >
                      <ExternalWorkspaceIcon className="h-3.5 w-3.5" />
                    </a>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300">
                    {w.embedCode}
                  </label>
                  <textarea
                    readOnly
                    rows={3}
                    value={embedCode}
                    className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 font-mono text-xs text-gray-700 dark:border-gray-700 dark:bg-white/[0.04] dark:text-gray-200"
                  />
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-gray-500 dark:text-gray-400">{w.hint}</p>
                    <Button
                      size="sm"
                      onClick={() => void copyToClipboard(embedCode, 'embed')}
                      className="bg-brand-500 text-white hover:bg-brand-600"
                    >
                      {copiedMode === 'embed' ? w.copied : w.copyCode}
                    </Button>
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-gray-200 bg-gray-50/70 p-3 dark:border-gray-800 dark:bg-gray-900/40 lg:col-span-6">
                <div className="mb-2.5 flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-gray-700 dark:text-gray-200">{w.livePreviewTitle}</span>
                  <div className="inline-flex rounded-lg border border-gray-200 bg-white p-0.5 dark:border-gray-700 dark:bg-gray-900">
                    <button
                      type="button"
                      onClick={() => setWidgetPreviewDevice('desktop')}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                        widgetPreviewDevice === 'desktop'
                          ? 'bg-brand-600 text-white'
                          : 'text-gray-600 hover:text-gray-900 dark:text-gray-300'
                      }`}
                    >
                      {w.previewDesktop}
                    </button>
                    <button
                      type="button"
                      onClick={() => setWidgetPreviewDevice('mobile')}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                        widgetPreviewDevice === 'mobile'
                          ? 'bg-brand-600 text-white'
                          : 'text-gray-600 hover:text-gray-900 dark:text-gray-300'
                      }`}
                    >
                      {w.previewMobile}
                    </button>
                  </div>
                </div>
                <div className="flex justify-center overflow-hidden rounded-lg border border-gray-200 bg-white p-2 dark:border-gray-800 dark:bg-gray-950">
                  <iframe
                    title={w.title}
                    src={widgetUrl}
                    className={`h-[260px] rounded border-0 transition-all ${
                      widgetPreviewDevice === 'mobile' ? 'w-[340px] max-w-full' : 'w-full'
                    }`}
                  />
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Regulatory & Compliance — CIS / eTurista */}
        <section
          aria-labelledby="integrations-eturista-heading"
          className="rounded-xl border border-gray-200 bg-white p-5 dark:border-white/[0.06] dark:bg-white/[0.03]"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-gray-100 pb-4 dark:border-white/[0.06]">
            <div className="flex items-start gap-3">
              <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-400">
                <ShieldCheckIcon className="h-5 w-5" />
              </span>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">
                    {i.categories.regulatory}
                  </span>
                  <Badge variant="light" color={eTuristaConfigured ? 'success' : 'warning'} size="sm">
                    {eTuristaConfigured ? i.eTurista.endpointConfigured : i.eTurista.endpointNotConfigured}
                  </Badge>
                </div>
                <h2 id="integrations-eturista-heading" className="mt-0.5 text-lg font-bold text-gray-900 dark:text-white">
                  {i.eTurista.title}
                </h2>
                <p className="text-sm text-gray-500 dark:text-gray-400">{i.cards.eTuristaDesc}</p>
              </div>
            </div>

            <Link
              to="/settings"
              className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-700 transition hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-white/[0.05]"
            >
              {i.eTurista.configureInSettings}
            </Link>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-5">
              {eTuristaEndpoint ? (
                <div className="flex items-center gap-2 text-xs text-gray-600 dark:text-gray-300">
                  <CheckCircleIcon className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  <span className="font-medium">{i.eTurista.endpointLabel}:</span>
                  <code className="rounded bg-gray-100 px-1.5 py-0.5 dark:bg-white/[0.06]">{eTuristaEndpoint}</code>
                </div>
              ) : (
                <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-xs text-gray-600 dark:border-gray-800 dark:bg-white/[0.02] dark:text-gray-300">
                  {i.eTurista.manualFallbackNote}
                </div>
              )}

              <div>
                <label htmlFor="eturista-departure-select" className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">
                  {i.eTurista.selectDepartureLabel}
                </label>
                {departures.length === 0 ? (
                  <p className="text-xs text-gray-500 dark:text-gray-400">{i.eTurista.noDeparturesAvailable}</p>
                ) : (
                  <select
                    id="eturista-departure-select"
                    value={selectedDepartureId}
                    onChange={(e) => setSelectedDepartureId(e.target.value)}
                    className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-800 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                  >
                    <option value="">{i.eTurista.selectDeparturePlaceholder}</option>
                    {departures.map((dep) => (
                      <option key={dep.id} value={dep.id}>
                        {(dep.packages?.name || dep.packageName || dep.destination || dep.id)} — {formatDate(dep.depart_at, locale)}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <Button
                onClick={() => void handleETuristaSubmit()}
                disabled={isETuristaSubmitting || !eTuristaConfigured || !selectedDepartureId}
                className="w-full bg-brand-600 text-white hover:bg-brand-700 disabled:opacity-50"
              >
                {isETuristaSubmitting ? i.eTurista.submitting : i.eTurista.submitButton}
              </Button>
            </div>

            <div className="lg:col-span-7">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                {i.eTurista.historyTitle}
              </h3>
              {eTuristaHistoryError ? (
                <div className="rounded-lg border border-error-200 bg-error-50 p-3 text-xs text-error-700 dark:border-error-800 dark:bg-error-900/20 dark:text-error-300">
                  {i.eTurista.historyLoadError}
                </div>
              ) : eTuristaHistory.length === 0 ? (
                <div className="rounded-lg border border-gray-200 bg-gray-50 p-4 text-xs text-gray-500 dark:border-gray-800 dark:bg-white/[0.02] dark:text-gray-400">
                  {i.eTurista.historyEmpty}
                </div>
              ) : (
                <div className="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-800">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-gray-50 text-gray-500 dark:bg-white/[0.03] dark:text-gray-400">
                      <tr>
                        <th className="px-3 py-2 font-medium">{i.eTurista.colDate}</th>
                        <th className="px-3 py-2 font-medium">{i.eTurista.colGuests}</th>
                        <th className="px-3 py-2 font-medium">{i.eTurista.colStatus}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 dark:divide-white/[0.05]">
                      {eTuristaHistory.map((item) => (
                        <tr key={item.id}>
                          <td className="px-3 py-2 text-gray-700 dark:text-gray-200">
                            {formatDate((item as any).submittedAt || item.submissionDate || item.createdAt, locale)}
                          </td>
                          <td className="px-3 py-2 font-mono text-gray-800 dark:text-gray-100">{item.guestCount}</td>
                          <td className="px-3 py-2">
                            <span
                              className={`inline-block rounded px-2 py-0.5 text-[11px] font-semibold ${
                                item.responseStatus === 'success'
                                  ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300'
                                  : 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300'
                              }`}
                            >
                              {item.responseStatus === 'success' ? i.eTurista.statusSuccess : i.eTurista.statusError}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Communications, Payments, Suppliers & APIs */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="flex flex-col justify-between rounded-xl border border-gray-200 bg-white p-5 dark:border-white/[0.06] dark:bg-white/[0.03]">
            <div>
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-400">
                    <MailIcon className="h-4.5 w-4.5" />
                  </span>
                  <span className="text-xs font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">
                    {i.categories.communications}
                  </span>
                </div>
                <Badge variant="light" color="success" size="sm">
                  {i.statuses.available}
                </Badge>
              </div>
              <h3 className="text-base font-bold text-gray-900 dark:text-white">{i.channels.emailTitle}</h3>
              <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{i.channels.emailDesc}</p>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <Link
                to="/communications"
                className="inline-flex items-center rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-brand-700"
              >
                {i.channels.communicationCenterAction}
              </Link>
              <Link
                to="/settings"
                className="inline-flex items-center rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-700 transition hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-white/[0.05]"
              >
                {i.channels.emailSettingsAction}
              </Link>
            </div>
          </div>

          <div className="flex flex-col justify-between rounded-xl border border-gray-200 bg-white p-5 dark:border-white/[0.06] dark:bg-white/[0.03]">
            <div>
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-400">
                    <WalletIcon className="h-4.5 w-4.5" />
                  </span>
                  <span className="text-xs font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">
                    {i.categories.payments}
                  </span>
                </div>
                <Badge variant="light" color="info" size="sm">
                  {i.statuses.requiresSetup}
                </Badge>
              </div>
              <h3 className="text-base font-bold text-gray-900 dark:text-white">{i.channels.paymentsTitle}</h3>
              <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{i.channels.paymentsDesc}</p>
            </div>
            <div className="mt-4">
              <Link
                to="/settings"
                className="inline-flex items-center rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-700 transition hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-white/[0.05]"
              >
                {i.channels.paymentsSettingsAction}
              </Link>
            </div>
          </div>

          <div className="flex flex-col justify-between rounded-xl border border-gray-200 bg-white p-5 dark:border-white/[0.06] dark:bg-white/[0.03]">
            <div>
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-400">
                    <PlaneIcon className="h-4.5 w-4.5" />
                  </span>
                  <span className="text-xs font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">
                    {i.categories.suppliers}
                  </span>
                </div>
                <Badge variant="light" color="light" size="sm">
                  {i.statuses.planned}
                </Badge>
              </div>
              <h3 className="text-base font-bold text-gray-900 dark:text-white">{i.channels.suppliersTitle}</h3>
              <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{i.channels.suppliersDesc}</p>
            </div>
            <div className="mt-4">
              <Link
                to="/suppliers"
                className="inline-flex items-center rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-700 transition hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-white/[0.05]"
              >
                {i.channels.suppliersAction}
              </Link>
            </div>
          </div>

          <div className="flex flex-col justify-between rounded-xl border border-gray-200 bg-white p-5 dark:border-white/[0.06] dark:bg-white/[0.03]">
            <div>
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-400">
                    <PlugInIcon className="h-4.5 w-4.5" />
                  </span>
                  <span className="text-xs font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">
                    {i.categories.apiWebhooks}
                  </span>
                </div>
                <Badge variant="light" color="success" size="sm">
                  {i.statuses.active}
                </Badge>
              </div>
              <h3 className="text-base font-bold text-gray-900 dark:text-white">{i.channels.apiTitle}</h3>
              <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{i.channels.apiDesc}</p>
            </div>
            <div className="mt-4">
              <Link
                to="/public-forms"
                className="inline-flex items-center rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-700 transition hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-white/[0.05]"
              >
                {w.openPublicForms}
              </Link>
            </div>
          </div>
        </div>

        {/* Concise AI Settings Pointer */}
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-gray-200 bg-gray-50 p-4 dark:border-white/[0.06] dark:bg-white/[0.02]">
          <div className="flex items-start gap-3">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-400">
              <SparklesIcon className="h-4.5 w-4.5" />
            </span>
            <div>
              <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{i.aiPlatformBanner.title}</h3>
              <p className="text-xs text-gray-500 dark:text-gray-400">{i.aiPlatformBanner.desc}</p>
            </div>
          </div>
          <Link
            to="/settings/ai"
            className="inline-flex items-center rounded-lg border border-brand-200 bg-white px-3.5 py-2 text-xs font-medium text-brand-700 transition hover:bg-brand-50 dark:border-brand-700/60 dark:bg-gray-900 dark:text-brand-300 dark:hover:bg-brand-950/40"
          >
            {i.aiPlatformBanner.action}
          </Link>
        </div>
      </div>
    </>
  );
};

export default Integrations;
