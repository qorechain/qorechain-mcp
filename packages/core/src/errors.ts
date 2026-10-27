// SPDX-License-Identifier: Apache-2.0
//
// Stable error codes. Messages are written here, never copied from an
// upstream response.

export const ERROR_CODES = [
  "NOT_FOUND",
  "INVALID_INPUT",
  "UPSTREAM_UNAVAILABLE",
  "NOT_AVAILABLE_ON_CHAIN",
  "RATE_LIMITED",
  "UNAUTHORIZED",
  "INTERNAL_ERROR",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ToolErrorBody {
  code: ErrorCode;
  message: string;
  /** Extra structured fields (links, chain refusal codes). Never upstream text. */
  details?: Record<string, string | number | boolean>;
}

export class ToolError extends Error {
  readonly code: ErrorCode;
  readonly details?: Record<string, string | number | boolean>;

  constructor(code: ErrorCode, message: string, details?: Record<string, string | number | boolean>) {
    super(message);
    this.name = "ToolError";
    this.code = code;
    this.details = details;
  }

  toJSON(): ToolErrorBody {
    return this.details ? { code: this.code, message: this.message, details: this.details } : { code: this.code, message: this.message };
  }
}

export function isToolError(err: unknown): err is ToolError {
  return err instanceof ToolError;
}

/**
 * The public form of any thrown value. A ToolError keeps its own message;
 * anything else becomes a generic message so that no library or upstream text
 * reaches a client.
 */
export function toPublicError(err: unknown): ToolErrorBody {
  if (isToolError(err)) return err.toJSON();
  return { code: "INTERNAL_ERROR", message: "The request could not be completed." };
}
