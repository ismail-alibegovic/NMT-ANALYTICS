import { useCallback, useRef, useState } from "react";
import { Link, useLocation } from "react-router";
import { hasAccess, UserRole } from "../types/roles";
import { useT } from "../lib/i18n/context";

import {
  CalenderIcon,
  ChevronDownIcon,
  DollarLineIcon,
  GridIcon,
  HorizontaLDots,
  PieChartIcon,
  ShootingStarIcon,
  TimeIcon,
  UserCircleIcon,
  PlugInIcon,
  LockIcon,
  PaperPlaneIcon,
  MailIcon,
  FileIcon,
  SettingsIcon,
} from "../icons";
import { useSidebar } from "../context/SidebarContext";
import { useApp } from "../context/AppContext";

type NavItem = {
  name: string;
  icon: React.ReactNode;
  path?: string;
  module?: string;
  capability?: string;
  minRole?: UserRole;
  subItems?: { name: string; path: string; pro?: boolean; new?: boolean }[];
};

type NavGroup = {
  label: string;
  items: NavItem[];
};

const AppSidebar: React.FC = () => {
  const { isExpanded, isMobileOpen, isHovered, setIsHovered, activeScope, toggleMobileSidebar } = useSidebar();
  const { userContext } = useApp();
  const location = useLocation();
  const role = userContext?.role;
  const { t } = useT();

  // ── Submenu state (must be before any early return per Rules of Hooks) ──
  const [openSubmenu, setOpenSubmenu] = useState<{
    type: "section";
    index: number;
  } | null>(null);
  const [subMenuHeight] = useState<Record<string, number>>({});
  const subMenuRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const isActive = useCallback(
    (path: string) => {
      if (location.pathname === path) return true;
      if (path === "/settings") return false;
      return location.pathname.startsWith(`${path}/`);
    },
    [location.pathname]
  );

  // No sidebar when no scope at all (shouldn't happen with "all" fallback, but safe).
  if (activeScope === null) return null;

  const canSeeItem = (nav: NavItem) => {
    if (nav.minRole && !hasAccess(nav.minRole, role)) return false;
    if (
      nav.capability &&
      userContext?.agencyProfileConfigured &&
      !userContext.capabilities?.includes(nav.capability)
    ) return false;
    if (!nav.module) return true;
    if (userContext?.modules?.includes(nav.module)) return true;
    if (import.meta.env.DEV && (!userContext?.modules || userContext.modules.length === 0)) return true;
    return false;
  };

  // ── Group definitions ──────────────────────────────────────────────
  // Each group is a labeled section in the sidebar. We show ALL groups
  // simultaneously so the user never has to go back to the hub just to
  // switch context.

  const salesItems: NavItem[] = [
    { icon: <GridIcon />, name: t.nav.dashboard, path: "/dashboard", minRole: "viewer" },
    { icon: <PaperPlaneIcon />, name: t.nav.inquiries, path: "/inquiries", capability: "customer_sales", minRole: "viewer" },
    { icon: <FileIcon />, name: t.nav.publicForms, path: "/settings/public-forms", minRole: "viewer" },
    { icon: <FileIcon />, name: t.nav.itineraries, path: "/itineraries", capability: "tailor_made_itineraries", minRole: "viewer" },
    { icon: <FileIcon />, name: t.nav.quotations, path: "/quotations", capability: "tailor_made_itineraries", minRole: "viewer" },
    { icon: <UserCircleIcon />, name: t.nav.customers, path: "/customers", module: "customers", minRole: "viewer" },
    { icon: <ShootingStarIcon />, name: t.nav.packages, path: "/packages", module: "packages", minRole: "agent" },
    { icon: <CalenderIcon />, name: t.nav.reservations, path: "/reservations", module: "reservations", minRole: "viewer" },
  ];

  const operationsItems: NavItem[] = [
    { icon: <TimeIcon />, name: t.nav.departures, path: "/departures", module: "departures", capability: "scheduled_departures", minRole: "agent" },
    { icon: <CalenderIcon />, name: t.nav.calendar, path: "/operations/calendar", module: "travel_core", capability: "scheduled_departures", minRole: "viewer" },
    { icon: <GridIcon />, name: t.nav.availability, path: "/operations/availability", module: "travel_core", capability: "inventory_contracting", minRole: "viewer" },
    { icon: <UserCircleIcon />, name: t.nav.suppliers, path: "/suppliers", capability: "supplier_management", minRole: "viewer" },
    { icon: <FileIcon />, name: t.nav.contracts, path: "/operations/contracts", module: "travel_core", capability: "document_generation", minRole: "viewer" },
    { icon: <DollarLineIcon />, name: t.nav.receipts, path: "/operations/receipts", module: "travel_core", capability: "customer_finance", minRole: "manager" },
    { icon: <UserCircleIcon />, name: t.nav.subAgents, path: "/operations/subagents", module: "travel_core", capability: "b2b_distribution", minRole: "manager" },
    { icon: <GridIcon />, name: t.nav.commissionRules, path: "/operations/commission-rules", module: "travel_core", capability: "b2b_distribution", minRole: "director" },
    { icon: <ShootingStarIcon />, name: t.nav.excursions, path: "/operations/excursions", module: "travel_core", capability: "group_operations", minRole: "manager" },
    { icon: <GridIcon />, name: t.nav.hotels, path: "/operations/hotels", module: "travel_core", capability: "accommodation_operations", minRole: "manager" },
    { icon: <PaperPlaneIcon />, name: t.nav.flights, path: "/operations/flights", module: "travel_core", capability: "transport_operations", minRole: "manager" },
    { icon: <FileIcon />, name: t.nav.waivers, path: "/admin/waivers", module: "travel_core", capability: "document_generation", minRole: "manager" },
    { icon: <MailIcon />, name: t.nav.communicationCenter, path: "/communication", minRole: "agent" },
  ];

  const financeItems: NavItem[] = [
    { icon: <DollarLineIcon />, name: t.nav.payments, path: "/payments", module: "payments", minRole: "manager" },
    { icon: <PieChartIcon />, name: t.nav.reports, path: "/reports", module: "analytics", minRole: "manager" },
    { icon: <PlugInIcon />, name: t.nav.integrations, path: "/integrations", module: "integrations", minRole: "manager" },
  ];

  const adminItems: NavItem[] = [
    { icon: <ShootingStarIcon />, name: t.nav.aiAssistant, path: "/ai-assistant", minRole: "agent" },
    { icon: <ShootingStarIcon />, name: t.nav.academy, path: "/academy", minRole: "viewer" },
    { icon: <SettingsIcon />, name: t.nav.settings, path: "/settings", minRole: "director" },
    { icon: <PlugInIcon />, name: t.nav.aiSettings, path: "/settings/ai", minRole: "director" },
    { icon: <LockIcon />, name: t.nav.auditLogs, path: "/admin/audit-logs", minRole: "director" },
    { icon: <FileIcon />, name: t.nav.documents, path: "/admin/documents", module: "documents", minRole: "manager" },
  ];

  const groups: NavGroup[] = [
    { label: t.nav.prodaja, items: salesItems },
    { label: t.nav.operations, items: operationsItems },
    { label: t.nav.finansije, items: financeItems },
    { label: t.nav.system, items: adminItems },
  ];

  const visibleGroups = groups
    .map((g) => ({ ...g, items: g.items.filter(canSeeItem) }))
    .filter((g) => g.items.length > 0);

  const handleSubmenuToggle = (index: number) => {
    setOpenSubmenu((prev) =>
      prev && prev.index === index ? null : { type: "section", index }
    );
  };

  const renderMenuItems = (items: NavItem[]) => (
    <ul className="flex flex-col gap-1">
      {items.map((nav, index) => (
        <li key={nav.name}>
          {nav.subItems ? (
            <button
              onClick={() => handleSubmenuToggle(index)}
              className={`menu-item group ${openSubmenu?.index === index ? "menu-item-active" : "menu-item-inactive"} cursor-pointer ${!isExpanded && !isHovered ? "lg:justify-center" : "lg:justify-start"}`}
            >
              <span className={`menu-item-icon-size ${openSubmenu?.index === index ? "menu-item-icon-active" : "menu-item-icon-inactive"}`}>
                {nav.icon}
              </span>
              {(isExpanded || isHovered || isMobileOpen) && (
                <span className="menu-item-text">{nav.name}</span>
              )}
              {(isExpanded || isHovered || isMobileOpen) && (
                <ChevronDownIcon
                  className={`ml-auto w-5 h-5 transition-transform duration-200 ${openSubmenu?.index === index ? "rotate-180 text-brand-500" : ""}`}
                />
              )}
            </button>
          ) : (
            nav.path && (
              <Link
                to={nav.path}
                title={!isExpanded && !isHovered && !isMobileOpen ? nav.name : undefined}
                aria-label={nav.name}
                onClick={() => { if (isMobileOpen) toggleMobileSidebar?.(); }}
                className={`menu-item group ${!isExpanded && !isHovered && !isMobileOpen ? "lg:justify-center" : "lg:justify-start"} ${isActive(nav.path) ? "menu-item-active" : "menu-item-inactive"}`}
              >
                <span className={`menu-item-icon-size ${isActive(nav.path) ? "menu-item-icon-active" : "menu-item-icon-inactive"}`}>
                  {nav.icon}
                </span>
                {(isExpanded || isHovered || isMobileOpen) && (
                  <span className="menu-item-text">{nav.name}</span>
                )}
              </Link>
            )
          )}
          {nav.subItems && (isExpanded || isHovered || isMobileOpen) && (
            <div
              ref={(el) => { subMenuRefs.current[`section-${index}`] = el; }}
              className="overflow-hidden transition-all duration-300"
              style={{
                height: openSubmenu?.index === index ? `${subMenuHeight[`section-${index}`]}px` : "0px",
              }}
            >
              <ul className="mt-2 space-y-1 ml-9">
                {nav.subItems.map((subItem) => (
                  <li key={subItem.name}>
                    <Link
                      to={subItem.path}
                      className={`menu-dropdown-item ${isActive(subItem.path) ? "menu-dropdown-item-active" : "menu-dropdown-item-inactive"}`}
                    >
                      {subItem.name}
                      <span className="flex items-center gap-1 ml-auto">
                        {subItem.new && (
                          <span className={`ml-auto ${isActive(subItem.path) ? "menu-dropdown-badge-active" : "menu-dropdown-badge-inactive"} menu-dropdown-badge`}>
                            new
                          </span>
                        )}
                        {subItem.pro && (
                          <span className={`ml-auto ${isActive(subItem.path) ? "menu-dropdown-badge-active" : "menu-dropdown-badge-inactive"} menu-dropdown-badge`}>
                            pro
                          </span>
                        )}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </li>
      ))}
    </ul>
  );

  return (
    <aside
      data-testid="app-sidebar"
      className={`fixed inset-y-0 left-0 z-[var(--z-drawer)] lg:static lg:z-[var(--z-shell)] shrink-0 transition-[width,transform] duration-200 ease-in-out
        ${isMobileOpen ? "translate-x-0 w-[264px]" : "-translate-x-full w-[264px]"}
        lg:translate-x-0 ${isExpanded ? "lg:w-[260px]" : "lg:w-[76px]"}`}
      onMouseEnter={() => !isExpanded && setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      <div
        className={`flex h-screen lg:sticky lg:top-0 flex-col bg-white dark:bg-gray-900 text-gray-900 border-r border-gray-200 dark:border-gray-800 px-3.5 transition-[width] duration-200 ${
          !isExpanded && isHovered && !isMobileOpen ? "lg:w-[260px] shadow-xl z-[var(--z-drawer)]" : "w-full"
        }`}
      >
      {/* Logo */}
      <div className={`py-5 flex items-center gap-2 ${!isExpanded && !isHovered && !isMobileOpen ? "lg:justify-center" : "justify-start px-2"}`}>
        <Link to="/home" className="flex items-center gap-3 min-w-0">
          <img
            src="/images/brand/travline-icon.svg"
            alt="Travline"
            className="h-8 w-8 rounded-lg object-contain shrink-0"
          />
          {(isExpanded || isHovered || isMobileOpen) && (
            <span className="text-lg font-bold tracking-tight text-gray-900 dark:text-white truncate">
              Travline
            </span>
          )}
        </Link>
      </div>

      {/* All nav groups */}
      <div className="flex flex-1 flex-col overflow-y-auto duration-300 ease-linear no-scrollbar pb-4">
        <nav className="mb-4 flex flex-col gap-5">
          {visibleGroups.map((group) => (
            <div key={group.label}>
              <h2
                className={`mb-1.5 text-[11px] uppercase flex leading-[18px] text-gray-400 dark:text-gray-500 font-semibold tracking-wider ${!isExpanded && !isHovered && !isMobileOpen ? "lg:justify-center" : "justify-start px-2"}`}
              >
                {isExpanded || isHovered || isMobileOpen ? group.label : <HorizontaLDots className="size-5" />}
              </h2>
              {renderMenuItems(group.items)}
            </div>
          ))}
        </nav>
      </div>
      </div>
    </aside>
  );
};

export default AppSidebar;
