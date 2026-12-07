import { useCallback } from "react";
import { Link, useLocation } from "react-router";
import { hasAccess, UserRole } from "../types/roles";
import { useT } from "../lib/i18n/context";

import {
  BedIcon,
  BoxCubeIcon,
  CalenderIcon,
  ChevronDownIcon,
  DocsIcon,
  DollarLineIcon,
  FileIcon,
  FolderIcon,
  GraduationCapIcon,
  GridIcon,
  GroupIcon,
  HomeIcon,
  HorizontaLDots,
  InboxIcon,
  LockIcon,
  MailIcon,
  PieChartIcon,
  PlaneIcon,
  PlaneTakeoffIcon,
  PlugInIcon,
  ReceiptIcon,
  RouteIcon,
  SettingsIcon,
  ShieldCheckIcon,
  ShootingStarIcon,
  SparklesIcon,
  TableIcon,
  TicketIcon,
  UserCircleIcon,
  WalletIcon,
} from "../icons";
import { useSidebar } from "../context/SidebarContext";
import { useApp } from "../context/AppContext";
import { useOptionalGlobalAi } from "../context/GlobalAiBridge";

type NavItem = {
  name: string;
  icon: React.ReactNode;
  path: string;
  module?: string;
  capability?: string;
  minRole?: UserRole;
};

type NavGroup = {
  key: string;
  label: string;
  items: NavItem[];
};

const AppSidebar: React.FC = () => {
  const {
    isExpanded,
    isMobileOpen,
    isHovered,
    setIsHovered,
    activeScope,
    toggleMobileSidebar,
    collapsedGroups = {},
    toggleGroup,
  } = useSidebar();
  const { userContext } = useApp();
  const ai = useOptionalGlobalAi();
  const location = useLocation();
  const role = userContext?.role;
  const { t } = useT();

  const isActive = useCallback(
    (path: string) => {
      if (path === "/home" && location.pathname === "/") return true;
      if (location.pathname === path) return true;
      if (path === "/settings") {
        return location.pathname === "/settings/ai" || location.pathname === "/settings/pdf-templates";
      }
      if (path === "/home" || path === "/dashboard") return false;
      return location.pathname.startsWith(`${path}/`);
    },
    [location.pathname],
  );

  if (activeScope === null) return null;

  const canSeeItem = (nav: NavItem) => {
    if (nav.minRole && !hasAccess(nav.minRole, role)) return false;
    if (
      nav.capability &&
      userContext?.agencyProfileConfigured &&
      !userContext.capabilities?.includes(nav.capability)
    ) {
      return false;
    }
    if (!nav.module) return true;
    if (userContext?.modules?.includes(nav.module)) return true;
    if (import.meta.env.DEV && (!userContext?.modules || userContext.modules.length === 0)) return true;
    return false;
  };

  const labelsExpanded = Boolean(isExpanded || isHovered || isMobileOpen);

  const groups: NavGroup[] = [
    {
      key: "workspace",
      label: t.nav.workspace || "Workspace",
      items: [
        { icon: <HomeIcon />, name: t.nav.hub || "Home", path: "/home", minRole: "viewer" },
        { icon: <PieChartIcon />, name: t.nav.analytics || "Analytics", path: "/dashboard", minRole: "viewer" },
      ],
    },
    {
      key: "sales_crm",
      label: t.nav.salesCrm || "Sales & CRM",
      items: [
        { icon: <InboxIcon />, name: t.nav.inquiries, path: "/inquiries", capability: "customer_sales", minRole: "viewer" },
        { icon: <DocsIcon />, name: t.nav.publicForms, path: "/settings/public-forms", minRole: "viewer" },
        { icon: <UserCircleIcon />, name: t.nav.customers, path: "/customers", module: "customers", minRole: "viewer" },
        { icon: <FileIcon />, name: t.nav.quotations, path: "/quotations", capability: "tailor_made_itineraries", minRole: "viewer" },
        { icon: <TicketIcon />, name: t.nav.reservations, path: "/reservations", module: "reservations", minRole: "viewer" },
      ],
    },
    {
      key: "travel_ops",
      label: t.nav.travelOperations || "Travel Operations",
      items: [
        { icon: <BoxCubeIcon />, name: t.nav.packages, path: "/packages", module: "packages", minRole: "agent" },
        { icon: <RouteIcon />, name: t.nav.itineraries, path: "/itineraries", capability: "tailor_made_itineraries", minRole: "viewer" },
        { icon: <PlaneTakeoffIcon />, name: t.nav.departures, path: "/departures", module: "departures", capability: "scheduled_departures", minRole: "agent" },
        { icon: <CalenderIcon />, name: t.nav.calendar, path: "/operations/calendar", module: "travel_core", capability: "scheduled_departures", minRole: "viewer" },
        { icon: <GridIcon />, name: t.nav.availability, path: "/operations/availability", module: "travel_core", capability: "inventory_contracting", minRole: "viewer" },
      ],
    },
    {
      key: "suppliers_services",
      label: t.nav.suppliersServices || "Suppliers & Services",
      items: [
        { icon: <GroupIcon />, name: t.nav.suppliers, path: "/suppliers", capability: "supplier_management", minRole: "viewer" },
        { icon: <BedIcon />, name: t.nav.hotels, path: "/operations/hotels", module: "travel_core", capability: "accommodation_operations", minRole: "manager" },
        { icon: <PlaneIcon />, name: t.nav.flights, path: "/operations/flights", module: "travel_core", capability: "transport_operations", minRole: "manager" },
        { icon: <ShootingStarIcon />, name: t.nav.excursions, path: "/operations/excursions", module: "travel_core", capability: "group_operations", minRole: "manager" },
        { icon: <FileIcon />, name: t.nav.contracts, path: "/operations/contracts", module: "travel_core", capability: "document_generation", minRole: "viewer" },
      ],
    },
    {
      key: "finance",
      label: t.nav.finansije || "Finance",
      items: [
        { icon: <WalletIcon />, name: t.nav.payments, path: "/payments", module: "payments", minRole: "manager" },
        { icon: <ReceiptIcon />, name: t.nav.receipts, path: "/operations/receipts", module: "travel_core", capability: "customer_finance", minRole: "manager" },
        { icon: <DollarLineIcon />, name: t.nav.commissionRules, path: "/operations/commission-rules", module: "travel_core", capability: "b2b_distribution", minRole: "director" },
        { icon: <TableIcon />, name: t.nav.reports, path: "/reports", module: "analytics", minRole: "manager" },
      ],
    },
    {
      key: "agency_tools",
      label: t.nav.agencyTools || "Agency Tools",
      items: [
        { icon: <MailIcon />, name: t.nav.communicationCenter, path: "/communication", minRole: "agent" },
        { icon: <FolderIcon />, name: t.nav.documents, path: "/admin/documents", module: "documents", minRole: "manager" },
        { icon: <ShieldCheckIcon />, name: t.nav.waivers, path: "/admin/waivers", module: "travel_core", capability: "document_generation", minRole: "manager" },
        { icon: <PlugInIcon />, name: t.nav.integrations, path: "/integrations", module: "integrations", minRole: "manager" },
        { icon: <UserCircleIcon />, name: t.nav.subAgents, path: "/operations/subagents", module: "travel_core", capability: "b2b_distribution", minRole: "manager" },
      ],
    },
    {
      key: "administration",
      label: t.nav.administration || "Administration",
      items: [
        { icon: <SettingsIcon />, name: t.nav.settings, path: "/settings", minRole: "director" },
        { icon: <LockIcon />, name: t.nav.auditLogs, path: "/admin/audit-logs", minRole: "director" },
      ],
    },
  ];

  const rawFooterItems: NavItem[] = [
    ...(ai && !ai.canUseAi
      ? []
      : [{ icon: <SparklesIcon />, name: t.nav.aiWorkspace || "Travline AI", path: "/ai-assistant", minRole: "agent" as UserRole }]),
    { icon: <GraduationCapIcon />, name: t.nav.academyHelp || "Help & Academy", path: "/academy", minRole: "viewer" },
  ];
  const footerItems: NavItem[] = rawFooterItems.filter(canSeeItem);

  const visibleGroups = groups
    .map((g) => ({ ...g, items: g.items.filter(canSeeItem) }))
    .filter((g) => g.items.length > 0);

  const renderMenuItems = (items: NavItem[]) => (
    <ul className="flex flex-col gap-0.5">
      {items.map((nav) => {
        const active = isActive(nav.path);
        return (
          <li key={nav.path}>
            <Link
              to={nav.path}
              title={!labelsExpanded ? nav.name : undefined}
              aria-label={nav.name}
              aria-current={active ? "page" : undefined}
              onClick={() => {
                if (isMobileOpen) toggleMobileSidebar?.();
              }}
              className={`menu-item group ${!labelsExpanded ? "lg:justify-center" : "lg:justify-start"} ${
                active ? "menu-item-active" : "menu-item-inactive"
              }`}
            >
              <span className={`menu-item-icon-size ${active ? "menu-item-icon-active" : "menu-item-icon-inactive"}`}>
                {nav.icon}
              </span>
              {labelsExpanded && (
                <span className="menu-item-text truncate">{nav.name}</span>
              )}
            </Link>
          </li>
        );
      })}
    </ul>
  );

  return (
    <aside
      data-testid="app-sidebar"
      className={`fixed inset-y-0 left-0 z-[var(--z-drawer)] lg:static lg:z-[var(--z-shell)] shrink-0 transition-[width,transform] duration-200 ease-in-out
        ${isMobileOpen ? "translate-x-0 w-[264px]" : "-translate-x-full w-[264px]"}
        lg:translate-x-0 ${isExpanded ? "lg:w-[256px]" : "lg:w-[76px]"}`}
      onMouseEnter={() => !isExpanded && setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      <div
        className={`flex h-screen lg:sticky lg:top-0 flex-col bg-white dark:bg-gray-900 text-gray-900 border-r border-gray-200 dark:border-gray-800 px-3 transition-[width] duration-200 ${
          !isExpanded && isHovered && !isMobileOpen ? "lg:w-[256px] shadow-xl z-[var(--z-drawer)]" : "w-full"
        }`}
      >
        {/* Brand */}
        <div className={`py-4 flex items-center gap-2 ${!labelsExpanded ? "lg:justify-center" : "justify-start px-2"}`}>
          <Link to="/home" className="flex items-center gap-2.5 min-w-0">
            <img
              src="/images/brand/travline-icon.svg"
              alt="Travline"
              className="h-8 w-8 rounded-lg object-contain shrink-0"
            />
            {labelsExpanded && (
              <span className="text-lg font-bold tracking-tight text-gray-900 dark:text-white truncate">
                Travline
              </span>
            )}
          </Link>
        </div>

        {/* Collapsible nav groups */}
        <div className="flex flex-1 flex-col overflow-y-auto duration-200 ease-linear no-scrollbar pb-3">
          <nav aria-label="Main navigation" className="flex flex-col gap-4">
            {visibleGroups.map((group) => {
              const isCollapsed = Boolean(collapsedGroups[group.key]) && labelsExpanded;
              const hasActiveChild = group.items.some((item) => isActive(item.path));
              const showGroupItems = !isCollapsed || hasActiveChild || !labelsExpanded;

              return (
                <div key={group.key}>
                  {labelsExpanded ? (
                    <button
                      type="button"
                      onClick={() => toggleGroup?.(group.key)}
                      aria-expanded={showGroupItems}
                      className="mb-1 flex w-full items-center justify-between rounded-md px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-gray-400 transition-colors hover:text-gray-600 dark:text-gray-500 dark:hover:text-gray-300"
                    >
                      <span className="truncate">{group.label}</span>
                      <ChevronDownIcon
                        className={`size-3.5 shrink-0 transition-transform duration-150 ${showGroupItems ? "" : "-rotate-90"}`}
                      />
                    </button>
                  ) : (
                    <div className="mb-1 flex justify-center text-gray-400 dark:text-gray-600">
                      <HorizontaLDots className="size-4" />
                    </div>
                  )}
                  {showGroupItems && renderMenuItems(group.items)}
                </div>
              );
            })}
          </nav>
        </div>

        {/* Pinned global footer items */}
        {footerItems.length > 0 && (
          <div className="border-t border-gray-200 py-3 dark:border-gray-800">
            {renderMenuItems(footerItems)}
          </div>
        )}
      </div>
    </aside>
  );
};

export default AppSidebar;
