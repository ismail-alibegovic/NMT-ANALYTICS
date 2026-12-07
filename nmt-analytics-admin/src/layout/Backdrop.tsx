import { useSidebar } from "../context/SidebarContext";

const Backdrop: React.FC = () => {
  const { isMobileOpen, toggleMobileSidebar } = useSidebar();

  if (!isMobileOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[var(--z-drawer-backdrop)] bg-gray-900/50 backdrop-blur-[1px] lg:hidden"
      onClick={toggleMobileSidebar}
    />
  );
};

export default Backdrop;
