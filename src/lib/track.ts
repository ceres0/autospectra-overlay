type EventName = 'page_view' | 'file_open' | 'auto_overlay' | 'normalize' | 'export' | 'error';

interface TrackData {
  ext?: string;
  count?: number;
  status?: string;
  reason?: string;
  kind?: string;
  errorType?: string;
}

const ALLOWED_KEYS = new Set(['ext', 'count', 'status', 'reason', 'kind', 'errorType']);

export function sanitize(data: Record<string, unknown>): TrackData {
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(data)) {
    if (ALLOWED_KEYS.has(key)) {
      result[key] = data[key];
    } else if (import.meta.env.DEV) {
      console.warn(`[track] 未知字段 "${key}" 已丢弃，请检查 TrackData 白名单`);
    }
  }
  return result as TrackData;
}

function send(payload: Record<string, unknown>): void {
  const body = JSON.stringify(payload);
  try {
    if (navigator.sendBeacon) {
      const blob = new Blob([body], { type: 'application/json' });
      const sent = navigator.sendBeacon(__TRACK_ENDPOINT__, blob);
      if (!sent) {
        fetch(__TRACK_ENDPOINT__, {
          method: 'POST',
          body,
          headers: { 'Content-Type': 'application/json' },
          keepalive: true,
        }).catch(() => {});
      }
    } else {
      fetch(__TRACK_ENDPOINT__, {
        method: 'POST',
        body,
        headers: { 'Content-Type': 'application/json' },
        keepalive: true,
      }).catch(() => {});
    }
  } catch {
    // silently ignore
  }
}

export function track(name: EventName, data?: Record<string, unknown>): void {
  if (!__TRACKING_ENABLED__) return;
  try {
    const clean = data ? sanitize(data) : {};
    send({
      type: 'event',
      payload: {
        website: __WEBSITE_ID__,
        name,
        data: clean,
      },
    });
  } catch {
    // silently ignore
  }
}

export function trackPageView(): void {
  track('page_view');
}