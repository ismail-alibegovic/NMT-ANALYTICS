import { useRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent } from 'react';
import Button from '../ui/button/Button';
import { useT } from '../../lib/i18n/context';

interface AiComposerProps {
  loading: boolean;
  onSend: (text: string) => void | Promise<void>;
  onUploadFile?: (file: File) => void | Promise<unknown>;
  onStop?: () => void;
  placeholder?: string;
}

export default function AiComposer({ loading, onSend, onUploadFile, onStop, placeholder }: AiComposerProps) {
  const { t } = useT();
  const a = t.aiAssistant as Record<string, any>;
  const d = (t.documentIntelligence || {}) as Record<string, any>;
  const [text, setText] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const effectivePlaceholder = placeholder || a.placeholder;

  const submit = async () => {
    const trimmed = text.trim();
    if (!trimmed || loading) return;
    setText('');
    await onSend(trimmed);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submit();
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (e.target) e.target.value = '';
    if (file && onUploadFile) {
      void onUploadFile(file);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex items-end gap-2">
      {onUploadFile && (
        <>
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.jpg,.jpeg,.png,.webp,.xlsx,.csv,.docx"
            onChange={handleFileChange}
            data-testid="ai-composer-file-input"
            className="hidden"
          />
          <button
            type="button"
            disabled={loading}
            onClick={() => fileInputRef.current?.click()}
            aria-label={d.attachDocumentAria || 'Attach document'}
            title={d.attachDocumentAria || 'Attach document'}
            data-testid="ai-composer-attach-btn"
            className="flex h-[44px] w-[40px] shrink-0 items-center justify-center rounded-xl border border-gray-300 bg-white text-sm text-gray-600 hover:bg-gray-50 disabled:opacity-50 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300 dark:hover:bg-gray-800"
          >
            📎
          </button>
        </>
      )}
      <textarea
        rows={1}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={effectivePlaceholder}
        aria-label={effectivePlaceholder}
        className="max-h-32 min-h-[44px] flex-1 resize-none rounded-xl border border-gray-300 bg-white px-3.5 py-2.5 text-sm text-gray-900 placeholder:text-gray-400 focus:border-brand-400 focus:outline-hidden focus:ring-2 focus:ring-brand-500/15 dark:border-gray-700 dark:bg-gray-900 dark:text-white dark:placeholder:text-gray-500"
      />
      {loading && onStop ? (
        <Button type="button" variant="outline" size="sm" onClick={onStop}>
          {a.stopButton || 'Stop'}
        </Button>
      ) : (
        <Button type="submit" disabled={loading || !text.trim()}>
          {loading ? a.thinking : a.sendButton}
        </Button>
      )}
    </form>
  );
}
