import { createContext, useCallback, useContext, useEffect, useState } from "react";

export type Scope = "sales" | "operations" | "finance" | "admin" | "all" | null;

const SIDEBAR_EXPANDED_KEY = "travline_sidebar_expanded";
const SIDEBAR_COLLAPSED_GROUPS_KEY = "travline_sidebar_collapsed_groups";

function readStoredBoolean(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key);
    if (raw === "true") return true;
    if (raw === "false") return false;
  } catch {
    // Ignore storage unavailability
  }
  return fallback;
}

function readStoredGroups(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(SIDEBAR_COLLAPSED_GROUPS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed;
    }
  } catch {
    // Ignore storage errors
  }
  return {};
}

// Derive which sidebar section a route belongs to.
// Returns "all" for hub routes so the sidebar shows every group.
export function scopeFromPath(pathname: string): Scope {
  if (!pathname) return null;
  if (pathname === "/" || pathname === "/home") {
    return "all";
  }
  if (pathname === "/sales" || pathname === "/operations" || pathname === "/finance") {
    return "all";
  }
  if (pathname.startsWith("/operations/")) return "operations";
  if (pathname.startsWith("/communication")) return "operations";
  if (pathname.startsWith("/admin/") || pathname.startsWith("/settings")) return "admin";
  if (
    pathname.startsWith("/payments") ||
    pathname.startsWith("/reports") ||
    pathname.startsWith("/integrations")
  ) {
    return "finance";
  }
  return "sales";
}

type SidebarContextType = {
  isExpanded: boolean;
  userExpandedPref: boolean;
  isAutoCompacted: boolean;
  isMobileOpen: boolean;
  isMobile: boolean;
  isHovered: boolean;
  activeItem: string | null;
  openSubmenu: string | null;
  activeScope: Scope;
  collapsedGroups: Record<string, boolean>;
  toggleSidebar: () => void;
  toggleMobileSidebar: () => void;
  setAutoCompacted: (compact: boolean) => void;
  toggleGroup: (groupKey: string) => void;
  setIsHovered: (isHovered: boolean) => void;
  setActiveItem: (item: string | null) => void;
  toggleSubmenu: (item: string) => void;
  setActiveScope: (scope: Scope) => void;
};

const SidebarContext = createContext<SidebarContextType | undefined>(undefined);

export const useSidebar = () => {
  const context = useContext(SidebarContext);
  if (!context) {
    throw new Error("useSidebar must be used within a SidebarProvider");
  }
  return context;
};

export const useOptionalSidebar = () => useContext(SidebarContext);

export const SidebarProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [userExpandedPref, setUserExpandedPref] = useState<boolean>(() =>
    readStoredBoolean(SIDEBAR_EXPANDED_KEY, true),
  );
  const [isAutoCompacted, setIsAutoCompacted] = useState(false);
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [activeItem, setActiveItem] = useState<string | null>(null);
  const [openSubmenu, setOpenSubmenu] = useState<string | null>(null);
  const [activeScope, setActiveScope] = useState<Scope>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>(() =>
    readStoredGroups(),
  );

  useEffect(() => {
    const handleResize = () => {
      const mobile = window.innerWidth < 1024;
      setIsMobile(mobile);
      if (!mobile) {
        setIsMobileOpen(false);
      }
    };

    handleResize();
    window.addEventListener("resize", handleResize);

    return () => {
      window.removeEventListener("resize", handleResize);
    };
  }, []);

  const toggleSidebar = useCallback(() => {
    setIsAutoCompacted((wasAuto) => {
      if (wasAuto) {
        // User explicitly toggled while auto-compacted: expand and persist
        setUserExpandedPref(true);
        try {
          localStorage.setItem(SIDEBAR_EXPANDED_KEY, "true");
        } catch {
          // ignore
        }
        return false;
      }
      setUserExpandedPref((prev) => {
        const next = !prev;
        try {
          localStorage.setItem(SIDEBAR_EXPANDED_KEY, String(next));
        } catch {
          // ignore
        }
        return next;
      });
      return false;
    });
  }, []);

  const toggleMobileSidebar = useCallback(() => {
    setIsMobileOpen((prev) => !prev);
  }, []);

  const setAutoCompacted = useCallback((compact: boolean) => {
    setIsAutoCompacted(compact);
  }, []);

  const toggleGroup = useCallback((groupKey: string) => {
    setCollapsedGroups((prev) => {
      const next = { ...prev, [groupKey]: !prev[groupKey] };
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_GROUPS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const toggleSubmenu = useCallback((item: string) => {
    setOpenSubmenu((prev) => (prev === item ? null : item));
  }, []);

  const effectiveExpanded = isMobile ? false : userExpandedPref && !isAutoCompacted;

  return (
    <SidebarContext.Provider
      value={{
        isExpanded: effectiveExpanded,
        userExpandedPref,
        isAutoCompacted,
        isMobileOpen,
        isMobile,
        isHovered,
        activeItem,
        openSubmenu,
        activeScope,
        collapsedGroups,
        toggleSidebar,
        toggleMobileSidebar,
        setAutoCompacted,
        toggleGroup,
        setIsHovered,
        setActiveItem,
        toggleSubmenu,
        setActiveScope,
      }}
    >
      {children}
    </SidebarContext.Provider>
  );
};
