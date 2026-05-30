import { Request, Response, NextFunction } from 'express';
import { AppError } from '../utils/errors';
import { ZodError } from 'zod';

export const errorHandler = (
  err: any,
  req: Request,
  res: Response,
  next: NextFunction
) => {
  // Check if Zod error
  if (err instanceof ZodError) {
    const message = err.errors.map((e) => `${e.path.join('.')}: ${e.message}`).join('; ');
    return res.status(400).json({
      status: 400,
      code: 'VALIDATION_ERROR',
      message
    });
  }

  // Check if custom AppError
  if (err instanceof AppError) {
    return res.status(err.status).json({
      status: err.status,
      code: err.code,
      message: err.message
    });
  }

  // Check if Prisma error
  if (err.code && typeof err.code === 'string' && err.code.startsWith('P')) {
    if (err.code === 'P2002') {
      return res.status(409).json({
        status: 409,
        code: 'CONFLICT',
        message: 'A record with this unique value already exists.'
      });
    }
    if (err.code === 'P2025') {
      return res.status(404).json({
        status: 404,
        code: 'NOT_FOUND',
        message: 'The requested record was not found or has been deleted.'
      });
    }
  }

  // Default server error fallback
  console.error('Unhandled Server Error:', err);
  return res.status(500).json({
    status: 500,
    code: 'INTERNAL_SERVER_ERROR',
    message: process.env.NODE_ENV === 'production' ? 'An unexpected error occurred' : err.message
  });
};
