import { useState, useEffect, useMemo, type ComponentType, type SVGProps, useCallback, useRef } from "react";
import { useParams, useNavigate, useSearchParams } from "react-router";
import { useTranslation } from "../lib/i18n/context";
import { bs as bsDict } from "../lib/i18n/bs";
import { formatCurrency } from "../utils/business";
import PageMeta from "../components/common/PageMeta";
import Badge from "../components/ui/badge/Badge";
import Button from "../components/ui/button/Button";
import EmptyState from "../components/ui/EmptyState";
import { DataTable, Column } from "../components/ui/DataTable";
import ManualBusSeating from "../components/operations/ManualBusSeating";
import AutoSeatingPanel from "../components/operations/AutoSeatingPanel";
import DepartureAccommodationPanel from "../components/departures/DepartureAccommodationPanel";
import DrustvaTab from "../components/operations/DrustvaTab";
import ContextualSignalsBanner from "../components/ai/ContextualSignalsBanner";
import ImportFromDocumentButton from "../components/ai/ImportFromDocumentButton";
import DepartureReadinessCard from "../components/operations/DepartureReadinessCard";
import CommunicationHistoryPanel from "../components/communications/CommunicationHistoryPanel";
import ManualMessageComposer from "../components/communications/ManualMessageComposer";
import { useToast } from "../context/ToastContext";
import { useApp } from "../context/AppContext";
import { Modal } from "../components/ui/modal";
import Input from "../components/form/input/InputField";
import Label from "../components/form/Label";
import Select from "../components/form/Select";
import {
  AlertIcon,
  AngleRightIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  BoxIcon,
  CalenderIcon,
  CheckLineIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  DocsIcon,
  DollarLineIcon,
  DownloadIcon,
  GroupIcon,
  ListIcon,
  PlugInIcon,
  PlusIcon,
  TrashBinIcon,
} from "../icons";
import {
  getDeparture,
  getDeparturePassengers,
  createDeparturePassenger,
  deleteDeparturePassenger,
  getDepartureGroups,
  getPassengerGroups,
  getDepartureProfitability,
  createDepartureCostItem,
  updateDepartureCostItem,
  deleteDepartureCostItem,
  PassengerGroup,
  setCostItemConfirmation,
  getSupplierConfirmationEvents,
  SupplierConfirmationStatus,
  type SupplierConfirmationEvent,
  DepartureProfitability,
  DepartureCostItem,
  DepartureCostCategory,
  updateDeparture,
  Departure,
  DepartureCapabilities,
  DeparturePassenger,
  DepartureManifest,
  DepartureGroup,
  updateDeparturePassenger,
  downloadDepartureManifestPdf,
  downloadDepartureManifestCsv,
  downloadDepartureRoomingListPdf,
  downloadDepartureRoomingListCsv,
  downloadDepartureBusSeatingPdf,
  downloadDepartureBusSeatingCsv,
  downloadDepartureVouchersBatchPdf,
} from "../api/departures";
import { getFlights, getDepartureFlightSegments, linkFlightToDeparture, unlinkFlightFromDeparture, reorderFlightSegments, type Flight, type FlightSegment } from "../api/flights";
import { getReservations } from "../api/reservations";
import { sendDepartureManualMessage } from "../api/manualMessaging";
import { canAccessFinances } from "../types/roles";
import SupplierPayablesPanel from "../components/departures/SupplierPayablesPanel";
import { getSuppliers, type Supplier } from "../api/suppliers";
import { formatDate as formatSafeDate, formatDateTime as formatSafeDateTime } from "../utils/business";

const formatDate = (dateStr: string, locale = "bs-BA") => {
  if (!dateStr) return "—";
  return formatSafeDate(dateStr, locale);
};

const formatDateTime = (dateStr: string, locale = "bs-BA") => {
  if (!dateStr) return "—";
  return formatSafeDateTime(dateStr, locale);
};

const statusBadge = (status: string | null | undefined, labels: Record<string, string>) => {
  const normalizedStatus = status ?? "unknown";
  const colors: Record<string, any> = {
    active: "info",
    completed: "success",
    cancelled: "error",
    confirmed: "success",
    pending: "warning",
  };
  return <Badge color={colors[normalizedStatus] || "light"} size="sm">{labels[normalizedStatus] || normalizedStatus}</Badge>;
};

type Tab = "overview" | "passengers" | "razvrstavanje" | "drustva" | "hotels" | "finance";

const costCategories: DepartureCostCategory[] = ["hotel", "transport", "flight", "tour", "insurance", "supplier", "extra_service", "other"];

export default function DepartureDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const t = useTranslation();
  const locale = t.departure.overview === bsDict.departure.overview ? "bs-BA" : "en-GB";
  const { error: showError, success: showSuccess } = useToast();
  const showErrorRef = useRef(showError);
  showErrorRef.current = showError;
  const loadErrorMsgRef = useRef(t.departure.loadError);
  loadErrorMsgRef.current = t.departure.loadError;
  const { userContext } = useApp();
  const canViewFinance = canAccessFinances(userContext?.role);
  const [departure, setDeparture] = useState<Departure | null>(null);
  const [docsMenuOpen, setDocsMenuOpen] = useState(false);
  const [downloadingDoc, setDownloadingDoc] = useState<string | null>(null);

  const triggerBlobDownload = (blob: Blob, filename: string) => {
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    window.URL.revokeObjectURL(url);
    document.body.removeChild(a);
  };

  const handleDownloadDocument = async (type: "manifest-pdf" | "manifest-csv" | "rooming-pdf" | "rooming-csv" | "bus-pdf" | "bus-csv" | "vouchers-pdf") => {
    if (!id) return;
    setDownloadingDoc(type);
    try {
      let blob: Blob;
      let filename: string;
      const short = id.slice(0, 8);
      switch (type) {
        case "manifest-pdf":
          blob = await downloadDepartureManifestPdf(id);
          filename = `manifest-${short}.pdf`;
          break;
        case "manifest-csv":
          blob = await downloadDepartureManifestCsv(id);
          filename = `manifest-${short}.csv`;
          break;
        case "rooming-pdf":
          blob = await downloadDepartureRoomingListPdf(id);
          filename = `rooming-list-${short}.pdf`;
          break;
        case "rooming-csv":
          blob = await downloadDepartureRoomingListCsv(id);
          filename = `rooming-list-${short}.csv`;
          break;
        case "bus-pdf":
          blob = await downloadDepartureBusSeatingPdf(id);
          filename = `bus-seating-${short}.pdf`;
          break;
        case "bus-csv":
          blob = await downloadDepartureBusSeatingCsv(id);
          filename = `bus-seating-${short}.csv`;
          break;
        case "vouchers-pdf":
          blob = await downloadDepartureVouchersBatchPdf(id);
          filename = `vouchers-${short}.pdf`;
          break;
      }
      triggerBlobDownload(blob, filename);
      showSuccess(t.departure.documentsMenu.downloadSuccess);
    } catch {
      showError(t.departure.documentsMenu.downloadError);
    } finally {
      setDownloadingDoc(null);
      setDocsMenuOpen(false);
    }
  };
  const [manifest, setManifest] = useState<DepartureManifest | null>(null);
  const [groups, setGroups] = useState<{ byHotel: DepartureGroup[]; byAgent: DepartureGroup[] } | null>(null);
  const [passengerGroups, setPassengerGroups] = useState<PassengerGroup[]>([]);
  const [seatPreview, setSeatPreview] = useState<{ passengerId: string; seatNumber: number }[]>([]);
  const [_groupsLoading, _setGroupsLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<Tab>("overview");
  const [searchParams] = useSearchParams();
  // Deep-link support: /departures/:id?tab=passengers opens straight to the seat map.
  useEffect(() => {
    const tab = searchParams.get("tab");
    if (tab === "finance" && !canViewFinance) {
      setActiveTab("overview");
      return;
    }
    if (tab === "passengers" || tab === "razvrstavanje" || tab === "drustva" || tab === "hotels" || tab === "finance" || tab === "overview") {
      setActiveTab(tab as Tab);
    }
  }, [searchParams, canViewFinance]);

  useEffect(() => {
    if (!id || activeTab !== "drustva") return;
    getPassengerGroups(id).then(setPassengerGroups).catch(() => {});
  }, [id, activeTab]);
  const [groupBy, setGroupBy] = useState<"hotel" | "agent">("hotel");

  // Document edit modal state
  const [editingPassenger, setEditingPassenger] = useState<DeparturePassenger | null>(null);
  const [docForm, setDocForm] = useState<Record<string, string>>({});
  const [docSaving, setDocSaving] = useState(false);
  const [docError, setDocError] = useState<string | null>(null);
  const [flightModalOpen, setFlightModalOpen] = useState(false);
  const [flights, setFlights] = useState<Flight[]>([]);
  const [flightsLoading, setFlightsLoading] = useState(false);
  const [flightSaving, setFlightSaving] = useState(false);
  const [flightError, setFlightError] = useState<string | null>(null);
  const [flightSegments, setFlightSegments] = useState<FlightSegment[]>([]);
  const [segmentsLoading, setSegmentsLoading] = useState(false);
  const [segmentsBusy, setSegmentsBusy] = useState(false);
  const [segmentMode, setSegmentMode] = useState(false);
  const [attachDirection, setAttachDirection] = useState<"outbound" | "return" | "other">("outbound");
  const [historyRefreshKey, setHistoryRefreshKey] = useState(0);

  const [showAddModal, setShowAddModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [targetPassenger, setTargetPassenger] = useState<DeparturePassenger | null>(null);
  const [paxForm, setPaxForm] = useState<Record<string, string>>({});
  const [paxSaving, setPaxSaving] = useState(false);
  const [paxError, setPaxError] = useState<string | null>(null);
  const [reservations, setReservations] = useState<{ id: string; customer_name: string }[]>([]);
  const [resLoading, setResLoading] = useState(false);
  const [quickFilter, setQuickFilter] = useState<"all" | "unseated" | "noRoom" | "docAttention">("all");
  const [profitability, setProfitability] = useState<DepartureProfitability | null>(null);
  const [profitLoading, setProfitLoading] = useState(false);
  const [profitError, setProfitError] = useState<string | null>(null);
  const [showCostModal, setShowCostModal] = useState(false);
  const [editingCostItem, setEditingCostItem] = useState<DepartureCostItem | null>(null);
  const costSaveLock = useRef(false);
  const [costSaving, setCostSaving] = useState(false);
  const [costSuppliers, setCostSuppliers] = useState<Supplier[]>([]);
  const [costSupplierError, setCostSupplierError] = useState(false);
  const [confirmationSavingId, setConfirmationSavingId] = useState<string | null>(null);
  const [confirmationModalItem, setConfirmationModalItem] = useState<DepartureCostItem | null>(null);
  const [confirmationForm, setConfirmationForm] = useState<{ status: SupplierConfirmationStatus; note: string }>({
    status: "unconfirmed",
    note: "",
  });
  const [confirmationHistory, setConfirmationHistory] = useState<SupplierConfirmationEvent[] | null>(null);
  const [confirmationHistoryLoading, setConfirmationHistoryLoading] = useState(false);
  const [costForm, setCostForm] = useState({
    category: "other" as DepartureCostCategory,
    label: "",
    quantity: "1",
    unitCost: "",
    supplierId: "",
    notes: "",
  });
  const confirmationStatusMeta: Record<SupplierConfirmationStatus, { label: string; color: "warning" | "info" | "success" | "error" }> = {
    unconfirmed: { label: t.departure.supplierConfirmations.unconfirmed, color: "warning" },
    requested: { label: t.departure.supplierConfirmations.requested, color: "info" },
    confirmed: { label: t.departure.supplierConfirmations.confirmed, color: "success" },
    cancelled: { label: t.departure.supplierConfirmations.cancelled, color: "error" },
  };

  const loadConfirmationHistory = useCallback(async (departureId: string) => {
    setConfirmationHistoryLoading(true);
    try {
      const events = await getSupplierConfirmationEvents(departureId);
      setConfirmationHistory(events);
    } catch {
      setConfirmationHistory([]);
    } finally {
      setConfirmationHistoryLoading(false);
    }
  }, []);

  const openConfirmationModal = useCallback(
    (item: DepartureCostItem) => {
      setConfirmationModalItem(item);
      setConfirmationForm({ status: item.confirmationStatus || "unconfirmed", note: "" });
    },
    []
  );

  const loadProfitability = useCallback(async () => {
    if (!id) return;
    setProfitLoading(true);
    setProfitError(null);
    try {
      setProfitability(await getDepartureProfitability(id));
    } catch (err: any) {
      setProfitError(err?.response?.data?.message || err?.message || t.departure.finance.loadError);
    } finally {
      setProfitLoading(false);
    }
  }, [id, t.departure.finance.loadError]);

  const handleSaveConfirmation = useCallback(async () => {
    if (!id || !confirmationModalItem) return;
    setConfirmationSavingId(confirmationModalItem.id);
    try {
      await setCostItemConfirmation(
        id,
        confirmationModalItem.id,
        confirmationForm.status,
        confirmationForm.note.trim() || undefined
      );
      setConfirmationModalItem(null);
      await Promise.all([loadProfitability(), loadConfirmationHistory(id)]);
    } catch (err: any) {
      setProfitError(err?.response?.data?.message || err?.message || t.departure.supplierConfirmations.saveError);
    } finally {
      setConfirmationSavingId(null);
    }
  }, [id, confirmationModalItem, confirmationForm, loadProfitability, loadConfirmationHistory, t]);

  useEffect(() => {
    if (activeTab === "finance" && canViewFinance && id) {
      void loadProfitability();
      void loadConfirmationHistory(id);
    }
  }, [activeTab, canViewFinance, id, loadProfitability, loadConfirmationHistory]);

  useEffect(() => {
    if (!showCostModal || !canViewFinance) return;
    let current = true;
    setCostSupplierError(false);
    getSuppliers().then(items => { if (current) setCostSuppliers(items); })
      .catch(() => { if (current) setCostSupplierError(true); });
    return () => { current = false; };
  }, [showCostModal, canViewFinance]);

  // Fetch reservations for this departure when add modal opens
  useEffect(() => {
    if (!showAddModal || !id) return;
    setResLoading(true);
    getReservations({ departureId: id, limit: 200 })
      .then((r) => setReservations(r.data.map((res: any) => ({ id: res.id, customer_name: res.customer_name }))))
      .catch(() => setReservations([]))
      .finally(() => setResLoading(false));
  }, [showAddModal, id]);

  const loadDeparture = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const [dep, mani, grps] = await Promise.all([
        getDeparture(id),
        getDeparturePassengers(id),
        getDepartureGroups(id).catch(() => ({ byHotel: [], byAgent: [] })),
      ]);
      setDeparture(dep);
      setManifest(mani);
      setGroups(grps);
    } catch (err: any) {
      console.error("Failed to load departure:", err);
      showErrorRef.current(loadErrorMsgRef.current);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    if (!id) return;
    void loadDeparture();
  }, [id, loadDeparture]);

  const passengers: DeparturePassenger[] = Array.isArray((manifest as any)?.manifest)
    ? (manifest as any).manifest
    : (manifest as any)?.passengers || [];
  const summary = manifest?.summary ?? {};

  // Normalize seat/paid/debt fields to support either shape
  const normPax: DeparturePassenger[] = passengers.map((p: any) => ({
    ...p,
    id: p.id ?? p.passengerId ?? '',
    seatNumber: p.seatNumber ?? p.seat ?? null,
    paidAmount: p.paidAmount ?? p.paid ?? 0,
    debtAmount: p.debtAmount ?? p.debt ?? 0,
    status: p.reservationStatus || p.status || 'pending',
  }));

  const departureDefaultEmail = useMemo(
    () => normPax.find((p) => p.email)?.email || "",
    [normPax],
  );
  const departureDefaultPhone = useMemo(
    () => normPax.find((p) => p.phone)?.phone || "",
    [normPax],
  );

  // Open document editor for a passenger
  const openDocEditor = (p: DeparturePassenger) => {
    setEditingPassenger(p);
    setDocForm({
      id_document_type: p.id_document_type || "",
      id_document_number: p.id_document_number || "",
      id_document_expiry: p.id_document_expiry || "",
      nationality: p.nationality || "",
      date_of_birth: p.date_of_birth || "",
    });
    setDocError(null);
  };

  // Save passenger document data
  const handleDocSave = async () => {
    if (!editingPassenger?.id) return;
    setDocSaving(true);
    setDocError(null);
    try {
      const body: Record<string, string | null> = {};
      for (const [k, v] of Object.entries(docForm)) {
        body[k] = v === "" ? null : v;
      }
      await updateDeparturePassenger(editingPassenger.id, body);
      const [freshMani, freshDep] = await Promise.all([
        getDeparturePassengers(id!),
        getDeparture(id!),
      ]);
      setManifest(freshMani);
      setDeparture(freshDep);
      setEditingPassenger(null);
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || t.common.error;
      setDocError(msg);
    } finally {
      setDocSaving(false);
    }
  };

  const openFlightSelector = async (asSegment = false) => {
    setSegmentMode(asSegment);
    if (!asSegment) setAttachDirection("outbound");
    setFlightModalOpen(true);
    setFlightError(null);
    setFlightsLoading(true);
    try {
      const result = await getFlights({ active: "true", limit: 100 });
      setFlights(result.data || []);
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || t.departure.loadFlightsError;
      setFlightError(msg);
    } finally {
      setFlightsLoading(false);
    }
  };

  const handleLinkFlight = async (flightId: string | null) => {
    if (!id) return;
    setFlightSaving(true);
    setFlightError(null);
    try {
      await updateDeparture(id, { flight_id: flightId });
      const freshDep = await getDeparture(id);
      setDeparture(freshDep);
      setFlightModalOpen(false);
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || t.departure.saveFlightError;
      setFlightError(msg);
    } finally {
      setFlightSaving(false);
    }
  };

  const handleUnlinkFlight = () => handleLinkFlight(null);

  const loadFlightSegments = async () => {
    if (!id) return;
    setSegmentsLoading(true);
    try {
      setFlightSegments(await getDepartureFlightSegments(id));
    } catch {
      setFlightSegments([]);
    } finally {
      setSegmentsLoading(false);
    }
  };

  useEffect(() => {
    loadFlightSegments();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const handleAttachSegment = async (flightId: string) => {
    if (!id) return;
    setFlightSaving(true);
    setFlightError(null);
    try {
      const nextOrder = flightSegments.filter((s) => s.direction === attachDirection).length + 1;
      await linkFlightToDeparture(id, flightId, attachDirection, nextOrder);
      await loadFlightSegments();
      setDeparture(await getDeparture(id));
      setFlightModalOpen(false);
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || t.operations.flights.attachError;
      setFlightError(msg);
    } finally {
      setFlightSaving(false);
    }
  };

  const handleRemoveSegment = async (segmentId: string) => {
    if (!id) return;
    setSegmentsBusy(true);
    setFlightError(null);
    try {
      await unlinkFlightFromDeparture(id, segmentId);
      await loadFlightSegments();
      setDeparture(await getDeparture(id));
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || t.operations.flights.unlinkError;
      setFlightError(msg);
    } finally {
      setSegmentsBusy(false);
    }
  };

  const handleMoveSegment = async (segmentId: string, delta: number) => {
    const s = flightSegments.find((x) => x.id === segmentId);
    if (!s || !id) return;
    const siblings = flightSegments
      .filter((x) => x.direction === s.direction)
      .sort((a, b) => a.segmentOrder - b.segmentOrder);
    const idx = siblings.findIndex((x) => x.id === segmentId);
    const target = siblings[idx + delta];
    if (!target) return;
    setSegmentsBusy(true);
    setFlightError(null);
    try {
      // Backend atomic reorder requires the COMPLETE current segment set.
      // Swap only the two intended segmentOrder values; every other segment
      // (including other directions) is included unchanged.
      await reorderFlightSegments(
        id,
        flightSegments.map((seg) => {
          if (seg.id === s.id) return { id: seg.id, direction: seg.direction, segmentOrder: target.segmentOrder };
          if (seg.id === target.id) return { id: seg.id, direction: seg.direction, segmentOrder: s.segmentOrder };
          return { id: seg.id, direction: seg.direction, segmentOrder: seg.segmentOrder };
        }),
      );
      await loadFlightSegments();
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || t.operations.flights.reorderError;
      setFlightError(msg);
    } finally {
      setSegmentsBusy(false);
    }
  };

  const openSegmentAttacher = () => {
    setAttachDirection("outbound");
    openFlightSelector(true);
  };

  const openPackage = () => {
    if (!departure?.package_id) return;
    navigate(`/packages?packageId=${encodeURIComponent(departure.package_id)}`);
  };

  const openHotel = (hotelId: string) => {
    navigate(`/operations/hotels?hotelId=${encodeURIComponent(hotelId)}`);
  };

  const openFlights = () => {
    navigate(
      departure?.linkedFlight?.id
        ? `/operations/flights?flightId=${encodeURIComponent(departure.linkedFlight.id)}`
        : "/operations/flights",
    );
  };

  const totalGuests = summary.totalGuests ?? departure?.booked ?? 0;
  const occupancyPct = departure && departure.capacity > 0
    ? Math.round((totalGuests / departure.capacity) * 100)
    : 0;
  const overCapacity = departure ? Math.max(0, totalGuests - departure.capacity) : 0;
  const confirmedGuests = summary.confirmedGuests ?? 0;
  const totalDebt = summary.totalDebt ?? 0;
  const totalPaid = summary.totalPaid ?? 0;
  const currency = summary.currency || departure?.packages?.currency || "BAM";
  const allocations = summary.allocations || [];
  const allocationHotelCount = new Set((departure?.hotelAllocations || []).map((allocation: any) => allocation.hotel_id || allocation.hotelId).filter(Boolean)).size;
  const relatedHotels = useMemo(() => {
    const map = new Map<string, { id: string; name: string }>();

    for (const allocation of (departure?.hotelAllocations || [])) {
      const hotelId = allocation?.hotel_id || allocation?.hotels?.id;
      const hotelName = allocation?.hotels?.name;
      if (hotelId && hotelName && !map.has(hotelId)) {
        map.set(hotelId, { id: hotelId, name: hotelName });
      }
    }

    for (const linked of (departure?.packageHotels || [])) {
      const hotelId = linked?.hotelId || linked?.hotel_id || linked?.hotel?.id || linked?.hotels?.id;
      const hotelName = linked?.hotel?.name || linked?.hotels?.name || linked?.hotel_name;
      if (hotelId && hotelName && !map.has(hotelId)) {
        map.set(hotelId, { id: hotelId, name: hotelName });
      }
    }

    return Array.from(map.values());
  }, [departure?.hotelAllocations, departure?.packageHotels]);
  const capabilities: DepartureCapabilities | undefined = (departure as any)?.capabilities;
  const transportConfigured = capabilities?.hasBusTransport || capabilities?.hasFlight || false;
  const confirmedCostItems = profitability?.costItems.filter((item) => item.confirmationStatus === "confirmed").length ?? 0;
  const totalCostItems = profitability?.costItems.length ?? 0;
  const readinessItems = departure ? [
    {
      label: t.departure.capacityAndManifest,
      detail: overCapacity > 0
        ? t.departure.capacityOverBy.replace("{over}", String(overCapacity)).replace("{capacity}", String(departure.capacity))
        : t.departure.noPassengers,
      ready: totalGuests > 0 && overCapacity <= 0,
    },
    {
      label: t.departure.reservationConfirmations,
      detail: totalGuests > 0
        ? t.departure.confirmedOfTotal.replace("{confirmed}", String(confirmedGuests)).replace("{total}", String(totalGuests))
        : t.departure.noReservationsToConfirm,
      ready: totalGuests > 0 && confirmedGuests === totalGuests,
    },
    {
      label: t.departure.billing,
      detail: totalDebt > 0
        ? t.departure.remainingDebt.replace("{amount}", formatCurrency(totalDebt, currency, locale))
        : t.departure.noDebt,
      ready: totalGuests > 0 && totalDebt <= 0,
    },
    ...(capabilities?.hasAccommodation ? [{
      label: t.departure.accommodation,
      detail: allocations.length > 0
        ? t.departure.activeHotelAllocations.replace("{count}", String(allocations.length))
        : t.departure.noAccommodationConfigured,
      ready: allocations.length > 0,
      action: () => setActiveTab("hotels"),
    }] : []),
    {
      label: t.departure.transport,
      detail: transportConfigured
        ? t.departure.transportCapacity
            .replace("{type}", departure.transport_type === "flight" ? t.departure.airTransport : t.departure.busTransport)
            .replace("{capacity}", String(departure.transport_capacity || departure.capacity))
        : t.departure.noTransportAvailable,
      ready: transportConfigured,
      action: () => setActiveTab("overview"),
    },
  ] : [];
  const readyCount = readinessItems.filter((item) => item.ready).length;
  const readinessPct = readinessItems.length > 0 ? Math.round((readyCount / readinessItems.length) * 100) : 0;

  // ENHANCED passenger columns
  const enhancedPassengerCols: Column<DeparturePassenger>[] = [
    {
      key: "fullName",
      header: t.departure.fullName,
      render: (v, item) => (
        <div>
          <span className="font-medium dark:text-white">{String(v)}</span>
          {item.groupName && (
            <span className="ml-2 inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-medium" style={item.groupColor ? { backgroundColor: item.groupColor + "20", color: item.groupColor } : {}}>
              {item.groupName}
            </span>
          )}
        </div>
      ),
    },
    { key: "phone", header: t.departure.phone, render: (v) => v ? <span className="text-gray-600 dark:text-gray-300">{String(v)}</span> : <span className="text-gray-400">—</span> },
    {
      key: "seat",
      header: t.departure.seat,
      render: (v) => v ? <Badge color="primary" size="sm">{String(v)}</Badge> : <span className="text-xs text-gray-400">{t.departure.noSeat}</span>,
    },
    {
      key: "roomType",
      header: t.departure.room,
      render: (v, item) => v ? (
        <span className="text-xs">
          <Badge color="light" size="sm">{String(v)}</Badge>
          {item.hotelName && <span className="ml-1 text-gray-400">{item.hotelName}</span>}
        </span>
      ) : <span className="text-xs text-gray-400">{t.departure.noRoom}</span>,
    },
    {
      key: "reservationId",
      header: t.departure.reservation,
      render: (v, item) => (
        <button
          type="button"
          onClick={() => openReservation(String(v))}
          className="text-brand-600 hover:text-brand-700 dark:text-brand-400 dark:hover:text-brand-300 text-xs font-medium underline underline-offset-2"
        >
          {item.fullName?.split(" ")[0] || String(v).slice(0, 8)}
        </button>
      ),
    },
    { key: "paidAmount", header: t.departure.colPaid, render: (v) => <span className="text-success-600 dark:text-success-400 font-medium">{formatCurrency(Number(v), currency, locale)}</span> },
    { key: "debtAmount", header: t.departure.colDebt, render: (v) => Number(v) > 0 ? <span className="text-error-600 font-semibold">{formatCurrency(Number(v), currency, locale)}</span> : <span className="text-gray-400">—</span> },
    {
      key: "documentReadinessStatus",
      header: t.departure.documents,
      render: (v) => {
        const s = String(v);
        const label = (t.departure.documentStatus as Record<string, string>)[s] || s;
        if (s === "ready") return <span className="text-success-600 dark:text-success-400 text-xs font-medium">{label}</span>;
        if (s === "missing") return <span className="text-warning-600 dark:text-warning-400 text-xs font-medium">{label}</span>;
        if (s === "expired_before_departure" || s === "expired_before_return") return <span className="text-error-600 dark:text-error-400 text-xs font-medium">{label}</span>;
        if (s === "not_required") return <span className="text-gray-400 text-xs">{label}</span>;
        return <span className="text-gray-400">—</span>;
      },
    },
    {
      key: "actions",
      header: "",
      render: (_v, item) => (
        <div className="flex items-center gap-1">
          {capabilities?.needTravelDocuments && (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); openDocEditor(item); }}
              className="rounded-lg p-1.5 text-gray-400 transition-colors hover:bg-gray-100 hover:text-brand-600 dark:hover:bg-white/[0.06] dark:hover:text-brand-400"
              title={t.departure.editDocuments}
            >
              <svg className="size-3.5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0 1 15.75 21H5.25A2.25 2.25 0 0 1 3 18.75V8.25A2.25 2.25 0 0 1 5.25 6H10" />
              </svg>
            </button>
          )}
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); openEditModal(item); }}
            className="rounded-lg p-1.5 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-white/[0.06] dark:hover:text-white"
            title={t.departure.editPassenger}
          >
            <svg className="size-3.5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L6.832 19.82a4.5 4.5 0 0 1-1.897 1.13l-2.685.8.8-2.685a4.5 4.5 0 0 1 1.13-1.897L16.863 4.487Z" />
            </svg>
          </button>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); openDeleteModal(item); }}
            className="rounded-lg p-1.5 text-gray-400 transition-colors hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10 dark:hover:text-red-400"
            title={t.departure.deletePassenger}
          >
            <svg className="size-3.5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0" />
            </svg>
          </button>
        </div>
      ),
    },
  ];

  const allPassengerCols = enhancedPassengerCols;

  // Lightweight columns for the grouped "Razvrstavanje" table. The /groups endpoint
  // returns passenger rows shaped as { name, phone, partySize, roomType, hotel } —
  // NOT the manifest shape — so the full manifest columns (fullName/reservationId/
  // paidAmount) rendered "undefined". These columns read the actual fields.
  const groupPassengerCols: Column<any>[] = [
    { key: "name", header: t.departure.fullName, render: (v) => <span className="font-medium dark:text-white">{v ? String(v) : "—"}</span> },
    { key: "phone", header: t.departure.phone, render: (v) => v ? <span className="text-gray-600 dark:text-gray-300">{String(v)}</span> : <span className="text-gray-400">—</span> },
    { key: "partySize", header: t.departure.partySize, render: (v) => <span className="text-gray-600 dark:text-gray-300">{Number(v) || 1}</span> },
    {
      key: "roomType",
      header: t.departure.room,
      render: (v, item: any) => v ? (
        <span className="text-xs">
          <Badge color="light" size="sm">{String(v)}</Badge>
          {item.hotel && <span className="ml-1 text-gray-400">{String(item.hotel)}</span>}
        </span>
      ) : <span className="text-xs text-gray-400">{t.departure.noRoom}</span>,
    },
  ];

  // Quick filters - combine doc readiness with unseated/noRoom
  const quickFiltered = useMemo(() => {
    let result = [...normPax];
    if (quickFilter === "unseated") result = result.filter((p) => !p.seat);
    if (quickFilter === "noRoom") result = result.filter((p) => !p.roomType);
    if (quickFilter === "docAttention" && capabilities?.needTravelDocuments) {
      result = result.filter((p) =>
        !p.documentReadinessStatus ||
        (p.documentReadinessStatus !== "ready" && p.documentReadinessStatus !== "not_required")
      );
    }
    return result;
  }, [normPax, quickFilter, capabilities?.needTravelDocuments]);

  const openReservation = (reservationId: string) => {
    navigate(`/reservations/${reservationId}`);
  };

  const openAddModal = () => {
    setPaxForm({});
    setPaxError(null);
    setShowAddModal(true);
  };

  const openCostModal = (item?: DepartureCostItem) => {
    setProfitError(null);
    setEditingCostItem(item || null);
    setCostForm({
      category: item?.category || "other",
      label: item?.label || "",
      quantity: item ? String(item.quantity) : "1",
      unitCost: item ? String(item.unitCost) : "",
      supplierId: item?.supplierId || "",
      notes: item?.notes || "",
    });
    setShowCostModal(true);
  };

  const handleSaveCostItem = async () => {
    if (!id || !profitability || costSaveLock.current) return;
    if (!costForm.label.trim()) {
      setProfitError(t.departure.finance.labelRequired);
      return;
    }

    const quantity = Number(costForm.quantity);
    const unitCost = Number(costForm.unitCost);
    if (!costForm.unitCost.trim() || !Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(unitCost) || unitCost < 0) {
      setProfitError(t.departure.finance.invalidAmount);
      return;
    }

    costSaveLock.current = true;
    setCostSaving(true);
    setProfitError(null);
    try {
      const payload = {
        category: costForm.category,
        label: costForm.label.trim(),
        quantity,
        unitCost,
        currency: profitability.currency,
        supplierId: costForm.supplierId || null,
        notes: costForm.notes.trim(),
      };
      if (editingCostItem) await updateDepartureCostItem(id, editingCostItem.id, payload);
      else await createDepartureCostItem(id, payload);
      setShowCostModal(false);
      await loadProfitability();
    } catch (err: any) {
      setProfitError((err?.response?.data?.code || err?.code) === 'PAYABLE_COST_LOCKED' ? t.supplierPayables.sourceLocked : err?.response?.data?.message || err?.message || t.departure.finance.saveError);
    } finally {
      costSaveLock.current = false;
      setCostSaving(false);
    }
  };

  const handleDeleteCostItem = async (item: DepartureCostItem) => {
    if (!id) return;
    setProfitError(null);
    try {
      await deleteDepartureCostItem(id, item.id);
      await loadProfitability();
    } catch (err: any) {
      setProfitError((err?.response?.data?.code || err?.code) === 'PAYABLE_COST_LOCKED' ? t.supplierPayables.sourceLocked : err?.response?.data?.message || err?.message || t.departure.finance.deleteError);
    }
  };

  const handleAddPassenger = async () => {
    if (!id) return;
    const rid = paxForm.reservation_id;
    if (!rid) { setPaxError(t.departure.noReservationSelected); return; }
    if (!paxForm.full_name?.trim()) { setPaxError(t.departure.nameRequired); return; }
    setPaxSaving(true);
    setPaxError(null);
    try {
      await createDeparturePassenger({
        reservation_id: rid,
        departure_id: id,
        full_name: paxForm.full_name.trim(),
        phone: paxForm.phone?.trim() || undefined,
        email: paxForm.email?.trim() || undefined,
        nationality: paxForm.nationality?.trim() || undefined,
        date_of_birth: paxForm.date_of_birth || undefined,
      });
      const fresh = await getDeparturePassengers(id);
      setManifest(fresh);
      setShowAddModal(false);
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || t.common.error;
      setPaxError(msg);
    } finally {
      setPaxSaving(false);
    }
  };

  const openEditModal = (p: DeparturePassenger) => {
    setTargetPassenger(p);
    setPaxForm({
      full_name: p.fullName || '',
      phone: p.phone || '',
      email: p.email || '',
      nationality: p.nationality || '',
      date_of_birth: p.date_of_birth || '',
    });
    setPaxError(null);
    setShowEditModal(true);
  };

  const handleEditPassenger = async () => {
    if (!targetPassenger?.id) return;
    if (!paxForm.full_name?.trim()) { setPaxError(t.departure.nameRequired); return; }
    setPaxSaving(true);
    setPaxError(null);
    try {
      const payload: Record<string, string> = {
        full_name: paxForm.full_name.trim(),
      };
      const phone = paxForm.phone?.trim();
      const email = paxForm.email?.trim();
      const nationality = paxForm.nationality?.trim();
      const dateOfBirth = paxForm.date_of_birth?.trim();
      if (phone) payload.phone = phone;
      if (email) payload.email = email;
      if (nationality) payload.nationality = nationality;
      if (dateOfBirth) payload.date_of_birth = dateOfBirth;
      await updateDeparturePassenger(targetPassenger.id, payload);
      const fresh = await getDeparturePassengers(id!);
      setManifest(fresh);
      setShowEditModal(false);
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || t.common.error;
      setPaxError(msg);
    } finally {
      setPaxSaving(false);
    }
  };

  const openDeleteModal = (p: DeparturePassenger) => {
    setTargetPassenger(p);
    setPaxError(null);
    setShowDeleteModal(true);
  };

  const handleDeletePassenger = async () => {
    if (!targetPassenger?.id) return;
    setPaxSaving(true);
    setPaxError(null);
    try {
      await deleteDeparturePassenger(targetPassenger.id);
      const fresh = await getDeparturePassengers(id!);
      setManifest(fresh);
      setShowDeleteModal(false);
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || t.common.error;
      setPaxError(msg);
    } finally {
      setPaxSaving(false);
    }
  };

  if (loading) {
    return (
      <>
        <PageMeta title={t.departure.loadingTitle} description={t.departure.loadingDescription} />
        <div className="p-4 sm:p-6">
          <div className="mb-5 h-8 w-24 animate-pulse rounded-lg bg-gray-200 dark:bg-gray-800" />
          <div className="h-52 animate-pulse rounded-2xl bg-gray-100 dark:bg-white/[0.04]" />
          <div className="mt-6 grid gap-5 lg:grid-cols-3">
            <div className="h-80 animate-pulse rounded-2xl bg-gray-100 dark:bg-white/[0.04] lg:col-span-2" />
            <div className="h-80 animate-pulse rounded-2xl bg-gray-100 dark:bg-white/[0.04]" />
          </div>
        </div>
      </>
    );
  }

  if (!departure) {
    return (
      <div className="p-6">
        <EmptyState title={t.departure.notFound} description={t.departure.notFoundDescription} action={{ label: t.departure.backToDepartures, onClick: () => navigate("/departures") }} />
      </div>
    );
  }

  const tabs: { key: Tab; label: string; count?: number }[] = [
    { key: "overview", label: t.departure.overview },
    { key: "passengers", label: t.departure.passengers, count: totalGuests },
    { key: "razvrstavanje", label: t.departure.razvrstavanje, count: (groupBy === "hotel" ? groups?.byHotel : groups?.byAgent)?.length },
    { key: "drustva", label: t.departure.drustva.label },
    ...(canViewFinance ? [{ key: "finance" as Tab, label: t.departure.finance.title }] : []),
    ...(capabilities?.hasAccommodation ? [{ key: "hotels" as Tab, label: t.departure.accommodation, count: allocationHotelCount || relatedHotels.length || undefined }] : []),
  ];

  const currentGroups = groupBy === "hotel" ? groups?.byHotel || [] : groups?.byAgent || [];

  return (
    <>
      <PageMeta title={`${departure.packageName} | Travline`} description={t.departure.departureDateMeta.replace("{date}", formatDate(departure.depart_at, locale))} />

      <div className="p-4 sm:p-6">
        <button
          type="button"
          onClick={() => navigate("/departures")}
          className="mb-5 inline-flex items-center gap-2 text-sm font-medium text-gray-500 transition-colors hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:text-gray-400 dark:hover:text-white"
        >
          <ChevronLeftIcon className="size-4" aria-hidden="true" />
          {t.departure.allDepartures}
        </button>

        <section className="mb-6 overflow-hidden rounded-2xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-white/[0.03]">
          <div className="flex flex-col gap-6 p-5 sm:p-6 lg:flex-row lg:items-start lg:justify-between">
            <div className="min-w-0">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-600 dark:text-brand-400">{t.departure.travelWorkspace}</span>
                {statusBadge(departure.status, t.departure.statusLabels)}
              </div>
              <h1 className="text-2xl font-semibold tracking-tight text-gray-950 dark:text-white sm:text-3xl">{departure.packageName}</h1>
              <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{departure.destination}</p>
              {departure.package_id && (
                <div className="mt-3">
                  <Button variant="outline" size="sm" onClick={openPackage}>
                    {t.departure.openPackage}
                  </Button>
                </div>
              )}
              <div className="mt-5 flex flex-col gap-2 text-sm text-gray-600 dark:text-gray-300 sm:flex-row sm:flex-wrap sm:gap-x-6">
                <span className="inline-flex items-center gap-2">
                  <CalenderIcon className="size-4 text-gray-400" aria-hidden="true" />
                  {formatDateTime(departure.depart_at, locale)} — {formatDateTime(departure.return_at, locale)}
                </span>
                <span className="inline-flex items-center gap-2">
                  <PlugInIcon className="size-4 text-gray-400" aria-hidden="true" />
                  {capabilities?.hasFlight ? t.departure.airTransport : capabilities?.hasBusTransport ? t.departure.busTransport : t.departure.noTransportDefined}
                </span>
              </div>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row lg:shrink-0">
              <div className="relative">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setDocsMenuOpen((prev) => !prev)}
                  className="w-full justify-center gap-2 sm:w-auto"
                  aria-expanded={docsMenuOpen}
                >
                  <DocsIcon className="size-4 text-brand-600" aria-hidden="true" />
                  {t.departure.documentsMenu.title}
                  <ChevronDownIcon className="size-3.5 text-gray-400" aria-hidden="true" />
                </Button>
                {docsMenuOpen && (
                  <>
                    <div className="fixed inset-0 z-20" onClick={() => setDocsMenuOpen(false)} />
                    <div className="absolute right-0 top-full z-30 mt-2 w-72 rounded-xl border border-gray-200 bg-white p-2 shadow-xl dark:border-gray-800 dark:bg-gray-900">
                      <div className="px-3 py-1.5 text-xs font-semibold uppercase tracking-wider text-gray-400">
                        {t.departure.documentsMenu.title}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDownloadDocument("manifest-pdf")}
                        disabled={!!downloadingDoc}
                        className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-gray-700 hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-white/[0.06]"
                      >
                        <DocsIcon className="size-4 text-brand-600" />
                        <span>{t.departure.documentsMenu.manifestPdf}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadDocument("manifest-csv")}
                        disabled={!!downloadingDoc}
                        className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-gray-700 hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-white/[0.06]"
                      >
                        <DownloadIcon className="size-4 text-green-600" />
                        <span>{t.departure.documentsMenu.manifestCsv}</span>
                      </button>
                      <div className="my-1 border-t border-gray-100 dark:border-gray-800" />
                      <button
                        type="button"
                        onClick={() => handleDownloadDocument("rooming-pdf")}
                        disabled={!!downloadingDoc}
                        className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-gray-700 hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-white/[0.06]"
                      >
                        <BoxIcon className="size-4 text-indigo-600" />
                        <span>{t.departure.documentsMenu.roomingPdf}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadDocument("rooming-csv")}
                        disabled={!!downloadingDoc}
                        className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-gray-700 hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-white/[0.06]"
                      >
                        <DownloadIcon className="size-4 text-green-600" />
                        <span>{t.departure.documentsMenu.roomingCsv}</span>
                      </button>
                      {departure.transport_type === "bus" && (
                        <>
                          <div className="my-1 border-t border-gray-100 dark:border-gray-800" />
                          <button
                            type="button"
                            onClick={() => handleDownloadDocument("bus-pdf")}
                            disabled={!!downloadingDoc}
                            className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-gray-700 hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-white/[0.06]"
                          >
                            <PlugInIcon className="size-4 text-amber-600" />
                            <span>{t.departure.documentsMenu.busSeatingPdf}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDownloadDocument("bus-csv")}
                            disabled={!!downloadingDoc}
                            className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-gray-700 hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-white/[0.06]"
                          >
                            <DownloadIcon className="size-4 text-green-600" />
                            <span>{t.departure.documentsMenu.busSeatingCsv}</span>
                          </button>
                        </>
                      )}
                      <div className="my-1 border-t border-gray-100 dark:border-gray-800" />
                      <button
                        type="button"
                        onClick={() => handleDownloadDocument("vouchers-pdf")}
                        disabled={!!downloadingDoc}
                        className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-gray-700 hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-white/[0.06]"
                      >
                        <DocsIcon className="size-4 text-purple-600" />
                        <span>{t.departure.documentsMenu.vouchersBatchPdf}</span>
                      </button>
                    </div>
                  </>
                )}
              </div>
              <Button variant="outline" size="sm" onClick={() => setActiveTab("passengers")} className="justify-center gap-2">
                <GroupIcon className="size-4" aria-hidden="true" /> {t.departure.passengerList}
              </Button>
              <Button size="sm" onClick={() => navigate(`/reservations?departureId=${departure.id}`)} className="justify-center gap-2">
                <ListIcon className="size-4" aria-hidden="true" /> {t.departure.reservationsBtn}
              </Button>
              <ImportFromDocumentButton documentTypeHint="passenger_list" targetEntityType="departure" targetEntityId={departure.id} />
            </div>
          </div>

          <div className="grid border-t border-gray-200 dark:border-gray-800 sm:grid-cols-2 xl:grid-cols-4">
            <WorkspaceMetric icon={GroupIcon} label={t.departure.metricPassengers} value={`${totalGuests}`} detail={t.departure.metricConfirmedSuffix.replace("{n}", String(confirmedGuests))} />
            <WorkspaceMetric icon={DollarLineIcon} label={t.departure.metricCollected} value={formatCurrency(totalPaid, currency, locale)} detail={totalDebt > 0 ? t.departure.metricDebtSuffix.replace("{amount}", formatCurrency(totalDebt, currency, locale)) : t.departure.metricNoDebt} attention={totalDebt > 0} />
            {capabilities?.hasAccommodation && <WorkspaceMetric icon={BoxIcon} label={t.departure.metricAccommodation} value={`${allocationHotelCount || relatedHotels.length}`} detail={allocations.length > 0 ? t.departure.metricAllocationsSuffix.replace("{n}", String(allocations.length)) : t.departure.metricNoAllocation} attention={allocations.length === 0} />}
            <WorkspaceMetric icon={ListIcon} label={t.departure.metricReadiness} value={`${readinessPct}%`} detail={t.departure.metricReadySuffix.replace("{ready}", String(readyCount)).replace("{total}", String(readinessItems.length))} attention={readinessPct < 100} />
          </div>
        </section>

        <ContextualSignalsBanner module="departures" entityId={departure.id} />

        <div className="mb-6 flex gap-1 overflow-x-auto border-b border-gray-200 dark:border-gray-800">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              onClick={() => setActiveTab(tab.key)}
              className={`shrink-0 px-4 py-3 text-sm font-medium border-b-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500 ${
                activeTab === tab.key
                  ? "border-brand-500 text-brand-600 dark:text-brand-400"
                  : "border-transparent text-gray-500 hover:text-gray-700 dark:hover:text-gray-300"
              }`}
            >
              {tab.label}{tab.count !== undefined ? ` (${tab.count})` : ""}
            </button>
          ))}
        </div>

        {activeTab === "overview" && (
          <>
          <DepartureReadinessCard departureId={departure.id} />
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            <section className="rounded-2xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-white/[0.03] lg:col-span-2">
              <div className="border-b border-gray-200 px-5 py-4 dark:border-gray-800 sm:px-6">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2 className="font-semibold text-gray-950 dark:text-white">{t.departure.metricReadiness}</h2>
                    <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{t.departure.readinessSubtitle}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="h-2 w-24 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800" aria-hidden="true">
                      <div className="h-full rounded-full bg-brand-500" style={{ width: `${readinessPct}%` }} />
                    </div>
                    <span className="text-sm font-semibold text-gray-900 dark:text-white">{readinessPct}%</span>
                  </div>
                </div>
              </div>
              {capabilities?.hasFlight && (
                <div className="border-b border-gray-200 px-5 py-4 dark:border-gray-800 sm:px-6">
                  <div className={`rounded-xl border p-4 ${
                    capabilities.flightConfigured
                      ? "border-gray-200 bg-gray-50 dark:border-gray-800 dark:bg-white/[0.02]"
                      : "border-warning-200 bg-warning-50 dark:border-warning-500/30 dark:bg-warning-500/10"
                  }`}>
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-gray-500 dark:text-gray-400">{t.departure.flightContext}</p>
                        {capabilities.flightConfigured ? (
                          <>
                            {departure.linkedFlight ? (
                              <>
                                <h3 className="mt-1 text-sm font-semibold text-gray-950 dark:text-white">
                                  {departure.linkedFlight.airline} {departure.linkedFlight.flight_number}
                                </h3>
                                <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
                                  {departure.linkedFlight.departure_airport} → {departure.linkedFlight.arrival_airport}
                                </p>
                                <div className="mt-3 grid gap-2 text-xs text-gray-500 dark:text-gray-400 sm:grid-cols-2">
                                  <span>{t.departure.departureTime}: {formatDateTime(departure.linkedFlight.departure_time, locale)}</span>
                                  <span>{t.departure.arrivalTime}: {formatDateTime(departure.linkedFlight.arrival_time, locale)}</span>
                                </div>
                              </>
                            ) : (
                              <h3 className="mt-1 text-sm font-semibold text-gray-950 dark:text-white">{t.departure.flightReady}</h3>
                            )}
                          </>
                        ) : (
                          <>
                            <h3 className="mt-1 text-sm font-semibold text-warning-700 dark:text-warning-400">{t.departure.flightNotConfigured}</h3>
                            <p className="mt-1 max-w-2xl text-sm text-warning-700/90 dark:text-warning-300">{t.departure.flightNotConfiguredDetail}</p>
                          </>
                        )}
                      </div>
                      <div className="flex shrink-0 flex-col gap-2 sm:flex-row">
                        <Button variant="outline" size="sm" onClick={() => openFlightSelector(false)} className="justify-center">
                          {departure.linkedFlight ? t.departure.changeFlight : t.departure.linkFlight}
                        </Button>
                        <Button variant="outline" size="sm" onClick={openFlights} className="justify-center">
                          {t.departure.openFlights}
                        </Button>
                        {departure.linkedFlight && (
                          <Button variant="outline" size="sm" onClick={handleUnlinkFlight} disabled={flightSaving} className="justify-center">
                            {t.departure.unlinkFlight}
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}
              {capabilities?.hasFlight && (
                <div className="border-b border-gray-200 px-5 py-4 dark:border-gray-800 sm:px-6">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <p className="text-xs font-medium text-gray-500 dark:text-gray-400">{t.operations.flights.itinerary}</p>
                      <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-300">{t.operations.flights.itineraryDescription}</p>
                    </div>
                    <Button variant="outline" size="sm" onClick={openSegmentAttacher} className="justify-center">
                      <PlusIcon className="mr-1.5 size-4" aria-hidden="true" />
                      {t.operations.flights.attachFlight}
                    </Button>
                  </div>
                  {flightError && (
                    <div role="alert" className="mt-4 rounded-lg border border-error-200 bg-error-50 p-3 text-sm text-error-700 dark:border-error-800 dark:bg-error-500/10 dark:text-error-400">
                      {flightError}
                    </div>
                  )}

                  {segmentsLoading ? (
                    <div className="mt-4 space-y-3">
                      {[0, 1].map((item) => (
                        <div key={item} className="h-16 animate-pulse rounded-xl bg-gray-100 dark:bg-white/[0.04]" />
                      ))}
                    </div>
                  ) : flightSegments.length > 0 ? (
                    <div className="mt-4 space-y-3">
                      {([...flightSegments] as FlightSegment[])
                        .sort((a, b) => a.segmentOrder - b.segmentOrder)
                        .map((seg) => {
                        const dirLabel = seg.direction === "outbound" ? t.operations.flights.directionOutbound : seg.direction === "return" ? t.operations.flights.directionReturn : t.operations.flights.directionOther;
                        const siblings = flightSegments.filter((x) => x.direction === seg.direction);
                        return (
                          <div key={seg.id} className="flex flex-col gap-3 rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-white/[0.02] sm:flex-row sm:items-center sm:justify-between">
                            <div className="flex min-w-0 items-start gap-3">
                              <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-gray-100 text-xs font-semibold text-gray-600 dark:bg-white/[0.06] dark:text-gray-300">
                                {seg.segmentOrder}
                              </span>
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-sm font-semibold text-gray-950 dark:text-white">
                                    {seg.flight ? `${seg.flight.airline} ${seg.flight.flightNumber}` : t.operations.flights.noFlightsAvailable}
                                  </span>
                                  <Badge color={seg.direction === "outbound" ? "primary" : seg.direction === "return" ? "info" : "light"} size="sm">
                                    {dirLabel}
                                  </Badge>
                                </div>
                                {seg.flight && (
                                  <>
                                    <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
                                      {seg.flight.departureAirport} → {seg.flight.arrivalAirport}
                                    </p>
                                    <div className="mt-2 grid gap-2 text-xs text-gray-500 dark:text-gray-400 sm:grid-cols-2">
                                      <span>{t.departure.departureTime}: {formatDateTime(seg.flight.departureTime, locale)}</span>
                                      <span>{t.departure.arrivalTime}: {formatDateTime(seg.flight.arrivalTime, locale)}</span>
                                    </div>
                                  </>
                                )}
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <Button variant="outline" size="sm" onClick={() => navigate(`/operations/flights?flightId=${seg.flightId}`)} className="justify-center">
                                {t.operations.flights.openFlight}
                              </Button>
                              {siblings.length > 1 && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleMoveSegment(seg.id, -1)}
                                    disabled={segmentsBusy || seg.segmentOrder <= 1}
                                    aria-label={t.operations.flights.moveUp}
                                    title={t.operations.flights.moveUp}
                                    className="rounded-lg border border-gray-200 p-1.5 text-gray-500 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-800 dark:text-gray-400 dark:hover:bg-white/[0.03]"
                                  >
                                    <ArrowUpIcon className="size-4" aria-hidden="true" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleMoveSegment(seg.id, 1)}
                                    disabled={segmentsBusy || seg.segmentOrder >= siblings.length}
                                    aria-label={t.operations.flights.moveDown}
                                    title={t.operations.flights.moveDown}
                                    className="rounded-lg border border-gray-200 p-1.5 text-gray-500 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-800 dark:text-gray-400 dark:hover:bg-white/[0.03]"
                                  >
                                    <ArrowDownIcon className="size-4" aria-hidden="true" />
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                onClick={() => handleRemoveSegment(seg.id)}
                                disabled={segmentsBusy}
                                aria-label={t.operations.flights.removeSegment}
                                title={t.operations.flights.removeSegment}
                                className="rounded-lg border border-gray-200 p-1.5 text-gray-400 transition-colors hover:border-error-300 hover:text-error-500 disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-800 dark:hover:border-error-500/40"
                              >
                                <TrashBinIcon className="size-4" aria-hidden="true" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="mt-4">
                      <EmptyState title={t.operations.flights.itinerary} description={t.operations.flights.noSegments} />
                    </div>
                  )}
                </div>
              )}
              <div className="divide-y divide-gray-100 dark:divide-gray-800">
                {readinessItems.map((item) => (
                  <button
                    type="button"
                    key={item.label}
                    onClick={item.action}
                    className="flex w-full items-center gap-3 px-5 py-4 text-left transition-colors hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500 dark:hover:bg-white/[0.03] sm:px-6"
                  >
                    <span className={`flex size-8 shrink-0 items-center justify-center rounded-full ${item.ready ? "bg-success-50 text-success-600 dark:bg-success-500/10 dark:text-success-400" : "bg-warning-50 text-warning-600 dark:bg-warning-500/10 dark:text-warning-400"}`}>
                      {item.ready ? <CheckLineIcon className="size-4" aria-hidden="true" /> : <AlertIcon className="size-4" aria-hidden="true" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-gray-900 dark:text-white">{item.label}</span>
                      <span className="mt-0.5 block text-sm text-gray-500 dark:text-gray-400">{item.detail}</span>
                    </span>
                    <span className={`hidden text-xs font-semibold sm:block ${item.ready ? "text-success-600 dark:text-success-400" : "text-warning-600 dark:text-warning-400"}`}>
                      {item.ready ? t.departure.readyBadge : t.departure.attentionBadge}
                    </span>
                    <AngleRightIcon className="size-4 shrink-0 text-gray-400" aria-hidden="true" />
                  </button>
                ))}
              </div>
            </section>

            <aside className="rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-white/[0.03] sm:p-6">
              <h2 className="font-semibold text-gray-950 dark:text-white">{t.departure.tripSummary}</h2>
              <dl className="mt-5 space-y-4">
                <TripFact label={t.departure.factPeriod} value={`${formatDate(departure.depart_at, locale)} — ${formatDate(departure.return_at, locale)}`} />
                <TripFact label={t.departure.factDuration} value={t.departure.durationDays.replace("{count}", String(Math.max(1, Math.ceil((new Date(departure.return_at).getTime() - new Date(departure.depart_at).getTime()) / 86400000))))} />
                <TripFact label={t.departure.factCapacity} value={t.departure.capacitySummary.replace("{guests}", String(totalGuests)).replace("{capacity}", String(departure.capacity)).replace("{pct}", String(occupancyPct))} attention={overCapacity > 0} />
                <TripFact label={t.departure.factReservations} value={`${summary.totalReservations ?? 0}`} />
                <TripFact label={t.departure.factSalesAgents} value={`${groups?.byAgent.length ?? 0}`} />
                <TripFact label={t.departure.factGuides} value={`${summary.guides?.length ?? 0}`} />
              </dl>
              {relatedHotels.length > 0 && (
                <div className="mt-6 border-t border-gray-200 pt-4 dark:border-gray-800">
                  <p className="mb-3 text-xs font-medium uppercase tracking-[0.12em] text-gray-500 dark:text-gray-400">
                    {t.departure.relatedHotels}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {relatedHotels.map((hotel) => (
                      <Button key={hotel.id} variant="outline" size="sm" onClick={() => openHotel(hotel.id)}>
                        {t.departure.openHotel}: {hotel.name}
                      </Button>
                    ))}
                  </div>
                </div>
              )}
            </aside>

            <div className="lg:col-span-3">
              <div className="mb-5">
                <ManualMessageComposer
                  initialEmail={departureDefaultEmail}
                  initialPhone={departureDefaultPhone}
                  onSend={(payload) => sendDepartureManualMessage(departure.id, payload)}
                  onSent={() => setHistoryRefreshKey((value) => value + 1)}
                />
              </div>
              <CommunicationHistoryPanel
                relatedDepartureId={departure.id}
                refreshKey={historyRefreshKey}
              />
            </div>
          </div>
          </>
        )}

        {/* PASSENGERS TAB */}
        {activeTab === "passengers" && (
          <div className="space-y-6">
            {capabilities?.hasManagedSeatLayout && departure.transport_type === "bus" && (
              <>
                <AutoSeatingPanel
                  departureId={id!}
                  transportType={departure.transport_type as "bus" | "flight" | "none"}
                  hasVehicle={true}
                  onProposalChange={(assignments) => {
                    setSeatPreview(
                      (assignments ?? []).map((p) => ({ passengerId: p.passengerId, seatNumber: p.seatNumber })),
                    );
                  }}
                  onApplySuccess={() => loadDeparture()}
                />
                <ManualBusSeating
                  departureId={id!}
                  passengers={normPax}
                  transportType={departure.transport_type as string}
                  previewAssignments={seatPreview}
                />
              </>
            )}
            <div className="bg-white dark:bg-white/[0.03] border border-gray-200 dark:border-gray-800 rounded-2xl">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 px-6 py-3 dark:border-gray-800">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-gray-500 dark:text-gray-400">{t.departure.filter}:</span>
                  {(["all", "unseated", "noRoom", "docAttention"] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setQuickFilter(f)}
                      className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                        quickFilter === f
                          ? "bg-brand-500 text-white"
                          : "bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-400 dark:hover:bg-gray-700"
                      }`}
                    >
                      {(t.departure.quickFilters as Record<string, string>)[f]}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => handleDownloadDocument("manifest-pdf")}
                    disabled={!!downloadingDoc}
                    className="gap-1.5"
                    title={t.departure.documentsMenu.manifestPdf}
                  >
                    <DocsIcon className="size-4 text-brand-600" aria-hidden="true" />
                    {t.departure.manifestPdfShort}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => handleDownloadDocument("manifest-csv")}
                    disabled={!!downloadingDoc}
                    className="gap-1.5"
                    title={t.departure.documentsMenu.manifestCsv}
                  >
                    <DownloadIcon className="size-4 text-green-600" aria-hidden="true" />
                    {t.departure.manifestCsvShort}
                  </Button>
                  <Button size="sm" onClick={openAddModal} className="gap-1.5">
                    <PlusIcon className="size-4" aria-hidden="true" />
                    {t.departure.addPassenger}
                  </Button>
                </div>
              </div>
              <div className="p-6">
                {normPax.length > 0 ? (
                  <DataTable data={quickFiltered} columns={allPassengerCols} />
                ) : (
                  <EmptyState
                    title={t.departure.noPassengersTitle}
                    description={t.departure.noPassengersDesc}
                    action={{ label: t.departure.goToReservations, onClick: () => navigate("/reservations") }}
                  />
                )}
              </div>
            </div>
          </div>
        )}

        {/* RAZVRSTAVANJE TAB */}
        {activeTab === "razvrstavanje" && (
          <div>
            <div className="flex items-center justify-between mb-4">
              <p className="text-sm text-gray-500 dark:text-gray-400">
                {groupBy === "hotel" ? t.departure.groupingIntroHotel : t.departure.groupingIntroAgent}
              </p>
              <div className="inline-flex rounded-lg border border-gray-200 dark:border-gray-800 p-1">
                <button
                  onClick={() => setGroupBy("hotel")}
                  className={`px-3 py-1.5 text-sm rounded-md transition-colors ${groupBy === "hotel" ? "bg-brand-500 text-white" : "text-gray-500"}`}
                >
                  {t.departure.groupByHotel}
                </button>
                <button
                  onClick={() => setGroupBy("agent")}
                  className={`px-3 py-1.5 text-sm rounded-md transition-colors ${groupBy === "agent" ? "bg-brand-500 text-white" : "text-gray-500"}`}
                >
                  {t.departure.groupByAgent}
                </button>
              </div>
            </div>

            {currentGroups.length > 0 ? (
              <div className="space-y-4">
                {currentGroups.map((g, idx) => (
                  <div key={idx} className="bg-white dark:bg-white/[0.03] border border-gray-200 dark:border-gray-800 rounded-2xl overflow-hidden">
                    <div className="flex items-center justify-between px-6 py-4 bg-gray-50 dark:bg-white/[0.02] border-b border-gray-200 dark:border-gray-800">
                      <div>
                        <h4 className="font-semibold text-gray-900 dark:text-white">{g.label || (groupBy === "hotel" ? t.departure.noHotelFallback : t.departure.directSaleFallback)}</h4>
                        <p className="text-xs text-gray-500 mt-0.5">
                          {(g.count === 1 ? t.departure.passengerCountSingular : t.departure.passengerCountPlural).replace("{count}", String(g.count))}
                        </p>
                      </div>
                      <Badge color="primary" size="sm">{g.count}</Badge>
                    </div>
                    <div className="p-4">
                    <DataTable data={g.passengers} columns={groupPassengerCols} />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="bg-white dark:bg-white/[0.03] border border-gray-200 dark:border-gray-800 rounded-2xl p-6">
                <EmptyState title={t.departure.noGroupsTitle} description={groupBy === "hotel" ? t.departure.noGroupsHotelDesc : t.departure.noGroupsAgentDesc} />
              </div>
            )}
          </div>
        )}

        {/* DRUSTVA TAB */}
        {activeTab === "drustva" && (
          <DrustvaTab
            departureId={id || ""}
            passengers={normPax}
            groups={passengerGroups}
            onRefresh={async () => {
              if (!id) return;
              try {
                const gs = await getPassengerGroups(id);
                setPassengerGroups(gs);
              } catch { /* group load fail */ }
            }}
          />
        )}
        {activeTab === "finance" && canViewFinance && (
          <div className="space-y-5">
            {profitLoading && (
              <div className="rounded-2xl border border-gray-200 bg-white p-6 text-sm text-gray-500 dark:border-gray-800 dark:bg-white/[0.03] dark:text-gray-400">
                {t.departure.finance.loading}
              </div>
            )}
            {profitError && (
              <div className="rounded-2xl border border-error-200 bg-error-50 p-4 text-sm text-error-700 dark:border-error-500/20 dark:bg-error-500/10 dark:text-error-300">
                <div className="flex items-center justify-between gap-3">
                  <span>{profitError}</span>
                  <Button size="sm" variant="outline" onClick={loadProfitability}>{t.departure.finance.retry}</Button>
                </div>
              </div>
            )}
            {profitability && (
              <>
                {profitability.warnings.length > 0 && (
                  <div className="rounded-2xl border border-warning-200 bg-warning-50 p-4 text-sm text-warning-700 dark:border-warning-500/20 dark:bg-warning-500/10 dark:text-warning-300">
                    {t.departure.finance.currencyWarning}
                  </div>
                )}
                <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  <FinanceCard label={t.departure.finance.revenue} value={formatCurrency(profitability.revenue, profitability.currency, locale)} />
                  <FinanceCard label={t.departure.finance.collected} value={formatCurrency(profitability.collected, profitability.currency, locale)} />
                  <FinanceCard label={t.departure.finance.outstanding} value={formatCurrency(profitability.outstanding, profitability.currency, locale)} attention={profitability.outstanding > 0} />
                  <FinanceCard label={t.departure.finance.supplierCosts} value={formatCurrency(profitability.supplierCosts, profitability.currency, locale)} />
                  <FinanceCard label={t.departure.finance.supplierPaid} value={formatCurrency(profitability.supplierPaid ?? 0, profitability.currency, locale)} />
                  <FinanceCard label={t.departure.finance.supplierOutstanding} value={formatCurrency(profitability.supplierOutstanding ?? 0, profitability.currency, locale)} attention={(profitability.supplierOutstanding ?? 0) > 0} />
                  <FinanceCard label={t.departure.finance.grossProfit} value={formatCurrency(profitability.estimatedGrossProfit, profitability.currency, locale)} />
                  <FinanceCard label={t.departure.finance.margin} value={profitability.marginPct === null ? "—" : `${profitability.marginPct.toFixed(2)}%`} />
                  <FinanceCard label={t.departure.finance.realizedCash} value={formatCurrency(profitability.realizedCashProfit ?? 0, profitability.currency, locale)} />
                </section>
                <SupplierPayablesPanel key={id} departureId={id!} costs={profitability.costItems} onChanged={() => { void loadProfitability(); }} />
                <section className="rounded-2xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-white/[0.03]">
                  <div className="flex flex-col gap-3 border-b border-gray-200 px-5 py-4 dark:border-gray-800 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <h2 className="font-semibold text-gray-950 dark:text-white">{t.departure.finance.costItems}</h2>
                      <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{t.departure.finance.costItemsDescription}</p>
                      {totalCostItems > 0 && (
                        <p className="mt-1 text-xs font-medium text-gray-500 dark:text-gray-400">
                          {t.departure.supplierConfirmations.chip
                            .replace("{confirmed}", String(confirmedCostItems))
                            .replace("{total}", String(totalCostItems))}
                        </p>
                      )}
                    </div>
                    <Button size="sm" onClick={() => openCostModal()} className="gap-2">
                      <PlusIcon className="size-4" /> {t.departure.finance.addCost}
                    </Button>
                  </div>
                  {profitability.costItems.length === 0 ? (
                    <div className="p-6">
                      <EmptyState title={t.departure.finance.emptyCostsTitle} description={t.departure.finance.emptyCostsDescription} />
                    </div>
                  ) : (
                    <div className="divide-y divide-gray-100 dark:divide-gray-800">
                      {profitability.costItems.map((item) => (
                        <div key={item.id} data-cost-item-id={item.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge color="light" size="sm">{(t.departure.finance.categories as Record<string, string>)[item.category] || item.category}</Badge>
                              <span className="font-medium text-gray-950 dark:text-white">{item.label}</span>
                              {item.supplierName && (
                                <span className="text-xs text-gray-500 dark:text-gray-400">{item.supplierName}</span>
                              )}
                            </div>
                            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                              {item.quantity} × {formatCurrency(item.unitCost, item.currency, locale)}
                              {item.notes ? ` · ${item.notes}` : ""}
                            </p>
                          </div>
                          <div className="flex items-center justify-between gap-3 sm:justify-end">
                            <span className="font-semibold text-gray-950 dark:text-white">{formatCurrency(item.totalCost, item.currency, locale)}</span>
                            <button
                              type="button"
                              onClick={() => openConfirmationModal(item)}
                              disabled={confirmationSavingId === item.id}
                              className="transition-opacity hover:opacity-75 disabled:opacity-50"
                              aria-label={t.departure.supplierConfirmations.setStatus}
                              title={t.departure.supplierConfirmations.setStatus}
                            >
                              <Badge
                                color={confirmationStatusMeta[item.confirmationStatus || "unconfirmed"].color}
                                size="sm"
                              >
                                {confirmationSavingId === item.id
                                  ? t.departure.supplierConfirmations.saving
                                  : confirmationStatusMeta[item.confirmationStatus || "unconfirmed"].label}
                              </Badge>
                            </button>
                            <Button variant="outline" size="sm" onClick={() => openCostModal(item)}>{t.departure.finance.edit}</Button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteCostItem(item)}
                              className="rounded-lg p-2 text-gray-400 transition-colors hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10 dark:hover:text-red-400"
                              aria-label={t.departure.finance.deleteCost}
                            >
                              <TrashBinIcon className="size-4" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  {profitability.costItems.length > 0 && (
                    <div className="border-t border-gray-200 px-5 py-4 dark:border-gray-800">
                      <h3 className="text-sm font-semibold text-gray-950 dark:text-white">{t.departure.supplierConfirmations.history}</h3>
                      {confirmationHistoryLoading ? (
                        <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">{t.departure.supplierConfirmations.loading}</p>
                      ) : !confirmationHistory || confirmationHistory.length === 0 ? (
                        <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">{t.departure.supplierConfirmations.historyEmpty}</p>
                      ) : (
                        <ul className="mt-2 space-y-1.5">
                          {confirmationHistory.slice(0, 10).map((event) => (
                            <li key={event.id} className="flex flex-wrap items-baseline gap-x-2 text-sm">
                              <Badge color={confirmationStatusMeta[event.status]?.color || "light"} size="sm">
                                {confirmationStatusMeta[event.status]?.label || event.status}
                              </Badge>
                              <span className="font-medium text-gray-950 dark:text-white">{event.costItemLabel}</span>
                              {event.note ? <span className="text-gray-500 dark:text-gray-400">{event.note}</span> : null}
                              <span className="text-xs text-gray-400 dark:text-gray-500">
                                {new Date(event.createdAt).toLocaleString(locale)}
                                {event.actorEmail ? ` · ${t.departure.supplierConfirmations.requestedBy.replace("{email}", event.actorEmail)}` : ""}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </section>
              </>
            )}
          </div>
        )}
        {activeTab === "hotels" && capabilities?.hasAccommodation && (
          <DepartureAccommodationPanel departureId={departure.id} passengers={normPax} />
        )}
        {activeTab === "hotels" && !capabilities?.hasAccommodation && (
          <div className="bg-white dark:bg-white/[0.03] border border-gray-200 dark:border-gray-800 rounded-2xl p-6">
            <EmptyState
              title={t.departure.noAccommodationTitle}
              description={t.departure.noAccommodationDesc}
            />
          </div>
        )}
      </div>

      {/* ADD PASSENGER MODAL */}
      <Modal
        isOpen={showAddModal}
        onClose={() => setShowAddModal(false)}
        className="max-w-md"
      >
        <div className="p-6">
          <h2 className="mb-1 text-xl font-semibold text-gray-800 dark:text-white">{t.departure.addPassenger}</h2>
          <p className="mb-6 text-sm text-gray-500 dark:text-gray-400">{t.departure.addPassengerDesc}</p>

          {paxError && (
            <div className="mb-4 rounded-lg border border-error-200 bg-error-50 p-3 text-sm text-error-700 dark:border-error-800 dark:bg-error-500/10 dark:text-error-400">
              {paxError}
            </div>
          )}

          <div className="space-y-4">
            <div>
              <Label htmlFor="add-fullname">{t.departure.fullName} *</Label>
              <Input
                type="text"
                id="add-fullname"
                value={paxForm.full_name || ""}
                onChange={(e) => setPaxForm((prev) => ({ ...prev, full_name: e.target.value }))}
                placeholder={t.departure.fullNamePlaceholder}
              />
            </div>
            <div>
              <Label htmlFor="add-phone">{t.departure.phone}</Label>
              <Input
                type="text"
                id="add-phone"
                value={paxForm.phone || ""}
                onChange={(e) => setPaxForm((prev) => ({ ...prev, phone: e.target.value }))}
              />
            </div>
            <div>
              <Label htmlFor="add-email">{t.departure.email}</Label>
              <Input
                type="email"
                id="add-email"
                value={paxForm.email || ""}
                onChange={(e) => setPaxForm((prev) => ({ ...prev, email: e.target.value }))}
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label htmlFor="add-nationality">{t.departure.nationality}</Label>
                <Input
                  type="text"
                  id="add-nationality"
                  value={paxForm.nationality || ""}
                  onChange={(e) => setPaxForm((prev) => ({ ...prev, nationality: e.target.value }))}
                />
              </div>
              <div>
                <Label htmlFor="add-dob">{t.departure.dateOfBirth}</Label>
                <Input
                  type="date"
                  id="add-dob"
                  value={paxForm.date_of_birth || ""}
                  onChange={(e) => setPaxForm((prev) => ({ ...prev, date_of_birth: e.target.value }))}
                />
              </div>
            </div>
            <div>
              <Label htmlFor="add-reservation">{t.departure.reservation} *</Label>
              {resLoading ? (
                <div className="h-10 animate-pulse rounded-lg bg-gray-100 dark:bg-white/[0.06]" />
              ) : (
                <Select
                  options={[
                    { value: "", label: t.departure.selectReservation },
                    ...reservations.map((r) => ({ value: r.id, label: r.customer_name || r.id.slice(0, 8) })),
                  ]}
                  defaultValue={paxForm.reservation_id || ""}
                  onChange={(value: string) => setPaxForm((prev) => ({ ...prev, reservation_id: value }))}
                />
              )}
            </div>
          </div>

          <div className="mt-6 flex justify-end gap-3">
            <Button variant="outline" onClick={() => setShowAddModal(false)} disabled={paxSaving}>
              {t.common.cancel}
            </Button>
            <Button onClick={handleAddPassenger} disabled={paxSaving}>
              {paxSaving ? t.common.saving : t.common.add}
            </Button>
          </div>
        </div>
      </Modal>

      {/* EDIT PASSENGER MODAL */}
      <Modal
        isOpen={showEditModal}
        onClose={() => setShowEditModal(false)}
        className="max-w-md"
        title={t.departure.editPassenger}
        description={targetPassenger?.fullName}
      >
        <div className="p-6">

          {paxError && (
            <div className="mb-4 rounded-lg border border-error-200 bg-error-50 p-3 text-sm text-error-700 dark:border-error-800 dark:bg-error-500/10 dark:text-error-400">
              {paxError}
            </div>
          )}

          <div className="space-y-4">
            <div>
              <Label htmlFor="edit-fullname">{t.departure.fullName} *</Label>
              <Input
                type="text"
                id="edit-fullname"
                value={paxForm.full_name || ""}
                onChange={(e) => setPaxForm((prev) => ({ ...prev, full_name: e.target.value }))}
                placeholder={t.departure.fullNamePlaceholder}
              />
            </div>
            <div>
              <Label htmlFor="edit-phone">{t.departure.phone}</Label>
              <Input
                type="text"
                id="edit-phone"
                value={paxForm.phone || ""}
                onChange={(e) => setPaxForm((prev) => ({ ...prev, phone: e.target.value }))}
              />
            </div>
            <div>
              <Label htmlFor="edit-email">{t.departure.email}</Label>
              <Input
                type="email"
                id="edit-email"
                value={paxForm.email || ""}
                onChange={(e) => setPaxForm((prev) => ({ ...prev, email: e.target.value }))}
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label htmlFor="edit-nationality">{t.departure.nationality}</Label>
                <Input
                  type="text"
                  id="edit-nationality"
                  value={paxForm.nationality || ""}
                  onChange={(e) => setPaxForm((prev) => ({ ...prev, nationality: e.target.value }))}
                />
              </div>
              <div>
                <Label htmlFor="edit-dob">{t.departure.dateOfBirth}</Label>
                <Input
                  type="date"
                  id="edit-dob"
                  value={paxForm.date_of_birth || ""}
                  onChange={(e) => setPaxForm((prev) => ({ ...prev, date_of_birth: e.target.value }))}
                />
              </div>
            </div>
          </div>

          <div className="mt-6 flex justify-end gap-3">
            <Button variant="outline" onClick={() => setShowEditModal(false)} disabled={paxSaving}>
              {t.common.cancel}
            </Button>
            <Button onClick={handleEditPassenger} disabled={paxSaving}>
              {paxSaving ? t.common.saving : t.common.save}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={showCostModal}
        onClose={() => { if (!costSaveLock.current) setShowCostModal(false); }}
        className="max-w-md"
        title={editingCostItem ? t.departure.finance.editCost : t.departure.finance.addCost}
        description={t.departure.finance.costModalDescription}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSaveCostItem();
          }}
        >
          <div className="p-6">
            {profitError && <p role="alert" className="mb-4 rounded-lg bg-error-50 p-3 text-sm text-error-700 dark:bg-error-500/10 dark:text-error-400">{profitError}</p>}

            <fieldset disabled={costSaving} className="min-w-0 space-y-4">
              <div>
                <Label htmlFor="cost-category">{t.departure.finance.category}</Label>
                <Select
                  id="cost-category"
                  value={costForm.category}
                  onChange={(value) => setCostForm((prev) => ({ ...prev, category: value as DepartureCostCategory }))}
                  options={costCategories.map((category) => ({
                    value: category,
                    label: (t.departure.finance.categories as Record<string, string>)[category] || category,
                  }))}
                />
              </div>
              <div>
                <Label htmlFor="cost-label">{t.departure.finance.label}</Label>
                <Input id="cost-label" value={costForm.label} onChange={(e) => setCostForm((prev) => ({ ...prev, label: e.target.value }))} />
              </div>
              <div>
                <Label htmlFor="cost-supplier">{t.supplierPayables.supplier}</Label>
                <select
                  id="cost-supplier"
                  value={costForm.supplierId}
                  onChange={e => setCostForm(prev => ({ ...prev, supplierId: e.target.value }))}
                  className="h-11 w-full min-w-0 rounded-lg border border-gray-300 bg-transparent px-4 py-2.5 text-sm text-gray-800 shadow-theme-xs focus:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-500/15 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90"
                >
                  <option value="">{t.supplierPayables.noSupplier}</option>
                  {costForm.supplierId && !costSuppliers.some(s => s.id === costForm.supplierId) && <option value={costForm.supplierId}>{editingCostItem?.supplierName || costForm.supplierId}</option>}
                  {costSuppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
                {costSupplierError && <p role="alert" className="mt-1.5 text-xs text-error-500">{t.supplierPayables.supplierLoadError}</p>}
              </div>
              <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="cost-quantity">{t.departure.finance.quantity}</Label>
                  <Input id="cost-quantity" type="number" min="0.01" step={0.01} value={costForm.quantity} onChange={(e) => setCostForm((prev) => ({ ...prev, quantity: e.target.value }))} />
                </div>
                <div>
                  <Label htmlFor="cost-unit-cost">{t.departure.finance.unitCost}</Label>
                  <Input id="cost-unit-cost" type="number" min="0" step={0.01} value={costForm.unitCost} onChange={(e) => setCostForm((prev) => ({ ...prev, unitCost: e.target.value }))} />
                </div>
              </div>
              <div>
                <Label htmlFor="cost-notes">{t.departure.finance.notes}</Label>
                <Input id="cost-notes" value={costForm.notes} onChange={(e) => setCostForm((prev) => ({ ...prev, notes: e.target.value }))} />
              </div>
            </fieldset>
          </div>

          <div className="flex justify-end gap-3 border-t border-gray-100 px-6 py-4 dark:border-gray-800">
            <Button type="button" variant="outline" onClick={() => setShowCostModal(false)} disabled={costSaving}>{t.common.cancel}</Button>
            <Button type="submit" disabled={costSaving}>
              {costSaving ? t.common.saving : t.common.save}
            </Button>
          </div>
        </form>
      </Modal>
      {/* SUPPLIER CONFIRMATION MODAL */}
      <Modal
        isOpen={!!confirmationModalItem}
        onClose={() => setConfirmationModalItem(null)}
        className="max-w-md"
        title={t.departure.supplierConfirmations.setStatus}
        description={
          confirmationModalItem
            ? `${confirmationModalItem.label}${confirmationModalItem.supplierName ? ` · ${confirmationModalItem.supplierName}` : ""}`
            : undefined
        }
      >
        <div className="p-6">
          <div className="space-y-4">
            <div>
              <Label>{t.departure.supplierConfirmations.statusLabel}</Label>
              <Select
                value={confirmationForm.status}
                onChange={(value) => setConfirmationForm((prev) => ({ ...prev, status: value as SupplierConfirmationStatus }))}
                options={(["unconfirmed", "requested", "confirmed", "cancelled"] as SupplierConfirmationStatus[]).map((status) => ({
                  value: status,
                  label: confirmationStatusMeta[status].label,
                }))}
              />
            </div>
            <div>
              <Label>{t.departure.supplierConfirmations.noteLabel}</Label>
              <Input
                value={confirmationForm.note}
                onChange={(e) => setConfirmationForm((prev) => ({ ...prev, note: e.target.value }))}
                placeholder={t.departure.supplierConfirmations.notePlaceholder}
              />
            </div>
          </div>
          <div className="mt-6 flex justify-end gap-3 border-t border-gray-100 pt-4 dark:border-gray-800">
            <Button variant="outline" onClick={() => setConfirmationModalItem(null)} disabled={confirmationSavingId !== null}>
              {t.departure.supplierConfirmations.cancel}
            </Button>
            <Button onClick={() => void handleSaveConfirmation()} disabled={confirmationSavingId !== null}>
              {confirmationSavingId !== null ? t.departure.supplierConfirmations.saving : t.departure.supplierConfirmations.save}
            </Button>
          </div>
        </div>
      </Modal>

      {/* DELETE PASSENGER MODAL */}
      <Modal
        isOpen={showDeleteModal}
        onClose={() => setShowDeleteModal(false)}
        className="max-w-md"
        title={t.departure.deletePassenger}
        description={targetPassenger ? t.departure.deletePassengerConfirm.replace("{name}", targetPassenger.fullName) : undefined}
      >
        <div className="p-6">
          <p className="mb-4 text-sm text-warning-600 dark:text-warning-400">
            {t.departure.deletePassengerWarning}
          </p>

          {paxError && (
            <div className="mb-4 rounded-lg border border-error-200 bg-error-50 p-3 text-sm text-error-700 dark:border-error-800 dark:bg-error-500/10 dark:text-error-400">
              {paxError}
            </div>
          )}

          <div className="mt-6 flex justify-end gap-3 border-t border-gray-100 pt-4 dark:border-gray-800">
            <Button variant="outline" onClick={() => setShowDeleteModal(false)} disabled={paxSaving}>
              {t.common.cancel}
            </Button>
            <Button onClick={handleDeletePassenger} disabled={paxSaving} className="bg-red-600 hover:bg-red-700 text-white">
              {paxSaving ? t.common.deleting : t.departure.deletePassenger}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={!!editingPassenger}
        onClose={() => setEditingPassenger(null)}
        className="max-w-lg"
        title={t.departure.editDocuments}
        description={
          editingPassenger
            ? `${editingPassenger.fullName}${editingPassenger.passport_number ? ` · ${editingPassenger.passport_number}` : ""}`
            : undefined
        }
      >
        <div className="p-6">

          {docError && (
            <div className="mb-4 rounded-lg border border-error-200 bg-error-50 p-3 text-sm text-error-700 dark:border-error-800 dark:bg-error-500/10 dark:text-error-400">
              {docError}
            </div>
          )}

          <div className="space-y-4">
            <div>
              <Label htmlFor="doc-type">{t.departure.documentType}</Label>
              <Select
                options={[
                  { value: "", label: t.departure.noDocument },
                  { value: "passport", label: t.departure.passport },
                  { value: "id_card", label: t.departure.idCard },
                  { value: "none", label: t.departure.none },
                ]}
                defaultValue={docForm.id_document_type || ""}
                onChange={(value: string) => setDocForm((prev) => ({ ...prev, id_document_type: value }))}
              />
            </div>

            <div>
              <Label htmlFor="doc-number">{t.departure.documentNumber}</Label>
              <Input
                type="text"
                id="doc-number"
                value={docForm.id_document_number || ""}
                onChange={(e) => setDocForm((prev) => ({ ...prev, id_document_number: e.target.value }))}
                placeholder={t.departure.documentNumberPlaceholder}
              />
            </div>

            <div>
              <Label htmlFor="doc-expiry">{t.departure.documentExpiry}</Label>
              <Input
                type="date"
                id="doc-expiry"
                value={docForm.id_document_expiry || ""}
                onChange={(e) => setDocForm((prev) => ({ ...prev, id_document_expiry: e.target.value }))}
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label htmlFor="doc-nationality">{t.departure.nationality}</Label>
                <Input
                  type="text"
                  id="doc-nationality"
                  value={docForm.nationality || ""}
                  onChange={(e) => setDocForm((prev) => ({ ...prev, nationality: e.target.value }))}
                />
              </div>
              <div>
                <Label htmlFor="doc-dob">{t.departure.dateOfBirth}</Label>
                <Input
                  type="date"
                  id="doc-dob"
                  value={docForm.date_of_birth || ""}
                  onChange={(e) => setDocForm((prev) => ({ ...prev, date_of_birth: e.target.value }))}
                />
              </div>
            </div>
          </div>

          <div className="mt-6 flex justify-end gap-3">
            <Button variant="outline" onClick={() => setEditingPassenger(null)} disabled={docSaving}>
              {t.common.cancel}
            </Button>
            <Button onClick={handleDocSave} disabled={docSaving}>
              {docSaving ? t.common.saving : t.common.save}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={flightModalOpen}
        onClose={() => setFlightModalOpen(false)}
        className="max-w-2xl"
      >
        <div className="p-5 sm:p-6">
          <div className="mb-5 flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h2 className="text-xl font-semibold text-gray-800 dark:text-white">{segmentMode ? t.operations.flights.attachTitle : t.departure.selectFlight}</h2>
              <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{t.departure.flightNotConfiguredDetail}</p>
            </div>
            {departure?.linkedFlight && (
              <Button variant="outline" size="sm" onClick={handleUnlinkFlight} disabled={flightSaving} className="justify-center">
                {t.departure.unlinkFlight}
              </Button>
            )}
          </div>

          {flightError && (
            <div className="mb-4 rounded-lg border border-error-200 bg-error-50 p-3 text-sm text-error-700 dark:border-error-800 dark:bg-error-500/10 dark:text-error-400">
              {flightError}
            </div>
          )}

          {segmentMode && (
            <div className="mb-4">
              <Label>{t.operations.flights.direction}</Label>
              <Select
                value={attachDirection}
                onChange={(value) => setAttachDirection(value as "outbound" | "return" | "other")}
                options={[
                  { value: "outbound", label: t.operations.flights.directionOutbound },
                  { value: "return", label: t.operations.flights.directionReturn },
                  { value: "other", label: t.operations.flights.directionOther },
                ]}
                className="dark:bg-dark-900"
              />
            </div>
          )}

          {flightsLoading ? (
            <div className="space-y-3">
              {[0, 1, 2].map((item) => (
                <div key={item} className="h-20 animate-pulse rounded-xl bg-gray-100 dark:bg-white/[0.04]" />
              ))}
            </div>
          ) : flights.length > 0 ? (
            <div className="max-h-[60vh] space-y-3 overflow-y-auto pr-1">
              {flights.map((flight) => {
                const selected = departure?.linkedFlight?.id === flight.id;
                return (
                  <div
                    key={flight.id}
                    className={`rounded-xl border p-4 ${
                      selected
                        ? "border-brand-300 bg-brand-50 dark:border-brand-500/40 dark:bg-brand-500/10"
                        : "border-gray-200 bg-white dark:border-gray-800 dark:bg-white/[0.02]"
                    }`}
                  >
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-gray-950 dark:text-white">
                          {flight.airline} {flight.flightNumber}
                        </h3>
                        <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
                          {flight.departureAirport} → {flight.arrivalAirport}
                        </p>
                        <div className="mt-3 grid gap-2 text-xs text-gray-500 dark:text-gray-400 sm:grid-cols-2">
                          <span>{t.departure.departureTime}: {formatDateTime(flight.departureTime, locale)}</span>
                          <span>{t.departure.arrivalTime}: {formatDateTime(flight.arrivalTime, locale)}</span>
                        </div>
                      </div>
                      {segmentMode ? (
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={() => handleAttachSegment(flight.id)}
                          disabled={flightSaving}
                          className="justify-center"
                        >
                          {flightSaving ? t.common.saving : t.operations.flights.attachFlight}
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant={selected ? "outline" : "primary"}
                          onClick={() => handleLinkFlight(flight.id)}
                          disabled={flightSaving || selected}
                          className="justify-center"
                        >
                          {selected ? t.departure.flightReady : t.departure.linkFlight}
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <EmptyState title={t.departure.noFlights} description={t.departure.flightNotConfiguredDetail} />
          )}

          <div className="mt-6 flex justify-end">
            <Button variant="outline" onClick={() => setFlightModalOpen(false)} disabled={flightSaving}>
              {t.common.cancel}
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}

function WorkspaceMetric({ icon: Icon, label, value, detail, attention = false }: { icon: ComponentType<SVGProps<SVGSVGElement>>; label: string; value: string; detail: string; attention?: boolean }) {
  return (
    <div className="flex min-w-0 items-start gap-3 border-gray-200 p-4 dark:border-gray-800 sm:[&:nth-child(even)]:border-l xl:border-l xl:first:border-l-0">
      <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-gray-100 text-gray-500 dark:bg-white/[0.05] dark:text-gray-400">
        <Icon className="size-4" aria-hidden="true" />
      </span>
      <div className="min-w-0">
        <div className="text-xs font-medium text-gray-500 dark:text-gray-400">{label}</div>
        <div className="mt-1 truncate text-lg font-semibold text-gray-950 dark:text-white">{value}</div>
        <div className={`mt-0.5 truncate text-xs ${attention ? "text-warning-600 dark:text-warning-400" : "text-gray-500 dark:text-gray-400"}`}>{detail}</div>
      </div>
    </div>
  );
}

function FinanceCard({ label, value, attention = false }: { label: string; value: string; attention?: boolean }) {
  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-white/[0.03]">
      <p className="text-xs font-semibold uppercase tracking-[0.14em] text-gray-500 dark:text-gray-400">{label}</p>
      <p className={`mt-3 text-2xl font-semibold ${attention ? "text-warning-600 dark:text-warning-400" : "text-gray-950 dark:text-white"}`}>{value}</p>
    </div>
  );
}

function TripFact({ label, value, attention = false }: { label: string; value: string; attention?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-gray-100 pb-4 last:border-0 last:pb-0 dark:border-gray-800">
      <dt className="text-sm text-gray-500 dark:text-gray-400">{label}</dt>
      <dd className={`text-right text-sm font-medium ${attention ? "text-warning-600 dark:text-warning-400" : "text-gray-900 dark:text-white"}`}>{value}</dd>
    </div>
  );
}
