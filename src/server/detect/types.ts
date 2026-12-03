/* The detector hub's shared shapes. A provider scores a passage of plain
 * text: an overall probability that it was machine-written, the same per
 * sentence, and, when the provider offers it, which model wrote it. */

export interface SentenceScore { text: string; ai: number }
export interface DetectResult {
  overall: number; // 0..1, probability the passage is AI-written
  sentences: SentenceScore[];
  attribution?: { model: string; p: number }[];
  raw?: unknown;
}

export interface ProviderInfo {
  id: string;
  name: string;
  kind: 'api' | 'local';
  /** The environment variable(s) that enable it. */
  env: string[];
  /** Whether the adapter was written against vendor docs that were read, or inferred. */
  verified: boolean;
  /** Where the passage goes when this provider scores it. */
  dataHandling: string;
  docs?: string;
  note?: string;
}

export interface Provider extends ProviderInfo {
  available(): boolean;
  score(text: string, options?: { signal?: AbortSignal }): Promise<DetectResult>;
}

export const clamp01 = (x: number) => Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0;
