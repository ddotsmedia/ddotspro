/** Sends a change to the API. Resolves to null on success, or to an error code to translate. */
export async function send(
  method: "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  body?: object,
  headers: Record<string, string> = {},
): Promise<string | null> {
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method,
      headers: { ...(body && { "content-type": "application/json" }), ...headers },
      ...(body && { body: JSON.stringify(body) }),
    });
  } catch {
    return "offline";
  }
  if (res.ok) return null;
  if (res.status === 429) return "too_many_requests";
  const data = await res.json().catch(() => null);
  return data?.code ?? data?.error ?? "generic";
}
