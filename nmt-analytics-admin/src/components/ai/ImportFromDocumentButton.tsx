import { useRef, type ChangeEvent } from 'react';
import Button from '../ui/button/Button';
import { useOptionalGlobalAi } from '../../context/GlobalAiBridge';
import { useTranslation } from '../../lib/i18n/context';
import type { AiDocumentType } from '../../api/aiDocuments';

interface ImportFromDocumentButtonProps {
  documentTypeHint: AiDocumentType;
  targetEntityType?: string | null;
  targetEntityId?: string | null;
  size?: 'sm' | 'md';
}

export default function ImportFromDocumentButton({
  documentTypeHint,
  targetEntityType,
  targetEntityId,
  size = 'sm',
}: ImportFromDocumentButtonProps) {
  const t = useTranslation();
  const ai = useOptionalGlobalAi();
  const inputRef = useRef<HTMLInputElement | null>(null);

  if (!ai?.canUseAi) return null;

  const label = (t.documentIntelligence as Record<string, any> | undefined)?.importFromDocumentBtn || 'Import from Document';

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (e.target) e.target.value = '';
    if (!file) return;
    const job = await ai.uploadDocumentInChat(file, {
      documentTypeHint,
      targetEntityType: targetEntityType ?? null,
      targetEntityId: targetEntityId ?? null,
      openPanel: true,
    });
    if (job) {
      ai.openDocumentReview(job.id, job);
    }
  };

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept=".pdf,.jpg,.jpeg,.png,.webp,.xlsx,.csv,.docx"
        onChange={(e) => void handleFileChange(e)}
        className="hidden"
      />
      <Button
        type="button"
        variant="outline"
        size={size}
        onClick={() => inputRef.current?.click()}
        data-testid="import-from-document-btn"
      >
        {label}
      </Button>
    </>
  );
}
