import { Link } from 'react-router';
import Badge from '../ui/badge/Badge';
import { useT } from '../../lib/i18n/context';
import { isSafeInternalRoute } from './AiMarkdown';
import type { AiRichCard } from '../../api/aiAssistant';

interface AiRichCardsProps {
  cards?: AiRichCard[];
}

export default function AiRichCards({ cards }: AiRichCardsProps) {
  const { t } = useT();
  const a = t.aiAssistant as Record<string, any>;
  const r = (a.richCards || {}) as Record<string, string>;

  if (!cards || cards.length === 0) return null;

  return (
    <div className="space-y-2.5" data-testid="ai-rich-cards">
      {cards.map((card, idx) => {
        if (card.type === 'entity_summary') {
          return (
            <div key={idx} className="rounded-lg border border-gray-200 bg-gray-50/70 p-3 dark:border-gray-700 dark:bg-gray-800/50">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-gray-900 dark:text-white">{card.title}</p>
                  {card.subtitle && <p className="truncate text-[11px] text-gray-500 dark:text-gray-400">{card.subtitle}</p>}
                </div>
                {isSafeInternalRoute(card.route) && (
                  <Link to={card.route} className="shrink-0 text-xs font-semibold text-brand-600 hover:underline dark:text-brand-400">
                    {r.openLink || 'Open'} →
                  </Link>
                )}
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {card.metrics.map((m, mIdx) => (
                  <div key={mIdx} className="rounded bg-white px-2 py-1.5 dark:bg-gray-900/70">
                    <span className="block text-[10px] text-gray-500 dark:text-gray-400">{m.label}</span>
                    <span className="text-xs font-semibold text-gray-900 dark:text-white">{m.value}</span>
                  </div>
                ))}
              </div>
            </div>
          );
        }

        if (card.type === 'departure_capacity') {
          return (
            <div key={idx} className="rounded-lg border border-gray-200 bg-gray-50/70 p-3 dark:border-gray-700 dark:bg-gray-800/50">
              <p className="mb-2 text-xs font-semibold text-gray-900 dark:text-white">{card.title}</p>
              <div className="space-y-1.5">
                {card.items.map((d) => (
                  <div key={d.id} className="flex items-center justify-between gap-2 rounded bg-white px-2.5 py-1.5 text-xs dark:bg-gray-900/70">
                    <div className="min-w-0">
                      {isSafeInternalRoute(d.route) ? (
                        <Link to={d.route} className="truncate font-medium text-brand-600 hover:underline dark:text-brand-400">
                          {d.packageName}
                        </Link>
                      ) : (
                        <span className="truncate font-medium text-gray-900 dark:text-white">{d.packageName}</span>
                      )}
                      <span className="ml-1.5 text-[11px] text-gray-500">{String(d.departAt || '').slice(0, 10)}</span>
                    </div>
                    <Badge size="sm" color={d.availableSeats === 0 ? 'error' : d.availableSeats < 5 ? 'warning' : 'success'}>
                      {d.booked}/{d.capacity}
                    </Badge>
                  </div>
                ))}
              </div>
            </div>
          );
        }

        if (card.type === 'balance_table') {
          return (
            <div key={idx} className="rounded-lg border border-gray-200 bg-gray-50/70 p-3 dark:border-gray-700 dark:bg-gray-800/50">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-gray-900 dark:text-white">{card.title}</p>
                <div className="flex flex-wrap gap-1">
                  {Object.entries(card.totalByCurrency).map(([cur, amt]) => (
                    <Badge key={cur} size="sm" color="warning">
                      {amt} {cur}
                    </Badge>
                  ))}
                </div>
              </div>
              <div className="space-y-1">
                {card.items.map((item) => (
                  <div key={item.id} className="flex items-center justify-between rounded bg-white px-2.5 py-1.5 text-xs dark:bg-gray-900/70">
                    <div className="min-w-0">
                      {isSafeInternalRoute(item.route) ? (
                        <Link to={item.route} className="truncate font-medium text-brand-600 hover:underline dark:text-brand-400">
                          {item.customerName}
                        </Link>
                      ) : (
                        <span className="font-medium text-gray-900 dark:text-white">{item.customerName}</span>
                      )}
                      {item.packageName && <span className="ml-1.5 text-[11px] text-gray-500">· {item.packageName}</span>}
                    </div>
                    <span className="shrink-0 font-semibold text-gray-900 dark:text-white">
                      {item.balanceDue} {item.currency}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          );
        }

        if (card.type === 'financial_summary') {
          const formatMap = (m: Record<string, number>) => {
            const entries = Object.entries(m);
            return entries.length > 0 ? entries.map(([c, v]) => `${v} ${c}`).join(' · ') : '0';
          };
          return (
            <div key={idx} className="rounded-lg border border-gray-200 bg-gray-50/70 p-3 dark:border-gray-700 dark:bg-gray-800/50">
              <p className="mb-2 text-xs font-semibold text-gray-900 dark:text-white">{card.title}</p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 text-xs">
                <div className="rounded bg-white p-2 dark:bg-gray-900/70">
                  <span className="block text-[10px] text-gray-500">{r.received || 'Received'}</span>
                  <span className="font-semibold text-emerald-700 dark:text-emerald-400">{formatMap(card.receivedByCurrency)}</span>
                </div>
                <div className="rounded bg-white p-2 dark:bg-gray-900/70">
                  <span className="block text-[10px] text-gray-500">{r.refunds || 'Refunds'}</span>
                  <span className="font-semibold text-amber-700 dark:text-amber-400">{formatMap(card.refundsByCurrency)}</span>
                </div>
                <div className="rounded bg-white p-2 dark:bg-gray-900/70">
                  <span className="block text-[10px] text-gray-500">{r.unpaidObligations || 'Supplier dues'}</span>
                  <span className="font-semibold text-rose-700 dark:text-rose-400">{formatMap(card.unpaidObligationsByCurrency)}</span>
                </div>
              </div>
            </div>
          );
        }

        if (card.type === 'operational_warning') {
          return (
            <div key={idx} className="rounded-lg border border-gray-200 bg-gray-50/70 p-3 dark:border-gray-700 dark:bg-gray-800/50">
              <p className="mb-2 text-xs font-semibold text-gray-900 dark:text-white">{card.title}</p>
              <div className="space-y-1.5">
                {card.items.map((w, wIdx) => (
                  <div key={wIdx} className="flex items-center justify-between rounded bg-white px-2.5 py-1.5 text-xs dark:bg-gray-900/70">
                    {isSafeInternalRoute(w.route) ? (
                      <Link to={w.route} className="font-medium text-brand-600 hover:underline dark:text-brand-400">
                        {w.label} →
                      </Link>
                    ) : (
                      <span>{w.label}</span>
                    )}
                    <Badge size="sm" color={w.severity === 'high' ? 'error' : 'warning'}>{w.count}</Badge>
                  </div>
                ))}
              </div>
            </div>
          );
        }

        if (card.type === 'passenger_list') {
          return (
            <div key={idx} className="rounded-lg border border-gray-200 bg-gray-50/70 p-3 dark:border-gray-700 dark:bg-gray-800/50">
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-gray-900 dark:text-white">
                  {card.title} ({card.totalCount})
                </p>
                {isSafeInternalRoute(card.route) && (
                  <Link to={card.route} className="text-xs font-semibold text-brand-600 hover:underline dark:text-brand-400">
                    {r.openLink || 'Open'} →
                  </Link>
                )}
              </div>
              <div className="space-y-1">
                {card.items.map((pax) => (
                  <div key={pax.id} className="flex items-center justify-between rounded bg-white px-2.5 py-1 text-xs dark:bg-gray-900/70">
                    <span className="truncate font-medium text-gray-800 dark:text-gray-200">{pax.fullName}</span>
                    <div className="flex items-center gap-1.5 text-[11px]">
                      {!pax.seatNumber && <Badge size="sm" color="warning">{r.unassignedSeats || 'No seat'}</Badge>}
                      {!pax.roomAssigned && <Badge size="sm" color="warning">{r.unassignedRooms || 'No room'}</Badge>}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          );
        }

        return null;
      })}
    </div>
  );
}
