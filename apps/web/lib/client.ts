type Method = "POST" | "PUT" | "PATCH" | "DELETE";
type Result<T> = { data: T; error?: undefined } | { data?: undefined; error: string };

/** Sends a change to the API: its answer, or an error code to translate. A file is sent as it is. */
export async function request<T>(
  method: Method,
  path: string,
  body?: object | File,
  headers: Record<string, string> = {},
): Promise<Result<T>> {
  const isFile = body instanceof File;
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method,
      headers: { ...(body && { "content-type": isFile ? body.type : "application/json" }), ...headers },
      ...(body && { body: isFile ? body : JSON.stringify(body) }),
    });
  } catch {
    return { error: "offline" };
  }
  const data = await res.json().catch(() => null);
  if (res.ok) return { data };
  if (res.status === 429) return { error: "too_many_requests" };
  if (res.status === 413) return { error: "file_size" };
  return { error: data?.code ?? data?.error ?? "generic" };
}

/** Sends a change to the API. Resolves to null on success, or to an error code to translate. */
export async function send(...args: Parameters<typeof request>): Promise<string | null> {
  return (await request(...args)).error ?? null;
}
