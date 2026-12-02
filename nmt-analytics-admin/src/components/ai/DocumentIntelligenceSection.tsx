import { useCallback, useEffect, useState } from 'react';
import Button from '../ui/button/Button';
import DocumentUploadZone from './DocumentUploadZone';
import DocumentExtractionCard from './DocumentExtractionCard';
import { useT } from '../../lib/i18n/context';
import { useApp } from '../../context/AppContext';
import { hasAccess } from '../../types/roles';
import { useOptionalGlobalAi } from '../../context/GlobalAiBridge';
import {
  deleteAiDocument,
  getAiDocumentCapabilities,
  getAiDocumentSettings,
  listAiDocuments,
  updateAiDocumentSettings,
  type AiDocumentCapabilitiesDto,
  type AiDocumentJobDto,
  type AiDocumentSettingsDto,
} from '../../api/aiDocuments';

export default function DocumentIntelligenceSection() {
  const { t } = useT();
  const d = (t.documentIntelligence || {}) as Record<string, any>;
  const { userContext } = useApp();
  const isManager = hasAccess('manager', userContext?.role);
  const ai = useOptionalGlobalAi();

  const [capabilities, setCapabilities] = useState<AiDocumentCapabilitiesDto | null>(null);
  const [settings, setSettings] = useState<AiDocumentSettingsDto | null>(null);
  const [jobs, setJobs] = useState<AiDocumentJobDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [settingsMessage, setSettingsMessage] = useState<string | null>(null);
  const [allowVision, setAllowVision] = useState(false);
  const [retentionDays, setRetentionDays] = useState(90);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [caps, docs, cfg] = await Promise.all([
        getAiDocumentCapabilities().catch(() => null),
        listAiDocuments({ limit: 30 }).catch(() => []),
        getAiDocumentSettings().catch(() => null),
      ]);
      setCapabilities(caps);
      setJobs(docs);
      if (cfg) {
        setSettings(cfg);
        setAllowVision(cfg.allowExternalVisionProcessing);
        setRetentionDays(cfg.retentionDays);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Sync changes made inside global DocumentReviewModal back into our local list
  useEffect(() => {
    if (!ai?.documentJobsById || ai.documentJobsById.size === 0) return;
    setJobs((prev) => {
      const next = [...prev];
      for (const updated of ai.documentJobsById.values()) {
        const idx = next.findIndex((j) => j.id === updated.id);
        if (idx >= 0) next[idx] = updated;
        else next.unshift(updated);
      }
      return next;
    });
  }, [ai?.documentJobsById]);

  const handleUploaded = (job: AiDocumentJobDto) => {
    setJobs((prev) => [job, ...prev.filter((j) => j.id !== job.id)]);
    ai?.openDocumentReview(job.id, job);
  };

  const handleDelete = async (jobId: string) => {
    await deleteAiDocument(jobId);
    setJobs((prev) => prev.filter((j) => j.id !== jobId));
    ai?.removeDocumentJobState(jobId);
  };

  const handleSavePrivacy = async () => {
    if (!isManager || settingsBusy) return;
    setSettingsBusy(true);
    setSettingsMessage(null);
    try {
      const saved = await updateAiDocumentSettings({
        allowExternalVisionProcessing: allowVision,
        retentionDays,
      });
      setSettings(saved);
      setCapabilities((prev) => (prev ? { ...prev, allowExternalVisionProcessing: saved.allowExternalVisionProcessing, retentionDays: saved.retentionDays } : prev));
      setSettingsMessage(d.privacySettingsSaved || 'Document privacy settings updated.');
    } finally {
      setSettingsBusy(false);
    }
  };

  return (
    <div className="space-y-6" data-testid="document-intelligence-section">
      <div className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-gray-900 dark:text-white">
            {d.tabTitle || 'Document Intelligence'}
          </h2>
          <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
            {d.tabSubtitle}
          </p>
        </div>

        <DocumentUploadZone capabilities={capabilities} onUploaded={handleUploaded} />
      </div>

      {isManager && settings && (
        <div className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <label className="flex items-center gap-2 text-gray-700 dark:text-gray-300">
              <input
                type="checkbox"
                checked={allowVision}
                onChange={(e) => setAllowVision(e.target.checked)}
                className="rounded border-gray-300"
              />
              <span>{d.externalVisionOptIn || 'Allow external AI vision processing for document images'}</span>
            </label>

            <div className="flex items-center gap-2">
              <label htmlFor="doc-retention-days" className="text-gray-600 dark:text-gray-400">
                {d.retentionDaysLabel || 'Retention (days)'}:
              </label>
              <input
                id="doc-retention-days"
                type="number"
                min={1}
                max={3650}
                value={retentionDays}
                onChange={(e) => setRetentionDays(Math.max(1, Number(e.target.value) || 90))}
                className="w-20 rounded-lg border border-gray-300 bg-white px-2 py-1 text-xs dark:border-gray-700 dark:bg-gray-800 dark:text-white"
              />
              <Button type="button" size="sm" variant="outline" disabled={settingsBusy} onClick={() => void handleSavePrivacy()}>
                {d.savePrivacySettings || 'Save Privacy Settings'}
              </Button>
            </div>
          </div>
          {settingsMessage && <p className="text-emerald-700 dark:text-emerald-300">{settingsMessage}</p>}
        </div>
      )}

      <div className="space-y-3">
        <h3 className="text-sm font-semibold text-gray-900 dark:text-white">
          {d.recentJobsTitle || 'Extracted Documents'} ({jobs.length})
        </h3>
        {loading ? (
          <p className="text-xs text-gray-500">Loading...</p>
        ) : jobs.length === 0 ? (
          <div className="rounded-xl border border-dashed border-gray-200 p-6 text-center text-xs text-gray-500 dark:border-gray-800">
            {d.emptyJobs || 'No document intelligence jobs yet.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3">
            {jobs.map((job) => (
              <div key={job.id} className="space-y-1">
                <DocumentExtractionCard
                  job={job}
                  onReview={(id) => ai?.openDocumentReview(id, job)}
                  onStartPackageWorkflow={
                    ai && job.documentType === 'itinerary'
                      ? (docJob) => {
                          void ai.startWorkflow({
                            templateKey: 'package_builder',
                            inputs: { documentJobId: docJob.id },
                          });
                        }
                      : undefined
                  }
                />
                {job.status !== 'imported' && (
                  <div className="flex justify-end pr-1">
                    <button
                      type="button"
                      onClick={() => void handleDelete(job.id)}
                      className="text-[11px] text-gray-400 hover:text-error-600"
                    >
                      {d.deleteBtn || 'Delete Document'}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
