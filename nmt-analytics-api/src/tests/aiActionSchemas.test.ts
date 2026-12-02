import { describe, it, expect } from 'vitest';
import {
  computeDurationDays,
  evaluateProposalDraft,
  extractJsonObject,
  normalizeActionPayload,
  normalizeCurrency,
  normalizeDateString,
  normalizeTransportType,
  requiredRoleForAction,
  validateExecutionPayload,
} from '../lib/aiActionSchemas';

describe('aiActionSchemas normalization & validation', () => {
  it('normalizes dates, currency aliases, and transport aliases cleanly', () => {
    expect(normalizeDateString('30.12.2026')).toBe('2026-12-30');
    expect(normalizeDateString('2027-01-05')).toBe('2027-01-05');
    expect(normalizeDateString('31.02.2026')).toBeNull();
    expect(normalizeCurrency('KM')).toBe('BAM');
    expect(normalizeCurrency('€')).toBe('EUR');
    expect(normalizeTransportType('plane')).toBe('flight');
    expect(normalizeTransportType('autobus')).toBe('bus');
  });

  it('computes durationDays from startDate/endDate matching Travline rules (2026-12-30 to 2027-01-05 => 6)', () => {
    expect(computeDurationDays('2026-12-30', '2027-01-05')).toBe(6);
    expect(computeDurationDays('2026-12-30', '2026-12-30')).toBe(1);
    expect(computeDurationDays('2027-01-05', '2026-12-30')).toBeNull();
  });

  it('resolves the Dubrovnik package draft scenario with computed durationDays and editable suggested name', () => {
    const { payload, suggestedFields } = normalizeActionPayload(
      'create_package_draft',
      {
        name: null,
        destination: 'Dubrovnik',
        startDate: '30.12.2026',
        endDate: '2027-01-05',
        currency: 'KM',
        basePrice: '299',
        transport_type: 'plane',
        max_participants: 30,
        durationDays: null,
      },
      { locale: 'en', suggestName: true },
    );

    expect(payload.destination).toBe('Dubrovnik');
    expect(payload.startDate).toBe('2026-12-30');
    expect(payload.endDate).toBe('2027-01-05');
    expect(payload.durationDays).toBe(6);
    expect(payload.currency).toBe('BAM');
    expect(payload.basePrice).toBe(299);
    expect(payload.transportType).toBe('flight');
    expect(payload.maxParticipants).toBe(30);
    expect(payload.name).toBe('Dubrovnik (30.12.2026 – 05.01.2027)');
    expect(suggestedFields).toEqual(['name']);

    const check = evaluateProposalDraft('create_package_draft', payload);
    expect(check.valid).toBe(true);
    expect(check.missingFields).toEqual([]);
  });

  it('flags missing fields without fabricating basePrice or invalid date ranges', () => {
    const { payload } = normalizeActionPayload(
      'create_package_draft',
      {
        name: 'Dubrovnik Winter',
        destination: 'Dubrovnik',
        startDate: '2027-01-05',
        endDate: '2026-12-30',
        basePrice: null,
      },
      { locale: 'en', suggestName: false },
    );

    expect(payload.durationDays).toBeNull();
    const check = evaluateProposalDraft('create_package_draft', payload);
    expect(check.valid).toBe(false);
    expect(check.missingFields).toContain('durationDays');
    expect(check.missingFields).toContain('basePrice');

    const dateRangeCheck = evaluateProposalDraft('create_package_draft', {
      ...payload,
      durationDays: 3,
      basePrice: 200,
    });
    expect(dateRangeCheck.valid).toBe(false);
    expect(dateRangeCheck.missingFields).toContain('endDate');
  });

  it('validates all 5 authoritative execution schemas strictly', () => {
    expect(
      validateExecutionPayload('create_departure_draft', {
        packageId: '11111111-1111-4111-8111-111111111111',
        departAt: '2026-12-30',
        returnAt: '2027-01-05',
        capacity: 45,
        transportType: 'bus',
      }).success,
    ).toBe(true);

    expect(
      validateExecutionPayload('create_inquiry', {
        contactName: 'Amira Hadzic',
        travelers: 2,
        currency: 'BAM',
        tripType: 'scheduled_group',
      }).success,
    ).toBe(true);

    expect(
      validateExecutionPayload('create_customer_draft', {
        fullName: 'Emir Delic',
        email: 'not-an-email',
      }).success,
    ).toBe(false);

    expect(
      validateExecutionPayload('create_quotation_draft', {
        title: 'Mostar City Break',
        currency: 'EUR',
        items: [{ title: 'Hotel 2 nights', quantity: 2, netUnitPrice: 120, markupPercent: 15 }],
      }).success,
    ).toBe(true);

    expect(validateExecutionPayload('create_quotation_draft', { title: 'Empty', items: [] }).success).toBe(false);
    expect(requiredRoleForAction('create_package_draft')).toBe('manager');
    expect(requiredRoleForAction('create_inquiry')).toBe('agent');
    expect(extractJsonObject('<think>abc</think>\n{"ok":true}')).toEqual({ ok: true });
  });
});
