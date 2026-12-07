import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

const orgRows: Record<string, { id: string }> = {
  '11111111-1111-4111-8111-111111111111': { id: '11111111-1111-4111-8111-111111111111' },
  '22222222-2222-4222-8222-222222222222': { id: '22222222-2222-4222-8222-222222222222' },
};

const packageRows = [
  {
    id: 'pkg-org-1',
    org_id: '11111111-1111-4111-8111-111111111111',
    name: 'Dubrovnik Winter Escape',
    destination: 'Dubrovnik',
    base_price: 450,
    duration_days: 5,
    currency: 'BAM',
  },
  {
    id: 'pkg-org-2',
    org_id: '22222222-2222-4222-8222-222222222222',
    name: 'Org B Private Package',
    destination: 'Vienna',
    base_price: 900,
    duration_days: 4,
    currency: 'EUR',
  },
];

const departureRows = [
  {
    id: 'dep-org-1',
    org_id: '11111111-1111-4111-8111-111111111111',
    depart_at: '2027-06-10T07:00:00Z',
    return_at: '2027-06-15T20:00:00Z',
    capacity: 30,
    booked: 12,
    status: 'active',
    package_id: 'pkg-org-1',
  },
  {
    id: 'dep-org-2',
    org_id: '22222222-2222-4222-8222-222222222222',
    depart_at: '2027-07-01T07:00:00Z',
    return_at: '2027-07-05T20:00:00Z',
    capacity: 20,
    booked: 4,
    status: 'active',
    package_id: 'pkg-org-2',
  },
];

vi.mock('../lib/supabase', () => ({
  supabaseAdmin: {
    from: (table: string) => {
      if (table === 'organizations') {
        return {
          select: () => ({
            eq: (_col: string, val: string) => ({
              single: async () => ({
                data: orgRows[val] || null,
                error: orgRows[val] ? null : { code: 'PGRST116', message: 'Not found' },
              }),
            }),
          }),
        };
      }
      if (table === 'packages') {
        return {
          select: () => ({
            eq: (_col: string, orgId: string) => ({
              order: async () => ({
                data: packageRows.filter((p) => p.org_id === orgId),
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === 'departures') {
        return {
          select: () => ({
            eq: (_col: string, orgId: string) => {
              let result = departureRows.filter((d) => d.org_id === orgId);
              const chain: any = {
                gte: () => chain,
                order: () => chain,
                eq: (_pCol: string, pkgId: string) => {
                  result = result.filter((d) => d.package_id === pkgId);
                  return chain;
                },
                then: (resolve: (val: { data: any[]; error: null }) => void) =>
                  Promise.resolve({ data: result, error: null }).then(resolve),
              };
              return chain;
            },
          }),
        };
      }
      return {
        select: () => ({ limit: async () => ({ data: [], error: null }) }),
      };
    },
  },
  supabase: {},
  handleSupabaseError: vi.fn(),
}));

import app from '../app';

describe('public widget and tenant isolation routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('serves widget HTML bound to an existing organization', async () => {
    const orgId = '11111111-1111-4111-8111-111111111111';
    const res = await request(app).get(`/api/public/${orgId}/widget`);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.headers['access-control-allow-origin']).toBe('*');
    expect(res.text).toContain('id="travline-widget-root"');
    expect(res.text).toContain(`window.TRAVLINE_ORG_ID = '${orgId}'`);
    expect(res.text).not.toContain('__ORG_ID__');
  });

  it('returns 404 ORG_NOT_FOUND for unknown or unescaped orgId values', async () => {
    const res = await request(app).get('/api/public/nonexistent-org-id/widget');

    expect(res.status).toBe(404);
    expect(res.body?.error?.code || res.body?.code).toBe('ORG_NOT_FOUND');
    expect(res.text).not.toContain('window.TRAVLINE_ORG_ID');
  });

  it('isolates public packages and departures strictly by orgId', async () => {
    const org1 = '11111111-1111-4111-8111-111111111111';
    const pkgRes = await request(app).get(`/api/public/${org1}/packages`);
    expect(pkgRes.status).toBe(200);
    expect(pkgRes.body).toHaveLength(1);
    expect(pkgRes.body[0]).toMatchObject({
      id: 'pkg-org-1',
      name: 'Dubrovnik Winter Escape',
      currency: 'BAM',
    });

    const depRes = await request(app).get(`/api/public/${org1}/departures?packageId=pkg-org-1`);
    expect(depRes.status).toBe(200);
    expect(depRes.body).toHaveLength(1);
    expect(depRes.body[0].id).toBe('dep-org-1');

    const crossTenantDeps = await request(app).get(`/api/public/${org1}/departures?packageId=pkg-org-2`);
    expect(crossTenantDeps.status).toBe(200);
    expect(crossTenantDeps.body).toHaveLength(0);
  });
});
