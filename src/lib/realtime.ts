// src/lib/realtime.ts
// Live "availability changed" signal from the backend (WebSocket on <server>/ws).
// The socket only says that a barber's slots changed; the caller reloads them through
// the normal API.
import { useEffect, useRef } from 'react';

const MIN_RETRY_MS = 1_000;
const MAX_RETRY_MS = 30_000;

/** https://host/api -> wss://host/ws */
export function realtimeUrl(apiBase: string | undefined = import.meta.env.VITE_API_URL): string | null {
    if (!apiBase) return null;
    return apiBase.replace(/^http/i, 'ws').replace(/\/api\/?$/, '').replace(/\/$/, '') + '/ws';
}

/**
 * Calls `onChange` when the availability of a barber changed on the server.
 * `employeeId` is undefined when the change is unknown (connection restored, or tab
 * visible again): something may have been missed, so the caller should reload.
 */
export function useAvailabilityEvents(onChange: (employeeId?: string) => void) {
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;

    useEffect(() => {
        const url = realtimeUrl();
        if (!url) return;

        let socket: WebSocket | null = null;
        let retryTimer: ReturnType<typeof setTimeout> | null = null;
        let retryMs = MIN_RETRY_MS;
        let closed = false;
        let wasConnected = false;

        const connect = () => {
            if (closed || socket) return;
            const ws = new WebSocket(url);
            socket = ws;

            ws.onopen = () => {
                retryMs = MIN_RETRY_MS;
                // Reconnected: changes may have been missed while offline
                if (wasConnected) onChangeRef.current();
                wasConnected = true;
            };
            ws.onmessage = (event) => {
                try {
                    const msg = JSON.parse(String(event.data));
                    if (msg?.type === 'availability:changed') onChangeRef.current(msg.employeeId);
                } catch {
                    // not a message for us
                }
            };
            ws.onclose = () => {
                if (socket === ws) socket = null;
                if (closed) return;
                if (retryTimer) clearTimeout(retryTimer);
                retryTimer = setTimeout(connect, retryMs);
                retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
            };
        };

        connect();

        // Browsers throttle background tabs: reload and reconnect when the tab is shown again
        const onVisible = () => {
            if (document.visibilityState !== 'visible') return;
            onChangeRef.current();
            if (!socket) {
                if (retryTimer) clearTimeout(retryTimer);
                retryMs = MIN_RETRY_MS;
                connect();
            }
        };
        document.addEventListener('visibilitychange', onVisible);

        return () => {
            closed = true;
            document.removeEventListener('visibilitychange', onVisible);
            if (retryTimer) clearTimeout(retryTimer);
            socket?.close();
            socket = null;
        };
    }, []);
}
