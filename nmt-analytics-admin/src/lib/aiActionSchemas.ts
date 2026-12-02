import type { AiActionType } from '../api/aiAssistant';

export type FieldInputType = 'text' | 'textarea' | 'number' | 'date' | 'select' | 'package_select' | 'quotation_items';

export interface ActionFieldSchema {
  key: string;
  type: FieldInputType;
  required: boolean;
  min?: number;
  max?: number;
  step?: number;
  fullWidth?: boolean;
  options?: Array<{ value: string; labelKey?: string }>;
}

export const TRANSPORT_OPTIONS = [
  { value: 'flight', labelKey: 'flight' },
  { value: 'bus', labelKey: 'bus' },
  { value: 'train', labelKey: 'train' },
  { value: 'ship', labelKey: 'ship' },
  { value: 'mixed', labelKey: 'mixed' },
  { value: 'none', labelKey: 'none' },
];

export const CURRENCY_OPTIONS = [
  { value: 'BAM' },
  { value: 'EUR' },
  { value: 'USD' },
];

export const PACKAGE_TRIP_TYPE_OPTIONS = [
  { value: 'beach' },
  { value: 'city' },
  { value: 'pilgrimage' },
  { value: 'honeymoon' },
  { value: 'ski' },
  { value: 'adventure' },
  { value: 'cruise' },
  { value: 'cultural' },
  { value: 'wellness' },
  { value: 'other' },
];

export const INQUIRY_TRIP_TYPE_OPTIONS = [
  { value: 'scheduled_group' },
  { value: 'tailor_made' },
  { value: 'accommodation_only' },
  { value: 'flight_only' },
  { value: 'corporate' },
  { value: 'pilgrimage' },
  { value: 'excursion' },
  { value: 'transfer' },
  { value: 'other' },
];

export const AI_ACTION_SCHEMAS: Record<AiActionType, ActionFieldSchema[]> = {
  create_package_draft: [
    { key: 'name', type: 'text', required: true },
    { key: 'destination', type: 'text', required: true },
    { key: 'startDate', type: 'date', required: false },
    { key: 'endDate', type: 'date', required: false },
    { key: 'durationDays', type: 'number', required: true, min: 1, max: 365, step: 1 },
    { key: 'basePrice', type: 'number', required: true, min: 0, step: 0.01 },
    { key: 'currency', type: 'select', required: true, options: CURRENCY_OPTIONS },
    { key: 'maxParticipants', type: 'number', required: false, min: 1, max: 1000, step: 1 },
    { key: 'transportType', type: 'select', required: false, options: TRANSPORT_OPTIONS },
    { key: 'tripType', type: 'select', required: false, options: PACKAGE_TRIP_TYPE_OPTIONS },
    { key: 'description', type: 'textarea', required: false, fullWidth: true },
  ],
  create_departure_draft: [
    { key: 'packageId', type: 'package_select', required: true },
    { key: 'departAt', type: 'date', required: true },
    { key: 'returnAt', type: 'date', required: true },
    { key: 'capacity', type: 'number', required: true, min: 1, max: 1000, step: 1 },
    { key: 'transportType', type: 'select', required: false, options: TRANSPORT_OPTIONS },
  ],
  create_inquiry: [
    { key: 'contactName', type: 'text', required: true },
    { key: 'destination', type: 'text', required: false },
    { key: 'travelers', type: 'number', required: true, min: 1, max: 10000, step: 1 },
    { key: 'tripType', type: 'select', required: false, options: INQUIRY_TRIP_TYPE_OPTIONS },
    { key: 'travelStart', type: 'date', required: false },
    { key: 'travelEnd', type: 'date', required: false },
    { key: 'budget', type: 'number', required: false, min: 0, step: 0.01 },
    { key: 'currency', type: 'select', required: false, options: CURRENCY_OPTIONS },
    { key: 'phone', type: 'text', required: false },
    { key: 'email', type: 'text', required: false },
    { key: 'notes', type: 'textarea', required: false, fullWidth: true },
  ],
  create_customer_draft: [
    { key: 'fullName', type: 'text', required: true },
    { key: 'phone', type: 'text', required: false },
    { key: 'email', type: 'text', required: false },
    { key: 'notes', type: 'textarea', required: false, fullWidth: true },
  ],
  create_quotation_draft: [
    { key: 'title', type: 'text', required: true },
    { key: 'currency', type: 'select', required: true, options: CURRENCY_OPTIONS },
    { key: 'items', type: 'quotation_items', required: true, fullWidth: true },
    { key: 'clientNotes', type: 'textarea', required: false, fullWidth: true },
  ],
};

export function computeClientDurationDays(startDate?: string | null, endDate?: string | null): number | null {
  if (!startDate || !endDate) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) return null;
  const startMs = Date.parse(`${startDate}T00:00:00Z`);
  const endMs = Date.parse(`${endDate}T00:00:00Z`);
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) return null;
  return Math.max(1, Math.ceil((endMs - startMs) / 86400000));
}

export interface ClientValidationMessages {
  required: string;
  positiveNumber: string;
  nonNegativeNumber: string;
  invalidDateRange: string;
  invalidEmail: string;
  itemsRequired: string;
  itemTitleRequired: string;
}

export function validateProposalClient(
  actionType: AiActionType,
  payload: Record<string, any>,
  msgs: ClientValidationMessages,
): { isValid: boolean; missingFields: string[]; fieldErrors: Record<string, string> } {
  const schema = AI_ACTION_SCHEMAS[actionType] || [];
  const missingFields: string[] = [];
  const fieldErrors: Record<string, string> = {};

  for (const field of schema) {
    const val = payload?.[field.key];
    if (field.type === 'quotation_items') {
      const items = Array.isArray(val) ? val : [];
      if (items.length === 0) {
        missingFields.push(field.key);
        fieldErrors[field.key] = msgs.itemsRequired;
      } else {
        const bad = items.some((it: any) => !String(it?.title || '').trim() || Number(it?.quantity || 0) <= 0 || Number(it?.netUnitPrice ?? -1) < 0);
        if (bad) {
          missingFields.push(field.key);
          fieldErrors[field.key] = msgs.itemTitleRequired;
        }
      }
      continue;
    }

    const isEmpty = val === null || val === undefined || (typeof val === 'string' && val.trim() === '');
    if (field.required && isEmpty) {
      missingFields.push(field.key);
      fieldErrors[field.key] = msgs.required;
      continue;
    }

    if (!isEmpty && field.type === 'number') {
      const n = Number(val);
      if (Number.isNaN(n)) {
        missingFields.push(field.key);
        fieldErrors[field.key] = msgs.nonNegativeNumber;
      } else if (field.min !== undefined && n < field.min) {
        missingFields.push(field.key);
        fieldErrors[field.key] = field.min >= 1 ? msgs.positiveNumber : msgs.nonNegativeNumber;
      }
    }

    if (!isEmpty && field.key === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(val).trim())) {
      missingFields.push(field.key);
      fieldErrors[field.key] = msgs.invalidEmail;
    }
  }

  if (actionType === 'create_package_draft' && payload?.startDate && payload?.endDate && payload.endDate < payload.startDate) {
    if (!missingFields.includes('endDate')) missingFields.push('endDate');
    fieldErrors.endDate = msgs.invalidDateRange;
  }
  if (actionType === 'create_departure_draft' && payload?.departAt && payload?.returnAt && payload.returnAt < payload.departAt) {
    if (!missingFields.includes('returnAt')) missingFields.push('returnAt');
    fieldErrors.returnAt = msgs.invalidDateRange;
  }
  if (actionType === 'create_inquiry' && payload?.travelStart && payload?.travelEnd && payload.travelEnd < payload.travelStart) {
    if (!missingFields.includes('travelEnd')) missingFields.push('travelEnd');
    fieldErrors.travelEnd = msgs.invalidDateRange;
  }

  return {
    isValid: missingFields.length === 0,
    missingFields,
    fieldErrors,
  };
}
