import { ZodError, type ZodTypeAny, type z } from 'zod';

import { HttpError } from './httpError';

/**
 * Parses untrusted input with a Zod schema and converts failures into a
 * 400 response, so route handlers only ever see valid, fully typed data.
 */
export function parseOrThrow<S extends ZodTypeAny>(schema: S, input: unknown): z.infer<S> {
  try {
    return schema.parse(input) as z.infer<S>;
  } catch (error) {
    if (error instanceof ZodError) {
      throw HttpError.badRequest(
        'Request validation failed',
        error.issues.map((issue) => ({
          path: issue.path.join('.') || '(root)',
          message: issue.message,
        })),
      );
    }
    throw error;
  }
}
