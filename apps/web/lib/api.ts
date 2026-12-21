import type { Me, SavedItem } from "@relay/contracts";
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
  if ([400, 401, 403, 404].includes(res.status)) return null;
  throw new Error(`The API answered ${res.status}`);
}

export type Notifications = {
  unread: number;
  items: {
    id: string;
    kind: string;
    subjectId: string | null;
    read: boolean;
    createdAt: string;
    actor: { handle: string; name: string } | null;
  }[];
};
export const getNotifications = cache(() => apiGet<Notifications>("/v1/notifications"));

export const getMe = cache(() => apiGet<Me>("/v1/me"));

export const getSaves = cache(() => apiGet<SavedItem[]>("/v1/me/saves"));
