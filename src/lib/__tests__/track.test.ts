/// <reference types="vitest" />
// @vitest-environment jsdom

import { describe, it, expect, vi } from 'vitest';

vi.stubGlobal('__TRACKING_ENABLED__', true);
vi.stubGlobal('__TRACK_ENDPOINT__', '/t/api/send');
vi.stubGlobal('__WEBSITE_ID__', 'test-id');

describe('track sanitize', () => {
  it('keeps all allowed fields', async () => {
    const { sanitize } = await import('../track');
    const result = sanitize({
      ext: '.asc',
      count: 3,
      status: 'ok',
      reason: 'no_au_channel',
      kind: 'image',
      errorType: 'parse_asc',
    });
    expect(result).toEqual({
      ext: '.asc',
      count: 3,
      status: 'ok',
      reason: 'no_au_channel',
      kind: 'image',
      errorType: 'parse_asc',
    });
  });

  it('strips unknown fields', async () => {
    const { sanitize } = await import('../track');
    const result = sanitize({
      ext: '.asc',
      fileName: 'secret.csv',
      batchId: 'batch-001',
      curveData: [1, 2, 3],
    });
    expect(result).toEqual({ ext: '.asc' });
    expect(result).not.toHaveProperty('fileName');
    expect(result).not.toHaveProperty('batchId');
    expect(result).not.toHaveProperty('curveData');
  });

  it('returns empty object for empty input', async () => {
    const { sanitize } = await import('../track');
    const result = sanitize({});
    expect(result).toEqual({});
  });

  it('returns empty object when all fields are unknown', async () => {
    const { sanitize } = await import('../track');
    const result = sanitize({ fileName: 'test.csv', user: 'admin' });
    expect(result).toEqual({});
  });

  it('handles partial allowed fields', async () => {
    const { sanitize } = await import('../track');
    const result = sanitize({ ext: '.cdf', fileName: 'data.cdf' });
    expect(result).toEqual({ ext: '.cdf' });
  });
});