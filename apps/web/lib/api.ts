import type { Me } from "@relay/contracts";
import { cookies } from "next/headers";
import { cache } from "react";

const API_ORIGIN = process.env.API_ORIGIN ?? "http://localhost:4000";

/** Reads from the API as the current visitor. Null means signed out, hidden or missing. */
export async function apiGet<T>(path: string): Promise<T | null> {
  const jar = await cookies();
  const res = await fetch(`${API_ORIGIN}${path}`, {
    headers: { cookie: jar.toString() },
    cache: "no-store",
  });
  if (res.ok) return res.json() as Promise<T>;
  if ([400, 401, 404].includes(res.status)) return null;
  throw new Error(`The API answered ${res.status}`);
}

export const getMe = cache(() => apiGet<Me>("/v1/me"));
