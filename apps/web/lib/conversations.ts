import { apiGet } from "./api";

export type Conversation = {
  id: string;
  with: { userId: string; handle: string; name: string };
  state: "requested" | "accepted" | "declined";
  awaitingMe: boolean;
  lastMessageAt: string;
};
export type MessagesPage = {
  items: { id: string; senderId: string; body: string; createdAt: string }[];
  nextCursor: string | null;
};

export const getConversations = () => apiGet<{ items: Conversation[] }>("/v1/conversations");
