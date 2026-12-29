import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./client";
import type {
  Chunk,
  Collection,
  Conversation,
  ConversationDetail,
  DocumentDetail,
  DocumentItem,
  Me,
  Member,
  Meta,
  Role,
  Usage,
} from "./types";

export const keys = {
  me: ["me"] as const,
  meta: ["meta"] as const,
  collections: (ws: string) => ["ws", ws, "collections"] as const,
  documents: (ws: string) => ["ws", ws, "documents"] as const,
  document: (ws: string, id: string) => ["ws", ws, "document", id] as const,
  chunks: (ws: string, id: string) => ["ws", ws, "chunks", id] as const,
  conversations: (ws: string) => ["ws", ws, "conversations"] as const,
  conversation: (ws: string, id: string) => ["ws", ws, "conversation", id] as const,
  members: (ws: string) => ["ws", ws, "members"] as const,
  usage: (ws: string, days: number) => ["ws", ws, "usage", days] as const,
};

export const useMe = () => useQuery({ queryKey: keys.me, queryFn: () => api<Me>("/api/auth/me") });
export const useMeta = () =>
  useQuery({ queryKey: keys.meta, queryFn: () => api<Meta>("/api/meta"), staleTime: 5 * 60_000 });

export const useCollections = (ws: string) =>
  useQuery({ queryKey: keys.collections(ws), queryFn: () => api<Collection[]>(`/api/workspaces/${ws}/collections`) });

export const useDocuments = (ws: string) =>
  useQuery({
    queryKey: keys.documents(ws),
    queryFn: () => api<DocumentItem[]>(`/api/workspaces/${ws}/documents`),
    // Poll while anything is still being ingested.
    refetchInterval: (query) =>
      query.state.data?.some((d) => d.status === "queued" || d.status === "processing") ? 1500 : false,
  });

export const useDocument = (ws: string, id: string | null) =>
  useQuery({
    queryKey: keys.document(ws, id ?? ""),
    queryFn: () => api<DocumentDetail>(`/api/workspaces/${ws}/documents/${id}`),
    enabled: !!id,
    staleTime: 60_000,
    refetchInterval: (query) =>
      query.state.data?.status === "queued" || query.state.data?.status === "processing" ? 1500 : false,
  });

export const useChunks = (ws: string, id: string | null) =>
  useQuery({
    queryKey: keys.chunks(ws, id ?? ""),
    queryFn: () => api<Chunk[]>(`/api/workspaces/${ws}/documents/${id}/chunks`),
    enabled: !!id,
  });

export const useConversations = (ws: string) =>
  useQuery({ queryKey: keys.conversations(ws), queryFn: () => api<Conversation[]>(`/api/workspaces/${ws}/conversations`) });

export const useConversation = (ws: string, id: string | undefined) =>
  useQuery({
    queryKey: keys.conversation(ws, id ?? ""),
    queryFn: () => api<ConversationDetail>(`/api/workspaces/${ws}/conversations/${id}`),
    enabled: !!id,
  });

export const useMembers = (ws: string) =>
  useQuery({ queryKey: keys.members(ws), queryFn: () => api<Member[]>(`/api/workspaces/${ws}/members`) });

export const useUsage = (ws: string, days: number, enabled = true) =>
  useQuery({
    queryKey: keys.usage(ws, days),
    queryFn: () => api<Usage>(`/api/workspaces/${ws}/usage?days=${days}`),
    enabled,
  });

export function useWorkspaceMutations(ws: string) {
  const qc = useQueryClient();
  const invalidate = (key: readonly unknown[]) => qc.invalidateQueries({ queryKey: key });
  return {
    createConversation: useMutation({
      mutationFn: () => api<Conversation>(`/api/workspaces/${ws}/conversations`, { method: "POST" }),
      onSuccess: () => invalidate(keys.conversations(ws)),
    }),
    renameConversation: useMutation({
      mutationFn: ({ id, title }: { id: string; title: string }) =>
        api<Conversation>(`/api/workspaces/${ws}/conversations/${id}`, { method: "PATCH", json: { title } }),
      onSuccess: () => invalidate(keys.conversations(ws)),
    }),
    deleteConversation: useMutation({
      mutationFn: (id: string) => api(`/api/workspaces/${ws}/conversations/${id}`, { method: "DELETE" }),
      onSuccess: () => invalidate(keys.conversations(ws)),
    }),
    share: useMutation({
      mutationFn: (id: string) =>
        api<{ share_token: string; url: string }>(`/api/workspaces/${ws}/conversations/${id}/share`, { method: "POST" }),
      onSuccess: () => invalidate(keys.conversations(ws)),
    }),
    unshare: useMutation({
      mutationFn: (id: string) => api(`/api/workspaces/${ws}/conversations/${id}/share`, { method: "DELETE" }),
      onSuccess: () => invalidate(keys.conversations(ws)),
    }),
    feedback: useMutation({
      mutationFn: ({ messageId, rating, comment }: { messageId: string; rating: 1 | -1; comment?: string | null }) =>
        api(`/api/workspaces/${ws}/messages/${messageId}/feedback`, { method: "PUT", json: { rating, comment } }),
    }),
    createCollection: useMutation({
      mutationFn: (body: { name: string; description?: string; color?: string }) =>
        api<Collection>(`/api/workspaces/${ws}/collections`, { method: "POST", json: body }),
      onSuccess: () => invalidate(keys.collections(ws)),
    }),
    deleteCollection: useMutation({
      mutationFn: (id: string) => api(`/api/workspaces/${ws}/collections/${id}`, { method: "DELETE" }),
      onSuccess: () => {
        invalidate(keys.collections(ws));
        invalidate(keys.documents(ws));
      },
    }),
    retryDocument: useMutation({
      mutationFn: (id: string) => api<DocumentItem>(`/api/workspaces/${ws}/documents/${id}/retry`, { method: "POST" }),
      onSuccess: () => invalidate(keys.documents(ws)),
    }),
    reingestDocument: useMutation({
      mutationFn: (id: string) => api<DocumentItem>(`/api/workspaces/${ws}/documents/${id}/reingest`, { method: "POST" }),
      onSuccess: () => invalidate(keys.documents(ws)),
    }),
    deleteDocument: useMutation({
      mutationFn: (id: string) => api(`/api/workspaces/${ws}/documents/${id}`, { method: "DELETE" }),
      onSuccess: () => {
        invalidate(keys.documents(ws));
        invalidate(keys.collections(ws));
      },
    }),
    addMember: useMutation({
      mutationFn: (body: { email: string; role: Role }) =>
        api<Member>(`/api/workspaces/${ws}/members`, { method: "POST", json: body }),
      onSuccess: () => invalidate(keys.members(ws)),
    }),
    changeRole: useMutation({
      mutationFn: ({ userId, role }: { userId: string; role: Role }) =>
        api<Member>(`/api/workspaces/${ws}/members/${userId}`, { method: "PATCH", json: { role } }),
      onSuccess: () => invalidate(keys.members(ws)),
    }),
    removeMember: useMutation({
      mutationFn: (userId: string) => api(`/api/workspaces/${ws}/members/${userId}`, { method: "DELETE" }),
      onSuccess: () => invalidate(keys.members(ws)),
    }),
  };
}
