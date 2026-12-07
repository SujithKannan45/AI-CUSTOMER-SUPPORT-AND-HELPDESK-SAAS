import type { NextFunction, Request, RequestHandler, Response } from 'express';
import multer from 'multer';

import { env } from '../../config/env.config.js';
import { AppError } from '../../core/errors/app-error.js';

/**
 * Shared multipart middleware for every upload surface (staff file library,
 * customer ticket attachments).
 *
 * The SAME policy is applied in both places — that is the point of this module:
 * memory-buffered parts (never a client-controlled disk path), a size cap from
 * the central env config (`FILE_UPLOAD_MAX_BYTES`, so client and server limits
 * cannot drift), a part-count cap, and one mapping from multer/busboy failures
 * to the central error pipeline:
 *
 * - `LIMIT_FILE_SIZE` → 413 naming the configured limit;
 * - `LIMIT_FILE_COUNT` / `LIMIT_UNEXPECTED_FILE` → 422 naming the field;
 * - a truncated/corrupt multipart body ("Unexpected end of form") → 422, because
 *   that is a malformed REQUEST, not a server fault.
 */
export interface MultipartUploadOptions {
  /** Form field carrying the file(s). */
  readonly field: string;
  /** Hard cap on the number of parts accepted in one request. */
  readonly maxFiles: number;
  /** Safe, user-facing message when more parts than `maxFiles` arrive. */
  readonly tooManyMessage: string;
}

function limitMessage(): string {
  return `File exceeds the ${Math.floor(env.FILE_UPLOAD_MAX_BYTES / (1024 * 1024))} MB upload limit`;
}

export function createMultipartUpload(options: MultipartUploadOptions): RequestHandler {
  const handler =
    options.maxFiles === 1
      ? multer({
          storage: multer.memoryStorage(),
          limits: { fileSize: env.FILE_UPLOAD_MAX_BYTES, files: 1 },
        }).single(options.field)
      : multer({
          storage: multer.memoryStorage(),
          limits: { fileSize: env.FILE_UPLOAD_MAX_BYTES, files: options.maxFiles },
        }).array(options.field, options.maxFiles);

  return (req: Request, res: Response, next: NextFunction): void => {
    handler(req, res, (error: unknown) => {
      if (error !== null && error !== undefined) {
        if (error instanceof multer.MulterError) {
          switch (error.code) {
            case 'LIMIT_FILE_SIZE':
              next(new AppError(limitMessage(), { statusCode: 413, code: 'FILE_TOO_LARGE' }));
              return;
            case 'LIMIT_FILE_COUNT':
            case 'LIMIT_UNEXPECTED_FILE':
              next(AppError.validation(options.tooManyMessage));
              return;
            default:
              next(AppError.validation(`File upload rejected (${error.code})`));
              return;
          }
        }
        if (error instanceof Error && error.message === 'Unexpected end of form') {
          next(AppError.validation('Malformed multipart body'));
          return;
        }
        next(error as Error);
        return;
      }
      next();
    });
  };
}
