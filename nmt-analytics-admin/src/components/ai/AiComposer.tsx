import { useEffect, useRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent } from 'react';
import Button from '../ui/button/Button';
import { useT } from '../../lib/i18n/context';
import { PaperclipIcon } from '../../icons';

interface AiComposerProps {
  loading: boolean;
  uploading?: boolean;
  onSend: (text: string) => void | Promise<void>;
  onUploadFile?: (file: File) => void | Promise<unknown>;
  onStop?: () => void;
  placeholder?: string;
}

export default function AiComposer({
  loading,
  uploading = false,
  onSend,
  onUploadFile,
  onStop,
  placeholder,
}: AiComposerProps) {
  const { t } = useT();
  const a = t.aiAssistant as Record<string, any>;
  const d = (t.documentIntelligence || {}) as Record<string, any>;
  const [text, setText] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const effectivePlaceholder = placeholder || a.placeholder;

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(140, Math.max(44, el.scrollHeight))}px`;
  }, [text]);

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
    <div className="space-y-2 pb-[env(safe-area-inset-bottom)]">
      {uploading && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-lg border border-brand-200 bg-brand-50/70 px-3 py-1.5 text-xs font-medium text-brand-700 dark:border-brand-500/30 dark:bg-brand-500/15 dark:text-brand-300"
        >
          <span className="size-2 animate-pulse rounded-full bg-brand-500" />
          <span>{a.uploadingDocument || 'Uploading and extracting document...'}</span>
        </div>
      )}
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
              className="flex h-11 w-10 shrink-0 items-center justify-center rounded-xl border border-gray-300 bg-white text-gray-600 transition-colors hover:bg-gray-50 hover:text-gray-900 disabled:opacity-50 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300 dark:hover:bg-gray-800 dark:hover:text-white"
            >
              <PaperclipIcon className="size-4" />
            </button>
          </>
        )}
        <textarea
          ref={textareaRef}
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={effectivePlaceholder}
          aria-label={effectivePlaceholder}
          className="min-h-[44px] max-h-[140px] flex-1 resize-none overflow-y-auto rounded-xl border border-gray-300 bg-white px-3.5 py-2.5 text-sm leading-5 text-gray-900 placeholder:truncate placeholder:text-gray-400 focus:border-brand-400 focus:outline-hidden focus:ring-2 focus:ring-brand-500/15 dark:border-gray-700 dark:bg-gray-900 dark:text-white dark:placeholder:text-gray-500"
        />
        {loading && onStop ? (
          <Button type="button" variant="outline" size="sm" onClick={onStop} className="h-11 shrink-0 px-3.5">
            {a.stopButton || 'Stop'}
          </Button>
        ) : (
          <Button
            type="submit"
            size="sm"
            disabled={loading || !text.trim()}
            className="h-11 shrink-0 px-4"
          >
            {loading ? a.thinking : a.sendButton}
          </Button>
        )}
      </form>
    </div>
  );
}
