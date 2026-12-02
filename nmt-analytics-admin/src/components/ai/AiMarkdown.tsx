import React from 'react';
import { Link } from 'react-router';
import { useT } from '../../lib/i18n/context';

export interface VerifiedEntityRef {
  type: 'reservation' | 'departure' | 'package' | 'customer' | 'quotation' | 'inquiry' | 'hotel' | 'itinerary';
  label: string;
  route: string;
}

const SAFE_ROUTE_REGEX = /^\/(reservations|departures|packages|customers|quotations|itineraries|inquiries|payments|reports|suppliers|operations|settings|academy|home|dashboard|ai-assistant|communication)(\/[A-Za-z0-9_-]+)*$/;
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

export function isSafeInternalRoute(route: string): boolean {
  const trimmed = route.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return false;
  return SAFE_ROUTE_REGEX.test(trimmed);
}

function getFriendlyEntityLabel(
  route: string,
  explicitLabel: string | undefined,
  entityRefs: Record<string, VerifiedEntityRef> | undefined,
  labels: Record<string, string>,
): string {
  const ref = entityRefs?.[route];
  if (explicitLabel && explicitLabel.trim() && !UUID_RE.test(explicitLabel) && !explicitLabel.trim().startsWith('/')) {
    return explicitLabel.trim();
  }
  if (ref?.label && ref.label.trim() && !UUID_RE.test(ref.label)) {
    return ref.label.trim();
  }
  if (route.startsWith('/reservations/')) return labels.openReservation || 'Open reservation';
  if (route.startsWith('/departures/')) return labels.openDeparture || 'Open departure';
  if (route.startsWith('/packages/')) return labels.openPackage || 'Open package';
  if (route.startsWith('/customers/')) return labels.openCustomer || 'Open client';
  if (route.startsWith('/quotations/')) return labels.openQuotation || 'Open quotation';
  if (route.startsWith('/itineraries/')) return labels.openItinerary || 'Open itinerary';
  if (route === '/inquiries') return labels.openInquiries || 'Inquiries';
  if (route === '/payments') return labels.openPayments || 'Payments';
  if (route === '/reservations') return labels.openReservations || 'Reservations';
  if (route === '/communication') return labels.openCommunication || 'Communication Center';
  return labels.openRecord || 'Open record';
}

function renderInline(
  text: string,
  entityRefs: Record<string, VerifiedEntityRef> | undefined,
  labels: Record<string, string>,
  keyPrefix: string,
): React.ReactNode[] {
  const tokens: React.ReactNode[] = [];
  // Matches: [label](url) | **bold** | *italic* | `code` | bare /entity(/uuid)
  const pattern = /(\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|\*([^*]+)\*|`([^`]+)`|(\/(?:reservations|departures|packages|customers|quotations|itineraries|inquiries|payments|communication)(?:\/[A-Za-z0-9_-]+)?))/g;

  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let partIdx = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIdx) {
      tokens.push(text.slice(lastIdx, match.index));
    }

    if (match[2] !== undefined && match[3] !== undefined) {
      // Markdown link [label](url)
      const label = match[2];
      const href = match[3].trim();
      if (isSafeInternalRoute(href)) {
        const display = getFriendlyEntityLabel(href, label, entityRefs, labels);
        tokens.push(
          <Link
            key={`${keyPrefix}-lnk-${partIdx++}`}
            to={href}
            className="inline-flex items-center gap-1 rounded-md bg-brand-50 px-1.5 py-0.5 text-xs font-semibold text-brand-700 hover:bg-brand-100 hover:underline dark:bg-brand-500/15 dark:text-brand-300 dark:hover:bg-brand-500/25"
          >
            {display} →
          </Link>,
        );
      } else {
        tokens.push(label);
      }
    } else if (match[4] !== undefined) {
      tokens.push(
        <strong key={`${keyPrefix}-b-${partIdx++}`} className="font-semibold text-gray-900 dark:text-white">
          {renderInline(match[4], entityRefs, labels, `${keyPrefix}-b${partIdx}`)}
        </strong>,
      );
    } else if (match[5] !== undefined) {
      tokens.push(
        <em key={`${keyPrefix}-i-${partIdx++}`} className="italic">
          {match[5]}
        </em>,
      );
    } else if (match[6] !== undefined) {
      const codeText = match[6].trim();
      if (isSafeInternalRoute(codeText)) {
        const display = getFriendlyEntityLabel(codeText, undefined, entityRefs, labels);
        tokens.push(
          <Link
            key={`${keyPrefix}-clnk-${partIdx++}`}
            to={codeText}
            className="inline-flex items-center gap-1 rounded-md bg-brand-50 px-1.5 py-0.5 text-xs font-semibold text-brand-700 hover:bg-brand-100 hover:underline dark:bg-brand-500/15 dark:text-brand-300"
          >
            {display} →
          </Link>,
        );
      } else {
        tokens.push(
          <code key={`${keyPrefix}-c-${partIdx++}`} className="rounded bg-gray-100 px-1 py-0.5 font-mono text-xs dark:bg-gray-800">
            {match[6]}
          </code>,
        );
      }
    } else if (match[7] !== undefined) {
      const bareRoute = match[7].trim();
      if (isSafeInternalRoute(bareRoute)) {
        const display = getFriendlyEntityLabel(bareRoute, undefined, entityRefs, labels);
        tokens.push(
          <Link
            key={`${keyPrefix}-blnk-${partIdx++}`}
            to={bareRoute}
            className="inline-flex items-center gap-1 rounded-md bg-brand-50 px-1.5 py-0.5 text-xs font-semibold text-brand-700 hover:bg-brand-100 hover:underline dark:bg-brand-500/15 dark:text-brand-300 dark:hover:bg-brand-500/25"
          >
            {display} →
          </Link>,
        );
      } else {
        tokens.push(bareRoute);
      }
    }

    lastIdx = match.index + match[0].length;
  }

  if (lastIdx < text.length) {
    tokens.push(text.slice(lastIdx));
  }
  return tokens;
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((c) => c.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return false;
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

export default function AiMarkdown({
  content,
  entityRefs,
}: {
  content: string;
  entityRefs?: Record<string, VerifiedEntityRef>;
}) {
  const { t } = useT();
  const labels = (t.aiAssistant as any)?.entityLinkLabels || {};

  const cleaned = String(content || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/i, '')
    .trim();

  if (!cleaned) return null;

  const lines = cleaned.split(/\r?\n/);
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Markdown table
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      blocks.push(
        <div key={`tbl-${i}`} className="my-2 overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-700">
          <table className="w-full text-left text-xs">
            <thead className="bg-gray-50 text-gray-600 dark:bg-gray-800 dark:text-gray-300">
              <tr>
                {headers.map((h, idx) => (
                  <th key={idx} className="px-3 py-2 font-semibold">
                    {renderInline(h, entityRefs, labels, `th-${i}-${idx}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
              {rows.map((r, rIdx) => (
                <tr key={rIdx}>
                  {headers.map((_h, cIdx) => (
                    <td key={cIdx} className="px-3 py-2 align-top text-gray-800 dark:text-gray-200">
                      {renderInline(r[cIdx] || '', entityRefs, labels, `td-${i}-${rIdx}-${cIdx}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Headings
    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const cls = level === 1 ? 'text-base font-bold mt-2 mb-1' : 'text-sm font-semibold mt-2 mb-1';
      blocks.push(
        <div key={`h-${i}`} className={`${cls} text-gray-900 dark:text-white`}>
          {renderInline(headingMatch[2], entityRefs, labels, `h-${i}`)}
        </div>,
      );
      i++;
      continue;
    }

    // Unordered list
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i++;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="list-disc pl-5 space-y-1 text-sm">
          {items.map((it, idx) => (
            <li key={idx}>{renderInline(it, entityRefs, labels, `ul-${i}-${idx}`)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ''));
        i++;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="list-decimal pl-5 space-y-1 text-sm">
          {items.map((it, idx) => (
            <li key={idx}>{renderInline(it, entityRefs, labels, `ol-${i}-${idx}`)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    // Paragraph (collect contiguous non-empty lines that aren't block starters)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(#{1,3})\s+/.test(lines[i].trim()) &&
      !/^[-*•]\s+/.test(lines[i].trim()) &&
      !/^\d+[.)]\s+/.test(lines[i].trim()) &&
      !(lines[i].trim().includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    blocks.push(
      <p key={`p-${i}`} className="text-sm leading-relaxed">
        {renderInline(paraLines.join(' '), entityRefs, labels, `p-${i}`)}
      </p>,
    );
  }

  return <div className="space-y-2">{blocks}</div>;
}
