import { lazy, Suspense, useEffect, useState } from "react";

import { Link, useLocation } from "react-router";
import { useSidebar } from "../context/SidebarContext";
import LanguageToggleButton from "../components/common/LanguageToggleButton";
import { ThemeToggleButton } from "../components/common/ThemeToggleButton";
import NotificationDropdown from "../components/header/NotificationDropdown";

const GlobalSearch = lazy(() => import("../components/common/GlobalSearch"));
import UserDropdown from "../components/header/UserDropdown";
import { useT } from "../lib/i18n/context";
import { PlusIcon } from "../icons";
import { useQuickCreate } from "../context/QuickCreateContext";
import { useOptionalApp } from "../context/AppContext";
import { hasAccess } from "../types/roles";
import GlobalAiTrigger from "../components/ai/GlobalAiTrigger";
import { useOptionalGlobalAi } from "../context/GlobalAiBridge";
import { resolveAiContextFromLocation } from "../lib/aiContextResolver";

const AppHeader: React.FC = () => {
  const [isApplicationMenuOpen, setApplicationMenuOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);

  const { isMobileOpen, toggleSidebar, toggleMobileSidebar, activeScope } = useSidebar();
  const appCtx = useOptionalApp();
  const ai = useOptionalGlobalAi();
  const isAiDocked = Boolean(ai?.isPanelOpen && ai.canDock && !ai.isExpanded);
  const canCreate = appCtx === null ? true : hasAccess("agent", appCtx.userContext?.role);
  const { t } = useT();
  const { openQuickCreate } = useQuickCreate();
  const location = useLocation();
  const routeCtx = resolveAiContextFromLocation(location.pathname, location.search);
  const moduleTitles = (t.aiAssistant?.modules || {}) as Record<string, string>;
  const routeContextLabel =
    routeCtx.module === "dashboard" && location.pathname.startsWith("/home")
      ? t.nav.hub
      : moduleTitles[routeCtx.module] || "";

  const hasSidebar = activeScope !== null;

  const handleToggle = () => {
    if (window.innerWidth >= 1024) {
      toggleSidebar();
    } else {
      toggleMobileSidebar();
    }
  };

  const toggleApplicationMenu = () => {
    setApplicationMenuOpen(!isApplicationMenuOpen);
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "k") {
        event.preventDefault();
        setIsSearchOpen(true);
      }
    };

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  return (
    <header data-testid="app-header" className="sticky top-0 flex w-full bg-white/95 backdrop-blur-xs border-b border-gray-200 z-[var(--z-shell)] dark:border-gray-800 dark:bg-gray-900/95">
      <div className="flex min-w-0 flex-col items-center justify-between grow lg:flex-row lg:gap-5 lg:px-5 lg:@max-[31rem]/workspace:flex-col lg:@max-[31rem]/workspace:items-stretch lg:@min-[75rem]/workspace:px-6">
        <div className="flex items-center justify-between w-full min-w-0 gap-2 px-3 py-3 border-b border-gray-200 dark:border-gray-800 sm:gap-4 lg:flex-1 lg:justify-normal lg:border-b-0 lg:px-0 lg:py-3.5">
          {hasSidebar && (
          <button
            className="flex shrink-0 items-center justify-center w-10 h-10 text-gray-500 border border-gray-200 rounded-lg dark:border-gray-800 lg:flex dark:text-gray-400 lg:h-10 lg:w-10 hover:bg-gray-100 dark:hover:bg-gray-800"
            onClick={handleToggle}
            aria-label={t.nav.toggleSidebar}
          >
            {isMobileOpen ? (
              <svg
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
              >
                <path
                  fillRule="evenodd"
                  clipRule="evenodd"
                  d="M6.21967 7.28131C5.92678 6.98841 5.92678 6.51354 6.21967 6.22065C6.51256 5.92775 6.98744 5.92775 7.28033 6.22065L11.999 10.9393L16.7176 6.22078C17.0105 5.92789 17.4854 5.92788 17.7782 6.22078C18.0711 6.51367 18.0711 6.98855 17.7782 7.28144L13.0597 12L17.7782 16.7186C18.0711 17.0115 18.0711 17.4863 17.7782 17.7792C17.4854 18.0721 17.0105 18.0721 16.7176 17.7792L11.999 13.0607L7.28033 17.7794C6.98744 18.0722 6.51256 18.0722 6.21967 17.7794C5.92678 17.4865 5.92678 17.0116 6.21967 16.7187L10.9384 12L6.21967 7.28131Z"
                  fill="currentColor"
                />
              </svg>
            ) : (
              <svg
                width="16"
                height="12"
                viewBox="0 0 16 12"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
              >
                <path
                  fillRule="evenodd"
                  clipRule="evenodd"
                  d="M0.583252 1C0.583252 0.585788 0.919038 0.25 1.33325 0.25H14.6666C15.0808 0.25 15.4166 0.585786 15.4166 1C15.4166 1.41421 15.0808 1.75 14.6666 1.75L1.33325 1.75C0.919038 1.75 0.583252 1.41422 0.583252 1ZM0.583252 11C0.583252 10.5858 0.919038 10.25 1.33325 10.25L14.6666 10.25C15.0808 10.25 15.4166 10.5858 15.4166 11C15.4166 11.4142 15.0808 11.75 14.6666 11.75L1.33325 11.75C0.919038 11.75 0.583252 11.4142 0.583252 11ZM1.33325 5.25C0.919038 5.25 0.583252 5.58579 0.583252 6C0.583252 6.41421 0.919038 6.75 1.33325 6.75L7.99992 6.75C8.41413 6.75 8.74992 6.41421 8.74992 6C8.74992 5.58579 8.41413 5.25 7.99992 5.25L1.33325 5.25Z"
                  fill="currentColor"
                />
              </svg>
            )}
            {/* Cross Icon */}
          </button>
          )}

          <Link to="/home" className="flex items-center gap-2 lg:hidden">
            <img
              src="/images/brand/travline-icon.svg"
              alt="Travline"
              className="h-8 w-8 shrink-0 rounded-lg object-contain"
            />
            <span className="text-lg font-bold text-gray-900 dark:text-white">
              Travline
            </span>
          </Link>

          <button
            onClick={() => setIsSearchOpen(true)}
            className="flex items-center justify-center w-10 h-10 text-gray-500 rounded-lg hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800 lg:hidden"
            aria-label={t.globalSearch?.placeholder || "Search"}
          >
            <svg className="size-5 fill-current" width="20" height="20" viewBox="0 0 20 20" fill="none">
              <path fillRule="evenodd" clipRule="evenodd" d="M3.04175 9.37363C3.04175 5.87693 5.87711 3.04199 9.37508 3.04199C12.8731 3.04199 15.7084 5.87693 15.7084 9.37363C15.7084 12.8703 12.8731 15.7053 9.37508 15.7053C5.87711 15.7053 3.04175 12.8703 3.04175 9.37363ZM9.37508 1.54199C5.04902 1.54199 1.54175 5.04817 1.54175 9.37363C1.54175 13.6991 5.04902 17.2053 9.37508 17.2053C11.2674 17.2053 13.003 16.5344 14.357 15.4176L17.177 18.238C17.4699 18.5309 17.9448 18.5309 18.2377 18.238C18.5306 17.9451 18.5306 17.4703 18.2377 17.1774L15.418 14.3573C16.5365 13.0033 17.2084 11.2669 17.2084 9.37363C17.2084 5.04817 13.7011 1.54199 9.37508 1.54199Z" fill="currentColor" />
            </svg>
          </button>

          <GlobalAiTrigger compact />

          {hasSidebar && (
          <button
            onClick={toggleApplicationMenu}
            aria-label={t.nav.openHeaderMenu}
            className="flex items-center justify-center w-10 h-10 text-gray-700 rounded-lg hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800 lg:hidden"
          >
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <path
                fillRule="evenodd"
                clipRule="evenodd"
                d="M5.99902 10.4951C6.82745 10.4951 7.49902 11.1667 7.49902 11.9951V12.0051C7.49902 12.8335 6.82745 13.5051 5.99902 13.5051C5.1706 13.5051 4.49902 12.8335 4.49902 12.0051V11.9951C4.49902 11.1667 5.1706 10.4951 5.99902 10.4951ZM17.999 10.4951C18.8275 10.4951 19.499 11.1667 19.499 11.9951V12.0051C19.499 12.8335 18.8275 13.5051 17.999 13.5051C17.1706 13.5051 16.499 12.8335 16.499 12.0051V11.9951C16.499 11.1667 17.1706 10.4951 17.999 10.4951ZM13.499 11.9951C13.499 11.1667 12.8275 10.4951 11.999 10.4951C11.1706 10.4951 10.499 11.1667 10.499 11.9951V12.0051C10.499 12.8335 11.1706 13.5051 11.999 13.5051C12.8275 13.5051 13.499 12.8335 13.499 12.0051V11.9951Z"
                fill="currentColor"
              />
            </svg>
          </button>
          )}

          <div className="hidden lg:flex items-center gap-3 min-w-0 flex-1">
            <button
              onClick={() => setIsSearchOpen(true)}
              data-testid="header-search"
              aria-label={t.globalSearch?.placeholder || "Search"}
              className="flex items-center gap-2.5 h-10 w-full min-w-10 max-w-[320px] rounded-lg border border-gray-200 bg-transparent py-2 pl-3 pr-2.5 text-sm text-gray-400 shadow-theme-xs placeholder:text-gray-400 focus:border-brand-300 focus:outline-hidden focus:ring-3 focus:ring-brand-500/10 dark:border-gray-800 dark:bg-white/[0.03] dark:text-white/90"
            >
              <svg className="fill-gray-500 dark:fill-gray-400 shrink-0" width="18" height="18" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path fillRule="evenodd" clipRule="evenodd" d="M3.04175 9.37363C3.04175 5.87693 5.87711 3.04199 9.37508 3.04199C12.8731 3.04199 15.7084 5.87693 15.7084 9.37363C15.7084 12.8703 12.8731 15.7053 9.37508 15.7053C5.87711 15.7053 3.04175 12.8703 3.04175 9.37363ZM9.37508 1.54199C5.04902 1.54199 1.54175 5.04817 1.54175 9.37363C1.54175 13.6991 5.04902 17.2053 9.37508 17.2053C11.2674 17.2053 13.003 16.5344 14.357 15.4176L17.177 18.238C17.4699 18.5309 17.9448 18.5309 18.2377 18.238C18.5306 17.9451 18.5306 17.4703 18.2377 17.1774L15.418 14.3573C16.5365 13.0033 17.2084 11.2669 17.2084 9.37363C17.2084 5.04817 13.7011 1.54199 9.37508 1.54199Z" fill="" />
              </svg>
              <span className="flex-1 truncate text-left">{t.globalSearch?.headerPlaceholder || "Search or type command..."}</span>
              <span className="hidden @min-[65rem]/workspace:inline-flex shrink-0 items-center gap-0.5 rounded border border-gray-200 bg-gray-50 px-1.5 py-0.5 text-[11px] text-gray-500 dark:border-gray-800 dark:bg-white/[0.03] dark:text-gray-400">
                <span>⌘</span>
                <span>K</span>
              </span>
            </button>
            {routeContextLabel && !isAiDocked && (
              <span data-testid="header-route-context"
                className="hidden @min-[72rem]/workspace:inline-flex shrink-0 items-center rounded-md bg-gray-100 px-2 py-1 text-xs font-medium text-gray-600 dark:bg-gray-800 dark:text-gray-300">
                {routeContextLabel}
              </span>
            )}
          </div>
        </div>
        <div
          className={`${
            isApplicationMenuOpen ? "flex" : "hidden"
          } items-center justify-between w-full gap-3 px-4 py-3 lg:w-auto lg:shrink-0 lg:gap-4 lg:@max-[31rem]/workspace:pb-2 lg:flex shadow-theme-md lg:justify-end lg:px-0 lg:py-0 lg:shadow-none`}
        >
          <div className="flex items-center gap-2.5 shrink-0">
            <div className="hidden lg:block">
              <GlobalAiTrigger />
            </div>
            {canCreate && (
              <button
                type="button"
                onClick={openQuickCreate}
                className="flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-brand-500 px-3 text-sm font-semibold text-white transition-colors hover:bg-brand-600 active:translate-y-px"
                aria-label={t.quickCreate.title}
              >
                <PlusIcon className="size-4 shrink-0" />
                <span className="hidden @min-[51rem]/workspace:inline whitespace-nowrap">{t.quickCreate.title}</span>
              </button>
            )}
            <ThemeToggleButton />
            <LanguageToggleButton />
            <NotificationDropdown />
          </div>
          <UserDropdown responsiveHeader />
        </div>
      </div>

      {isSearchOpen && (
        <Suspense fallback={null}>
          <GlobalSearch isOpen={isSearchOpen} onClose={() => setIsSearchOpen(false)} />
        </Suspense>
      )}
    </header>
  );
};

export default AppHeader;
