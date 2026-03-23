import { createClient, type Client } from "@libsql/client";

let _client: Client | null = null;

export function getDb(): Client {
  if (!_client) {
    _client = createClient({
      url: process.env.TURSO_DATABASE_URL!,
      authToken: process.env.TURSO_AUTH_TOKEN,
    });
  }
  return _client;
}

// Tables are pre-created in Turso. No init needed at runtime.
// This keeps cold starts fast (avoids 6 CREATE TABLE queries).
export async function initDb(): Promise<void> {
  // no-op — tables already exist in Turso
}

export function generateId(): string {
  return crypto.randomUUID();
}

export function safeJsonParse(str: string | null | undefined, fallback: unknown = {}): unknown {
  if (!str) return fallback;
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

export interface ContentRow {
  id: string;
  type: string;
  style: string;
  data: unknown;
  status: string;
  auto_approve: boolean;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export function parseContentRow(row: Record<string, unknown>): ContentRow {
  return {
    id: row.id as string,
    type: row.type as string,
    style: (row.style as string) || "",
    data: safeJsonParse(row.data as string, {}),
    status: row.status as string,
    auto_approve: Boolean(row.auto_approve),
    error_message: (row.error_message as string) || null,
    created_at: row.created_at as string,
    updated_at: row.updated_at as string,
  };
}
