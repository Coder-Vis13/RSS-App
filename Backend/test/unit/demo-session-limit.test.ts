import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/config/db', () => ({ query: vi.fn() }));
vi.mock('../../src/controllers/demo-session.controller', () => ({
  createDemoSessionHandler: (_req: express.Request, res: express.Response) => {
    res.status(201).json({ userId: 1 });
  },
}));

let app: express.Express;

async function launchDemo(forwardedFor: string): Promise<number> {
  const response = await request(app).post('/demo/session').set('X-Forwarded-For', forwardedFor);
  return response.status;
}

describe('demo session creation limit', () => {
  beforeEach(async () => {
    vi.resetModules();
    app = (await import('../../src/app')).createApp();
  });

  it('counts each visitor separately behind the same proxies', async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect(await launchDemo('203.0.113.1, 10.0.0.1')).toBe(201);
    }

    expect(await launchDemo('203.0.113.1, 10.0.0.2')).toBe(429);
    expect(await launchDemo('203.0.113.2, 10.0.0.1')).toBe(201);
  });

  it('stops at 100 sessions in total, even from different addresses', async () => {
    for (let visitor = 1; visitor <= 100; visitor += 1) {
      expect(await launchDemo(`198.51.100.${visitor}`)).toBe(201);
    }

    expect(await launchDemo('198.51.100.101')).toBe(429);
  });
});
