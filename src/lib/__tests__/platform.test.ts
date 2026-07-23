/// <reference types="vitest" />
// @vitest-environment jsdom

import { describe, it, expect, vi, beforeEach } from 'vitest';

function setTauriMock(enabled: boolean) {
  if (enabled) {
    const w = window as unknown as Record<string, unknown>;
    Object.defineProperty(w, '__TAURI_INTERNALS__', {
      value: { invoke: vi.fn() },
      configurable: true,
      writable: true,
    });
  } else {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  }
}

describe('platform', () => {
  beforeEach(() => {
    vi.resetModules();
    setTauriMock(false);
  });

  describe('isTauri', () => {
    it('returns false when __TAURI_INTERNALS__ is absent', async () => {
      setTauriMock(false);
      const platform = await import('../platform');
      expect(platform.isTauri).toBe(false);
    });

    it('returns true when __TAURI_INTERNALS__ is present', async () => {
      setTauriMock(true);
      const platform = await import('../platform');
      expect(platform.isTauri).toBe(true);
    });
  });

  describe('saveFile (web fallback)', () => {
    it('creates Blob and triggers download', async () => {
      setTauriMock(false);
      const platform = await import('../platform');
      const createObjectURLSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
      const revokeObjectURLSpy = vi.spyOn(URL, 'revokeObjectURL');
      const clickSpy = vi.fn();
      vi.spyOn(document, 'createElement').mockReturnValue({
        href: '',
        download: '',
        click: clickSpy,
      } as unknown as HTMLAnchorElement);
      vi.spyOn(document.body, 'appendChild').mockImplementation(() => document.createElement('div'));
      vi.spyOn(document.body, 'removeChild').mockImplementation(() => document.createElement('div'));

      const result = await platform.saveFile('test data', 'test.json');

      expect(result).toBe(true);
      expect(createObjectURLSpy).toHaveBeenCalled();
      expect(clickSpy).toHaveBeenCalled();
      expect(revokeObjectURLSpy).toHaveBeenCalled();

      createObjectURLSpy.mockRestore();
      revokeObjectURLSpy.mockRestore();
    });

    it('handles binary data', async () => {
      setTauriMock(false);
      const platform = await import('../platform');
      const createObjectURLSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
      const revokeObjectURLSpy = vi.spyOn(URL, 'revokeObjectURL');
      const clickSpy = vi.fn();
      vi.spyOn(document, 'createElement').mockReturnValue({
        href: '',
        download: '',
        click: clickSpy,
      } as unknown as HTMLAnchorElement);
      vi.spyOn(document.body, 'appendChild').mockImplementation(() => document.createElement('div'));
      vi.spyOn(document.body, 'removeChild').mockImplementation(() => document.createElement('div'));

      const data = new Uint8Array([1, 2, 3]);
      const result = await platform.saveFile(data, 'test.bin');

      expect(result).toBe(true);
      expect(createObjectURLSpy).toHaveBeenCalled();

      createObjectURLSpy.mockRestore();
      revokeObjectURLSpy.mockRestore();
    });
  });

  describe('openFiles (web fallback)', () => {
    it('returns empty array when no files selected', async () => {
      setTauriMock(false);
      const platform = await import('../platform');
      const clickSpy = vi.fn();
      vi.spyOn(document, 'createElement').mockReturnValue({
        type: '',
        multiple: false,
        accept: '',
        onchange: null,
        click: clickSpy,
      } as unknown as HTMLInputElement);

      const promise = platform.openFiles();
      const input = document.createElement('input');
      input.onchange?.(new Event('change'));
      const results = await promise;

      expect(results).toEqual([]);
    });
  });
});