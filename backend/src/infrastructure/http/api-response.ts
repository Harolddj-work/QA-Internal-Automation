export const PRIVATE_NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store",
} as const;

export function jsonOk<T>(
  data: T,
  status = 200,
  extraHeaders?: HeadersInit,
): Response {
  return Response.json(data, {
    status,
    headers: {
      ...PRIVATE_NO_STORE_HEADERS,
      ...(extraHeaders ?? {}),
    },
  });
}

export function jsonError(
  error: string,
  status = 400,
  extra?: Record<string, unknown>,
  extraHeaders?: HeadersInit,
): Response {
  return Response.json(
    extra ? { error, ...extra } : { error },
    {
      status,
      headers: {
        ...PRIVATE_NO_STORE_HEADERS,
        ...(extraHeaders ?? {}),
      },
    },
  );
}
