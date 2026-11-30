import { useState, type FormEvent, type KeyboardEvent } from 'react';
import Button from '../ui/button/Button';
import { useT } from '../../lib/i18n/context';

interface AiComposerProps {
  loading: boolean;
  onSend: (text: string) => void | Promise<void>;
  onStop?: () => void;
  placeholder?: string;
}

export default function AiComposer({ loading, onSend, onStop, placeholder }: AiComposerProps) {
  const { t } = useT();
  const a = t.aiAssistant as Record<string, any>;
  const [text, setText] = useState('');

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

  return (
    <form onSubmit={handleSubmit} className="flex items-end gap-2">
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
