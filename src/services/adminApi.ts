export const adminApiBase = (): string => '/api';
export const ADMIN_AUTH_FAILURE = 'admin-auth-failure';

// Track only in-flight read requests so logout/revocation never aborts an active mutation.
const activeReadControllers = new Set<AbortController>();

export function abortInFlightAdminReads(): void {
  for (const controller of activeReadControllers) {
    controller.abort();
  }
  activeReadControllers.clear();
}

export async function adminFetch(endpoint: string, options: RequestInit = {}): Promise<Response> {
  if (!endpoint.startsWith('/') || endpoint.startsWith('//') || endpoint.includes('://')) throw new Error('無效的管理 API 路徑');
  const headers = new Headers(options.headers);
  headers.delete('Authorization');
  const method = (options.method || 'GET').toUpperCase();
  const isRead = (method === 'GET' || method === 'HEAD') && endpoint !== '/auth/me';
  const controller = isRead ? new AbortController() : null;
  const externalSignal = options.signal;
  const onExternalAbort = () => controller?.abort();
  if (controller) {
    if (externalSignal?.aborted) {
      controller.abort();
    } else if (externalSignal) {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
    activeReadControllers.add(controller);
  }
  try {
    const response = await fetch(
      adminApiBase() + endpoint.replace(/^\/api(?=\/|$)/, ''),
      { redirect: 'manual', ...options, headers, credentials: 'same-origin', cache: 'no-store', signal: controller ? controller.signal : externalSignal },
    );
    if (endpoint !== '/auth/me') {
      if (response.status === 401 || response.type === 'opaqueredirect') { window.dispatchEvent(new CustomEvent(ADMIN_AUTH_FAILURE, { detail: 'expired' })); }
      else if (response.status === 403 && typeof response.clone === 'function') {
        const data = await response.clone().json().catch(() => null);
        if (data?.code === 'ADMIN_NOT_ALLOWED') { window.dispatchEvent(new CustomEvent(ADMIN_AUTH_FAILURE, { detail: 'forbidden' })); }
      }
    }
    return response;
  } finally {
    if (controller) {
      activeReadControllers.delete(controller);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    }
  }
}
