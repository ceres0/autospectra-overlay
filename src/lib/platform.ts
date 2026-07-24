import localforage from 'localforage';

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

// ─── File Save ────────────────────────────────────────────────────

export interface SaveFileOptions {
  filters?: Array<{ name: string; extensions: string[] }>;
  defaultPath?: string;
}

export async function saveFile(
  data: Uint8Array | string,
  defaultName: string,
  options?: SaveFileOptions,
): Promise<boolean> {
  if (isTauri) {
    const { save } = await import('@tauri-apps/plugin-dialog');
    const filePath = await save({
      defaultPath: defaultName,
      filters: options?.filters,
    });
    if (!filePath) return false;

    if (typeof data === 'string') {
      const { writeTextFile } = await import('@tauri-apps/plugin-fs');
      await writeTextFile(filePath, data);
    } else {
      const { writeFile } = await import('@tauri-apps/plugin-fs');
      await writeFile(filePath, data);
    }
    return true;
  }

  const mimeType = options?.defaultPath?.endsWith('.json')
    ? 'application/json'
    : 'application/octet-stream';
  const blob = typeof data === 'string'
    ? new Blob([data], { type: mimeType })
    : new Blob([data]);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = defaultName;
  a.click();
  URL.revokeObjectURL(url);
  return true;
}

// ─── File Open ─────────────────────────────────────────────────────

export interface OpenFileOptions {
  multiple?: boolean;
  filters?: Array<{ name: string; extensions: string[] }>;
}

export interface OpenFileResult {
  name: string;
  content: string | Uint8Array;
}

export function isBinaryExt(filename: string): boolean {
  return filename.toLowerCase().endsWith('.cdf');
}

export async function openFiles(options?: OpenFileOptions): Promise<OpenFileResult[]> {
  if (isTauri) {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const selected = await open({
      multiple: options?.multiple ?? false,
      filters: options?.filters,
    });
    if (!selected) return [];

    const { readTextFile, readFile } = await import('@tauri-apps/plugin-fs');
    const paths = Array.isArray(selected) ? selected : [selected];
    const results: OpenFileResult[] = [];
    for (const path of paths) {
      const name = path.split(/[/\\]/).pop() ?? path;
      if (isBinaryExt(name)) {
        const content = await readFile(path);
        results.push({ name, content });
      } else {
        const content = await readTextFile(path);
        results.push({ name, content });
      }
    }
    return results;
  }

  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    if (options?.multiple) input.multiple = true;
    if (options?.filters?.length) {
      input.accept = options.filters
        .flatMap((f) => f.extensions.map((e) => `.${e}`))
        .join(',');
    }
    input.onchange = async () => {
      const files = Array.from(input.files ?? []);
      const results: OpenFileResult[] = [];
      for (const file of files) {
        const isBinary = isBinaryExt(file.name);
        const content = await new Promise<string | Uint8Array>((res, rej) => {
          const reader = new FileReader();
          reader.onload = () => {
            const result = isBinary
              ? new Uint8Array(reader.result as ArrayBuffer)
              : (reader.result as string);
            res(result);
          };
          reader.onerror = () => rej(new Error(`Failed to read ${file.name}`));
          if (isBinary) {
            reader.readAsArrayBuffer(file);
          } else {
            reader.readAsText(file);
          }
        });
        results.push({ name: file.name, content });
      }
      resolve(results);
    };
    input.click();
  });
}

// ─── Persistence ───────────────────────────────────────────────────

// Use the same custom localforage instance as the original persistence layer
// to ensure existing web users' IndexedDB data (autospectra/workspace) is
// not lost when upgrading.
const webStore = localforage.createInstance({
  name: 'autospectra',
  storeName: 'workspace',
});

let _storePromise: ReturnType<typeof import('@tauri-apps/plugin-store').Store.load> | null = null;

function getTauriStore() {
  if (!_storePromise) {
    _storePromise = import('@tauri-apps/plugin-store').then(
      ({ Store }) => Store.load('autospectra-store.json'),
    );
  }
  return _storePromise;
}

export async function loadPersisted<PERSISTED_KEY>(key: string): Promise<PERSISTED_KEY | null> {
  if (isTauri) {
    const store = await getTauriStore();
    return (await store.get<PERSISTED_KEY>(key)) ?? null;
  }
  return webStore.getItem<PERSISTED_KEY>(key);
}

export async function savePersisted(key: string, value: unknown): Promise<void> {
  if (isTauri) {
    const store = await getTauriStore();
    await store.set(key, value);
    await store.save();
    return;
  }
  await webStore.setItem(key, value);
}

export async function removePersisted(key: string): Promise<void> {
  if (isTauri) {
    const store = await getTauriStore();
    await store.delete(key);
    await store.save();
    return;
  }
  await webStore.removeItem(key);
}