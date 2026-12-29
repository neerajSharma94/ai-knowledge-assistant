export type Role = "owner" | "member";
export type DocumentStatus = "queued" | "processing" | "ready" | "failed";
export type MessageStatus = "streaming" | "complete" | "refused" | "error";

export interface User {
  id: string;
  email: string;
  name: string;
}

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  role: Role;
  created_at: string;
}

export interface Me {
  user: User;
  workspaces: Workspace[];
}

export interface Meta {
  app_name: string;
  demo_mode: boolean;
  answer_model: string;
  fast_model: string;
  models: string[];
  embedding_model: string;
  rerank_enabled: boolean;
  max_upload_mb: number;
}

export interface Member {
  user_id: string;
  email: string;
  name: string;
  role: Role;
  joined_at: string;
}

export interface Collection {
  id: string;
  name: string;
  description: string;
  color: string;
  created_at: string;
  document_count: number;
}

export interface DocumentItem {
  id: string;
  collection_id: string;
  title: string;
  source_type: "upload" | "url";
  filename: string | null;
  source_url: string | null;
  mime_type: string;
  size_bytes: number;
  status: DocumentStatus;
  stage: string;
  progress: number;
  attempts: number;
  error: string | null;
  chunk_count: number;
  page_count: number | null;
  token_count: number;
  created_at: string;
  updated_at: string;
  processed_at: string | null;
  uploaded_by: string | null;
}

export interface DocumentDetail extends DocumentItem {
  content_text: string | null;
}

export interface Chunk {
  id: string;
  ord: number;
  text: string;
  heading_path: string;
  page_start: number | null;
  page_end: number | null;
  char_start: number;
  char_end: number;
  token_count: number;
}

export interface UploadResult {
  document: DocumentItem;
  duplicate: boolean;
}

export interface Citation {
  n: number;
  chunk_id: string;
  document_id: string;
  document_title: string;
  collection_name: string;
  heading_path: string;
  page: number | null;
  cited_text: string;
  start: number;
  end: number;
}

export interface ToolStep {
  id: string;
  name: string;
  input: Record<string, unknown>;
  status: "running" | "done" | "error";
  summary?: string;
  duration_ms?: number;
  passages?: { chunk_id: string; title: string; document_id: string }[];
}

export interface RetrievedPassage {
  chunk_id: string;
  document_id: string;
  document_title: string;
  collection_name: string;
  heading_path: string;
  snippet: string;
  ord: number;
  page_start: number | null;
  char_start: number;
  char_end: number;
  vector_rank: number | null;
  vector_similarity: number | null;
  fts_rank: number | null;
  fts_score: number | null;
  rrf_score: number;
  rerank_score: number | null;
}

export interface RetrievalInfo {
  query: string;
  confident: boolean;
  best_similarity: number | null;
  best_rerank: number | null;
  timings_ms: Record<string, number>;
  passages: RetrievedPassage[];
}

export interface Feedback {
  rating: 1 | -1;
  comment: string | null;
}

export interface Message {
  id: string;
  conversation_id: string;
  role: "user" | "assistant";
  content: string;
  status: MessageStatus;
  reply_to_id: string | null;
  filters: Filters | null;
  rewritten_query: string | null;
  citations: Citation[];
  tool_steps: ToolStep[];
  retrieval: Partial<RetrievalInfo>;
  suggestions: string[];
  model: string | null;
  is_mock: boolean;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  cost_usd?: string;
  latency_ms: number | null;
  error: string | null;
  created_at: string | null;
  feedback?: Feedback | null;
}

export interface Conversation {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  share_token: string | null;
  message_count: number;
}

export interface ConversationDetail extends Conversation {
  messages: Message[];
}

export interface Filters {
  collection_ids?: string[];
  document_ids?: string[];
  date_from?: string;
  date_to?: string;
}

export interface SharedConversation {
  title: string;
  shared_at: string | null;
  workspace_name: string;
  messages: Message[];
}

export interface UsageTotals {
  cost_usd: string;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  llm_calls: number;
  answers: number;
  refusals: number;
  avg_latency_ms: number | null;
  thumbs_up: number;
  thumbs_down: number;
  cache_hit_rate: number | null;
}

export interface UsageGroup {
  key: string;
  cost_usd: string;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  calls: number;
}

export interface Usage {
  days: number;
  totals: UsageTotals;
  daily: { date: string; cost_usd: string; input_tokens: number; output_tokens: number; calls: number }[];
  by_model: UsageGroup[];
  by_kind: UsageGroup[];
  by_user: { name: string; email: string; cost_usd: string; answers: number }[];
  recent: {
    message_id: string;
    conversation_id: string;
    conversation_title: string;
    user: string;
    model: string | null;
    status: MessageStatus;
    input_tokens: number;
    output_tokens: number;
    cache_read_tokens: number;
    cost_usd: string;
    latency_ms: number | null;
    tool_calls: number;
    created_at: string;
  }[];
  feedback: {
    message_id: string;
    conversation_title: string;
    user: string;
    rating: number;
    comment: string | null;
    created_at: string;
  }[];
}
