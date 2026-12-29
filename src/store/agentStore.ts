import { create } from 'zustand';

const ns = 'autospectra.agent.v2.';
const volatile = new Map<string, string>();
function load(key: string) {
  try { return volatile.get(key) ?? localStorage.getItem(ns + key) ?? undefined; }
  catch { return volatile.get(key); }
}
function save(key: string, value?: string) {
  if (value) volatile.set(key, value);
  else volatile.delete(key);
  try {
    if (value) localStorage.setItem(ns + key, value);
    else localStorage.removeItem(ns + key);
  } catch { /* Browser storage may be unavailable. The current tab still works. */ }
}

interface AgentSession {
  sessionId: string;
  activeId?: string;
  select: (id?: string) => void;
  remember: (id: string, digest: string) => void;
  forget: (id: string) => void;
  matches: (id: string, digest: string) => boolean;
}

// Store only opaque handles and the local workspace binding. TanStack Query
// owns remote state; no raw data or copies of server results are persisted here.
export const useAgentSession = create<AgentSession>(set => {
  const existing = load('session');
  const sessionId = existing && /^[a-f0-9-]{36}$/.test(existing) ? existing : crypto.randomUUID();
  save('session', sessionId);
  const last = load('active');
  return {
    sessionId, activeId: last && /^[a-f0-9]{32}$/.test(last) ? last : undefined,
    select(id) { save('active', id); set({ activeId: id }); },
    remember(id, digest) { save('binding.' + id, digest); },
    forget(id) { save('binding.' + id); },
    matches(id, digest) { return load('binding.' + id) === digest; },
  };
});
