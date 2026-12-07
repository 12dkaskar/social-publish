export type ApiErrorPayload = {
  http_status: number;
  code: string;
  message: string;
  retryable: boolean;
};

export class ApiClientError extends Error {
  readonly payload: ApiErrorPayload;

  constructor(payload: ApiErrorPayload) {
    super(payload.message);
    this.name = "ApiClientError";
    this.payload = payload;
  }
}

const RETRYABLE_CONFLICT_CODES = new Set([
  "PUBLICATION_IN_PROGRESS",
  "CONTENT_PUBLICATION_IN_PROGRESS",
]);

export function inferRetryable(httpStatus: number, code: string): boolean {
  if (httpStatus >= 500) return true;
  if (httpStatus === 429) return true;
  if (httpStatus === 409 && RETRYABLE_CONFLICT_CODES.has(code)) return true;
  return false;
}

export async function apiRequest<T>(
  apiUrl: string,
  token: string,
  path: string,
  init?: { method?: string; body?: unknown },
): Promise<T> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (init?.body != null) {
    headers["Content-Type"] = "application/json";
  }
  const res = await fetch(`${apiUrl}${path}`, {
    method: init?.method ?? "GET",
    headers,
    body: init?.body != null ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { raw: text };
  }

  if (!res.ok) {
    const errObj = (body as { error?: { code?: string; message?: string } }).error;
    const code = errObj?.code ?? "API_ERROR";
    const message = errObj?.message ?? res.statusText ?? "Request failed";
    throw new ApiClientError({
      http_status: res.status,
      code,
      message,
      retryable: inferRetryable(res.status, code),
    });
  }

  return body as T;
}

export function formatApiClientError(err: ApiClientError): string {
  return JSON.stringify({ error: err.payload }, null, 2);
}