import { lazy, Suspense, useEffect, useRef } from "react";
import { SidebarProvider, useSidebar, scopeFromPath } from "../context/SidebarContext";
import { Outlet, useLocation } from "react-router";
import AppHeader from "./AppHeader";
import Backdrop from "./Backdrop";
import AppSidebar from "./AppSidebar";
import { QuickCreateProvider } from "../context/QuickCreateContext";
import { GlobalAiProvider } from "../context/GlobalAiContext";
import { useGlobalAi } from "../context/GlobalAiBridge";

const AiAssistantPanel = lazy(() => import("../components/ai/AiAssistantPanel"));

const LayoutContent: React.FC = () => {
  const { activeScope, setActiveScope, setAutoCompacted } = useSidebar();
  const { isPanelOpen, canDock, isExpanded, viewportWidth, activeReviewDocumentId } = useGlobalAi();
  const location = useLocation();
  const prevCompactRef = useRef(false);

  // Keep sidebar scope in sync with the current route.
  useEffect(() => {
    setActiveScope(scopeFromPath(location.pathname));
  }, [location.pathname, setActiveScope]);

  // Automatically compact the left sidebar when docking the AI panel on 1024-1535px viewports
  // and restore the user's previous preference when closed.
  const shouldCompactForAi =
    activeScope !== null && isPanelOpen && canDock && !isExpanded && viewportWidth < 1536;

  useEffect(() => {
    if (shouldCompactForAi !== prevCompactRef.current) {
      prevCompactRef.current = shouldCompactForAi;
      setAutoCompacted(shouldCompactForAi);
    }
  }, [shouldCompactForAi, setAutoCompacted]);

  const showSidebar = activeScope !== null;

  return (
    <div
      data-testid="app-shell"
      className="flex min-h-screen w-full bg-gray-50 text-gray-900 overflow-x-clip dark:bg-gray-950 dark:text-gray-100"
    >
      {showSidebar && (
        <>
          <AppSidebar />
          <Backdrop />
        </>
      )}
      <div
        data-testid="app-workspace"
        className="flex min-w-0 flex-1 flex-col @container/workspace transition-[width] duration-200"
      >
        <AppHeader />
        <main className="mx-auto w-full max-w-(--breakpoint-2xl) flex-1 min-w-0 p-4 md:p-6">
          <Outlet />
        </main>
      </div>
      {(isPanelOpen || Boolean(activeReviewDocumentId)) && (
        <Suspense fallback={null}>
          <AiAssistantPanel />
        </Suspense>
      )}
    </div>
  );
};

const AppLayout: React.FC = () => {
  return (
    <SidebarProvider>
      <QuickCreateProvider>
        <GlobalAiProvider>
          <LayoutContent />
        </GlobalAiProvider>
      </QuickCreateProvider>
    </SidebarProvider>
  );
};

export default AppLayout;
