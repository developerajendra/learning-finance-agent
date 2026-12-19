import { expect, it, vi } from 'vitest';
import { createUser } from '../helpers';
import { defaults } from '@/shared/schemas/projections';
import { matchFunds } from '@/shared/utils/projectionFunds';
import { GET, PUT } from '@/app/api/settings/projections/route';
import { getSession } from '@/server/auth/session';

vi.mock('@/server/auth/session', () => ({ getSession: vi.fn() }));

it('saves only valid projection settings for the signed-in user', async () => {
  const write = (data: unknown) => PUT(new Request('http://localhost/api/settings/projections', { method: 'PUT', body: JSON.stringify(data) }));
  const session = vi.mocked(getSession);
  session.mockResolvedValue(null);
  expect((await GET()).status).toBe(401);
  expect((await write(defaults)).status).toBe(401);
  session.mockResolvedValue({ userId: await createUser('first'), name: 'first', email: 'a@example.test' });
  const draft = { ...defaults, real: true, monthlySavings: 10000, rates: { ...defaults.rates, Expected: { ...defaults.rates.Expected, stocks: 9.5 } } };
  expect((await write(draft)).status).toBe(200);
  expect((await write({ ...draft, inflation: -1 })).status).toBe(400);
  expect(await (await GET()).json()).toEqual(draft);
  session.mockResolvedValue({ userId: await createUser('second'), name: 'second', email: 'b@example.test' });
  expect(await (await GET()).json()).toEqual(defaults);
});

it('uses the fund category and name, leaving ambiguous funds unclassified', () => {
  const report = 'Open Ended Schemes(Income/Debt Oriented Schemes - Liquid Fund)\n1;A;-;Example Fund;1\nOpen Ended Schemes(Other Scheme - Index Funds)\n2;B;C;Nifty 50 Index;1\n3;D;-;Silver ETF;1';
  const result = matchFunds(report, new Set(['A','C','D']));
  expect(result.A.type).toBe('debtFunds');
  expect(result.C.type).toBe('stocks');
  expect(result.D.type).toBe('other');
  expect(result.B).toBeUndefined();
});
