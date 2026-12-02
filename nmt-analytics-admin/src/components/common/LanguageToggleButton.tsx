import { useT } from '../../lib/i18n/context';
import { GlobeIcon } from '../../icons';

export default function LanguageToggleButton() {
  const { lang, t, toggleLang } = useT();
  const label = lang === 'en' ? t.common.switchToBosnian : t.common.switchToEnglish;
  const activeCode = lang === 'en' ? 'EN' : 'BS';

  return (
    <button
      type="button"
      onClick={toggleLang}
      data-testid="language-toggle-btn"
      className="relative flex h-10 items-center justify-center gap-1.5 rounded-lg border border-gray-200 bg-white px-2.5 text-xs font-semibold text-gray-700 transition-colors hover:bg-gray-100 hover:text-gray-900 dark:border-gray-800 dark:bg-gray-900 dark:text-gray-300 dark:hover:bg-gray-800 dark:hover:text-white"
      title={label}
      aria-label={label}
    >
      <GlobeIcon className="size-3.5 text-gray-500 dark:text-gray-400" />
      <span>{activeCode}</span>
    </button>
  );
}
