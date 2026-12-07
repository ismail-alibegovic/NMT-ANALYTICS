import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import PageMeta from '../components/common/PageMeta';
import Badge from '../components/ui/badge/Badge';
import Button from '../components/ui/button/Button';
import Input from '../components/form/input/InputField';
import EmptyState from '../components/ui/EmptyState';
import {
  ArrowRightIcon,
  ChevronLeftIcon,
  GraduationCapIcon,
  SparklesIcon,
} from '../icons';
import { useOptionalGlobalAi } from '../context/GlobalAiBridge';
import { useT } from '../lib/i18n/context';

type RoleFilter = 'all' | 'director' | 'manager' | 'agent' | 'operations';
type CategoryFilter = 'all' | 'setup' | 'sales' | 'operations' | 'finance' | 'documents' | 'ai' | 'security';

interface AcademyGuide {
  id: string;
  category: string;
  roles: string[];
  title: string;
  summary: string;
  steps: string[];
  tip: string;
  route: string;
  routeLabel: string;
}

export default function Academy() {
  const { t } = useT();
  const ai = useOptionalGlobalAi();
  const a = t.academy as {
    pageTitle: string;
    pageDescription: string;
    searchPlaceholder: string;
    roleFilterLabel: string;
    roles: Record<RoleFilter, string>;
    categories: Record<CategoryFilter, string>;
    stepsLabel: string;
    stepsCount: string;
    tipLabel: string;
    openModuleLabel: string;
    readGuide: string;
    backToGuides: string;
    askAiButton: string;
    askAiPromptPrefix: string;
    emptyTitle: string;
    emptyDescription: string;
    resetFilters: string;
    guides: AcademyGuide[];
  };

  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [selectedGuideId, setSelectedGuideId] = useState<string | null>(null);

  const roleKeys: RoleFilter[] = ['all', 'director', 'manager', 'agent', 'operations'];
  const categoryKeys: CategoryFilter[] = ['all', 'setup', 'sales', 'operations', 'finance', 'documents', 'ai', 'security'];

  const filteredGuides = useMemo(() => {
    const q = search.trim().toLowerCase();
    return a.guides.filter((g) => {
      if (roleFilter !== 'all' && !g.roles.includes(roleFilter)) return false;
      if (categoryFilter !== 'all' && g.category !== categoryFilter) return false;
      if (!q) return true;
      const haystack = [g.title, g.summary, g.tip, ...g.steps].join(' ').toLowerCase();
      return haystack.includes(q);
    });
  }, [a.guides, search, roleFilter, categoryFilter]);

  const selectedGuide = useMemo(
    () => (selectedGuideId ? a.guides.find((g) => g.id === selectedGuideId) || null : null),
    [a.guides, selectedGuideId],
  );

  const resetFilters = () => {
    setSearch('');
    setRoleFilter('all');
    setCategoryFilter('all');
  };

  const handleAskAi = (guide: AcademyGuide) => {
    if (!ai) return;
    ai.openPanel();
    const prompt = `${a.askAiPromptPrefix} "${guide.title}" — ${guide.summary}`;
    void ai.sendMessage(prompt);
  };

  if (selectedGuide) {
    const categoryLabel = a.categories[selectedGuide.category as CategoryFilter] || selectedGuide.category;
    return (
      <div className="space-y-6">
        <PageMeta title={`${selectedGuide.title} | ${a.pageTitle}`} description={selectedGuide.summary} />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setSelectedGuideId(null)}
            className="inline-flex items-center gap-1.5"
          >
            <ChevronLeftIcon className="h-4 w-4" />
            {a.backToGuides}
          </Button>
          <span className="text-xs font-medium text-gray-500 dark:text-gray-400">{a.pageTitle}</span>
        </div>

        <article className="rounded-xl border border-gray-200 bg-white p-6 shadow-xs dark:border-gray-800 dark:bg-gray-900 space-y-6">
          <div className="border-b border-gray-100 pb-5 dark:border-gray-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Badge color="info" size="sm">
                {categoryLabel}
              </Badge>
              <div className="flex flex-wrap gap-1.5">
                {selectedGuide.roles.map((r) => (
                  <span
                    key={r}
                    className="rounded-md bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-600 dark:bg-gray-800 dark:text-gray-300"
                  >
                    {a.roles[r as RoleFilter] || r}
                  </span>
                ))}
              </div>
            </div>
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{selectedGuide.title}</h1>
            <p className="text-sm leading-relaxed text-gray-600 dark:text-gray-300">{selectedGuide.summary}</p>
          </div>

          <div>
            <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
              {a.stepsLabel}
            </h2>
            <ol className="space-y-3">
              {selectedGuide.steps.map((step, idx) => (
                <li
                  key={idx}
                  className="flex items-start gap-3 rounded-lg border border-gray-100 bg-gray-50/70 p-3.5 text-sm text-gray-700 dark:border-gray-800 dark:bg-white/[0.02] dark:text-gray-200"
                >
                  <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-600 text-xs font-semibold text-white">
                    {idx + 1}
                  </span>
                  <span className="leading-relaxed">{step}</span>
                </li>
              ))}
            </ol>
          </div>

          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-200">
            <span className="font-semibold">{a.tipLabel}: </span>
            {selectedGuide.tip}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 pt-5 dark:border-gray-800">
            <Link
              to={selectedGuide.route}
              className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-brand-700"
            >
              {a.openModuleLabel}: {selectedGuide.routeLabel}
              <ArrowRightIcon className="h-4 w-4" />
            </Link>

            {ai?.canUseAi && (
              <Button
                type="button"
                variant="outline"
                onClick={() => handleAskAi(selectedGuide)}
                data-testid="academy-ask-ai-btn"
                className="inline-flex items-center gap-2"
              >
                <SparklesIcon className="h-4 w-4 text-brand-600 dark:text-brand-400" />
                {a.askAiButton}
              </Button>
            )}
          </div>
        </article>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageMeta title={`${a.pageTitle} | Travline`} description={a.pageDescription} />

      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-gray-200 pb-4 dark:border-gray-800">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-400">
            <GraduationCapIcon className="h-5 w-5" />
          </span>
          <div>
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{a.pageTitle}</h1>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{a.pageDescription}</p>
          </div>
        </div>
      </header>

      <div className="space-y-4 rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-900">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="w-full md:max-w-md">
            <Input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={a.searchPlaceholder}
              aria-label={a.searchPlaceholder}
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-xs font-medium text-gray-500 dark:text-gray-400">
              {a.roleFilterLabel}:
            </span>
            {roleKeys.map((rk) => (
              <button
                key={rk}
                type="button"
                onClick={() => setRoleFilter(rk)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  roleFilter === rk
                    ? 'bg-brand-600 text-white'
                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700'
                }`}
              >
                {a.roles[rk]}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 border-t border-gray-100 pt-3 dark:border-gray-800">
          {categoryKeys.map((ck) => (
            <button
              key={ck}
              type="button"
              onClick={() => setCategoryFilter(ck)}
              className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                categoryFilter === ck
                  ? 'border-brand-600 bg-brand-50 text-brand-700 dark:border-brand-400 dark:bg-brand-950/50 dark:text-brand-300'
                  : 'border-gray-200 text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-400 dark:hover:bg-gray-800'
              }`}
            >
              {a.categories[ck]}
            </button>
          ))}
        </div>
      </div>

      {filteredGuides.length === 0 ? (
        <div className="rounded-xl border border-gray-200 bg-white p-8 dark:border-gray-800 dark:bg-gray-900">
          <EmptyState
            title={a.emptyTitle}
            description={a.emptyDescription}
            action={{ label: a.resetFilters, onClick: resetFilters }}
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filteredGuides.map((guide) => {
            const categoryLabel = a.categories[guide.category as CategoryFilter] || guide.category;
            return (
              <section
                key={guide.id}
                className="flex flex-col justify-between rounded-xl border border-gray-200 bg-white p-5 transition hover:border-brand-200 hover:shadow-xs dark:border-gray-800 dark:bg-gray-900 dark:hover:border-brand-700/60"
              >
                <div>
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <Badge color="info" size="sm">
                      {categoryLabel}
                    </Badge>
                    <span className="text-xs text-gray-400 dark:text-gray-500">
                      {a.stepsCount.replace('{count}', String(guide.steps.length))}
                    </span>
                  </div>

                  <h2 className="text-base font-semibold text-gray-900 dark:text-white">{guide.title}</h2>
                  <p className="mt-1.5 text-sm leading-relaxed text-gray-600 dark:text-gray-300">{guide.summary}</p>
                </div>

                <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 pt-3.5 dark:border-gray-800">
                  <div className="flex flex-wrap gap-1">
                    {guide.roles.map((r) => (
                      <span
                        key={r}
                        className="rounded bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-600 dark:bg-gray-800 dark:text-gray-300"
                      >
                        {a.roles[r as RoleFilter] || r}
                      </span>
                    ))}
                  </div>

                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setSelectedGuideId(guide.id)}
                    data-testid={`academy-open-guide-${guide.id}`}
                    className="inline-flex items-center gap-1.5"
                  >
                    {a.readGuide}
                    <ArrowRightIcon className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
