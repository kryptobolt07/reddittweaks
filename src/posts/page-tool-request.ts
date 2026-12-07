type BridgeResponse = {
  channel: string;
  id: string;
  ok: boolean;
  deferred?: boolean;
  retryAfterMs?: number;
  error?: string;
  [key: string]: unknown;
};

// Raffles and Redaction share the same bounded request and retry protocol with the page-world bridge.
export function bridgeRead(
  parameters: { action: string; [key: string]: unknown },
  { signal, timeout = 30000 }: { signal?: AbortSignal; timeout?: number } = {}
): Promise<BridgeResponse> {
  const channel = 'rt-raffle-' + crypto.randomUUID();
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    let retry: ReturnType<typeof setTimeout>;
    let deadline: ReturnType<typeof setTimeout>;
    const send = (detail: Record<string, unknown>) =>
      document.dispatchEvent(new CustomEvent('rt-post-request', { detail: JSON.stringify(detail) }));
    function finish(error: Error | null, result?: BridgeResponse) {
      clearTimeout(retry);
      clearTimeout(deadline);
      document.removeEventListener('rt-post-response', receive);
      signal?.removeEventListener('abort', cancel);
      if (error) reject(error);
      else resolve(result!);
    }
    function cancel() {
      send({ channel, id, action: 'cancel' });
      finish(Error('Request cancelled.'));
    }
    function expire() {
      send({ channel, id, action: 'cancel' });
      finish(Error('Reddit took too long to answer. Try again.'));
    }
    function request() {
      send({ ...parameters, channel, id });
    }
    function receive(event: Event) {
      let response: BridgeResponse;
      try {
        response = JSON.parse((event as CustomEvent<string>).detail);
      } catch {
        return;
      }
      if (response?.channel !== channel || response.id !== id) return;
      if (response.deferred) {
        clearTimeout(retry);
        retry = setTimeout(request, Math.min(2000, Number(response.retryAfterMs) || 500));
        return;
      }
      finish(response.ok ? null : Error(response.error || 'Reddit request failed.'), response);
    }
    document.addEventListener('rt-post-response', receive);
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel();
    else {
      deadline = setTimeout(expire, timeout);
      request();
    }
  });
}
