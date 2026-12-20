import type { GeoPoint } from './geo';
import type { ChatClientContext } from './planning';

export type ChatRole = 'user' | 'assistant';

export interface ChatSession {
  id: string;
  title: string;
  locale: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  sessionId: string;
  role: ChatRole;
  content: string;
  /** Where the user was when they asked. Null for assistant turns and location-less queries. */
  location: GeoPoint | null;
  /**
   * Free-form envelope reserved for Phase 2+ agent output
   * (evidence, sources, map layers, confidence).
   */
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface CreateSessionRequest {
  title?: string;
  locale?: string;
}

export interface SendMessageRequest {
  sessionId: string;
  content: string;
  location?: GeoPoint;
  /** The language the app is shown in now. A conversation keeps going when it changes. */
  locale?: string;
  context?: ChatClientContext;
}

/** A user turn plus the reply it produced, returned together so the UI stays in sync. */
export interface SendMessageResponse {
  userMessage: ChatMessage;
  assistantMessage: ChatMessage;
}
