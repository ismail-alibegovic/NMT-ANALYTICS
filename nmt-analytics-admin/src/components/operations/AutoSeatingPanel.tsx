import { useState, useCallback, useMemo } from "react";
import { useTranslation } from "../../lib/i18n/context";
import { useToast } from "../../context/ToastContext";
import {
  generateSeatingProposal,
  applySeatingProposal,
  type SeatingProposalOutput,
  type SeatingProposalProposed,
  type SeatingProposalSplitGroupWarning,
  type SeatingProposalUnresolved,
} from "../../api/departures";

interface AutoSeatingPanelProps {
  departureId: string;
  transportType: "bus" | "flight" | "none";
  hasVehicle: boolean;
  onApplySuccess: () => void;
  onProposalChange?: (assignments: SeatingProposalProposed[] | null) => void;
}

export default function AutoSeatingPanel({
  departureId,
  transportType,
  hasVehicle,
  onApplySuccess,
  onProposalChange,
}: AutoSeatingPanelProps) {
  const t = useTranslation();
  const toast = useToast();
  const bs = useMemo(
    () => (t.departure?.autoSeating ?? {}) as Record<string, string>,
    [t.departure?.autoSeating],
  );

  const [proposal, setProposal] = useState<SeatingProposalOutput | null>(null);
  const [generating, setGenerating] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canGenerate = transportType === "bus" && hasVehicle && !generating;
  const canApply = Boolean(proposal) && !applying;

  const handleGenerate = useCallback(async () => {
    if (!canGenerate) return;
    setGenerating(true);
    setError(null);
    try {
      const result = await generateSeatingProposal(departureId);
      setProposal(result);
      onProposalChange?.(result.proposedAssignments);
    } catch (e: any) {
      const msg = e?.message || bs.applyFailed || "Failed to generate proposal";
      setError(msg);
      toast.error(msg);
    } finally {
      setGenerating(false);
    }
  }, [departureId, canGenerate, bs, toast, onProposalChange]);

  const handleApply = useCallback(async () => {
    if (!proposal || !canApply) return;
    setApplying(true);
    setError(null);
    try {
      await applySeatingProposal(departureId, {
        stateFingerprint: proposal.stateFingerprint,
        proposedAssignments: proposal.proposedAssignments.map((p: SeatingProposalProposed) => ({
          passengerId: p.passengerId,
          seatId: p.seatId,
        })),
      });
      setProposal(null);
      onProposalChange?.(null);
      toast.success(bs.applySuccess || "Seating proposal applied");
      onApplySuccess();
    } catch (e: any) {
      const code = e?.code;
      const msg =
        code === "STALE_PROPOSAL"
          ? bs.staleProposal || "Seating changed. Generate a new proposal."
          : e?.message || bs.applyFailed || "Failed to apply proposal";
      if (code === "STALE_PROPOSAL") {
        setProposal(null);
        onProposalChange?.(null);
      }
      setError(msg);
      toast.error(msg);
    } finally {
      setApplying(false);
    }
  }, [departureId, proposal, canApply, bs, toast, onApplySuccess, onProposalChange]);

  const handleDiscard = useCallback(() => {
    setProposal(null);
    onProposalChange?.(null);
    setError(null);
  }, [onProposalChange]);

  const summary = useMemo(() => {
    if (!proposal) return null;
    return {
      preserved: proposal.preservedAssignments.length,
      proposed: proposal.proposedAssignments.length,
      unresolved: proposal.unresolved.length,
      splitCount: proposal.splitGroupWarnings.length,
    };
  }, [proposal]);

  if (transportType !== "bus") {
    return (
      <div className="rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 p-4">
        <p className="text-xs text-gray-500 dark:text-gray-400">
          {bs.busOnlyNotice || "Automatic seating is only available for BUS departures."}
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-white/[0.03] p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-300">
            <svg className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 3l1.8 4.2L18 9l-4.2 1.8L12 15l-1.8-4.2L6 9l4.2-1.8L12 3zM18 15l.9 2.1L21 18l-2.1.9L18 21l-.9-2.1L15 18l2.1-.9L18 15z" />
            </svg>
          </div>
          <div>
            <h3 className="text-sm font-semibold text-gray-900 dark:text-white">
              {bs.title || "Automatic Seating"}
            </h3>
            {!proposal && (
              <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                {bs.noProposal || "No proposal generated yet"}
              </p>
            )}
          </div>
        </div>
        {proposal ? (
          <button
            onClick={handleDiscard}
            className="flex size-8 items-center justify-center rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-800 dark:hover:text-gray-200"
          >
            ✕
          </button>
        ) : (
          <button
            onClick={handleGenerate}
            disabled={!canGenerate}
            className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-brand-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {generating
              ? bs.generating || "Generating..."
              : bs.generate || "Generate Proposal"}
          </button>
        )}
      </div>

      {!proposal ? null : (
        <div className="space-y-4">
          {/* Summary */}
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-lg bg-gray-50 dark:bg-gray-800 p-2">
              <div className="text-lg font-semibold text-gray-900 dark:text-white">
                {summary?.preserved}
              </div>
              <div className="text-[10px] text-gray-500 dark:text-gray-400 uppercase tracking-wide">
                {bs.preservedCount || "Preserved"}
              </div>
            </div>
            <div className="rounded-lg bg-blue-50 dark:bg-blue-900/30 p-2">
              <div className="text-lg font-semibold text-blue-700 dark:text-blue-300">
                {summary?.proposed}
              </div>
              <div className="text-[10px] text-blue-600 dark:text-blue-400 uppercase tracking-wide">
                {bs.proposedCount || "Proposed"}
              </div>
            </div>
            <div className="rounded-lg bg-amber-50 dark:bg-amber-900/30 p-2">
              <div className="text-lg font-semibold text-amber-700 dark:text-amber-300">
                {summary?.unresolved}
              </div>
              <div className="text-[10px] text-amber-600 dark:text-amber-400 uppercase tracking-wide">
                {bs.unresolvedCount || "Unresolved"}
              </div>
            </div>
          </div>

          {/* Split group warnings — prominent */}
          {proposal.splitGroupWarnings.length > 0 && (
            <div className="rounded-lg bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 p-3 space-y-1.5">
              <p className="text-xs font-semibold text-red-700 dark:text-red-300">
                {bs.splitGroupWarning || "Split group"}
              </p>
              {proposal.splitGroupWarnings.map((w: SeatingProposalSplitGroupWarning) => (
                <div key={w.groupId} className="text-xs text-red-600 dark:text-red-400">
                  <span className="font-medium">{w.groupName}</span>
                  <span className="mx-1">·</span>
                  <span>{w.seatingPreference}</span>
                  <span className="mx-1">→</span>
                  <span>{(w.seatNumbers || []).length > 0 ? `#${w.seatNumbers.join(", #")}` : w.message}</span>
                </div>
              ))}
            </div>
          )}

          {/* Normal warnings */}
          {proposal.warnings.length > 0 && (
            <div className="rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 p-3 space-y-1">
              <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                {bs.warnings || "Warnings"}
              </p>
              {proposal.warnings.map((w: string, i: number) => (
                <p key={i} className="text-xs text-amber-600 dark:text-amber-400">
                  {w}
                </p>
              ))}
            </div>
          )}

          {/* Proposed assignments */}
          <div className="space-y-1">
            <p className="text-xs font-medium text-gray-700 dark:text-gray-300">
              {bs.proposed || "Proposed"}
            </p>
            <div className="max-h-32 overflow-y-auto space-y-0.5">
              {proposal.proposedAssignments.map((p) => (
                <div
                  key={p.passengerId}
                  className="flex items-center justify-between text-xs py-1 px-2 rounded bg-blue-50/50 dark:bg-blue-900/20"
                >
                  <span className="text-gray-700 dark:text-gray-300 truncate">
                    {p.passengerName}
                  </span>
                  <span className="text-[10px] text-blue-600 dark:text-blue-400 ml-2 text-right">
                    {p.seatLabel || `#${p.seatNumber}`}
                    {p.groupId ? ` · ${bs.groupTag || "Group"}` : ""}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Unresolved */}
          {proposal.unresolved.length > 0 && (
            <div className="space-y-1">
              <p className="text-xs font-medium text-amber-700 dark:text-amber-300">
                {bs.unresolved || "Unresolved"}
              </p>
              <div className="max-h-24 overflow-y-auto space-y-0.5">
                {proposal.unresolved.map((u: SeatingProposalUnresolved) => (
                  <div
                    key={u.passengerId}
                    className="flex items-center justify-between text-xs py-1 px-2 rounded bg-amber-50/50 dark:bg-amber-900/20"
                  >
                    <span className="text-gray-700 dark:text-gray-300 truncate">
                      {u.passengerName}
                    </span>
                    <span className="text-[10px] text-amber-600 dark:text-amber-400 ml-2 text-right">
                      {u.message || u.reason}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Apply */}
          <button
            onClick={handleApply}
            disabled={!canApply}
            className="w-full px-4 py-2 rounded-lg bg-brand-600 text-white text-sm font-medium hover:bg-brand-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {applying
              ? bs.applying || "Applying..."
              : bs.apply || "Apply Proposal"}
          </button>
        </div>
      )}

      {error && !proposal && (
        <p className="text-xs text-red-600 dark:text-red-400">{error}</p>
      )}
    </div>
  );
}
