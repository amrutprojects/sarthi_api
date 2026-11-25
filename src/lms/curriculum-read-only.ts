import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.config';
import { HTTP_STATUS } from '../constants/api-response.constants';
import { AppError } from '../shared/errors/app-error';

export const LMS_CURRICULUM_READ_ONLY = 'LMS_CURRICULUM_READ_ONLY';

const READS = ['GET', 'HEAD', 'OPTIONS'];

/*
 * The Course, Module and Track Variant masters of this panel are a copy the LMS never reads (gap analysis 5.13). While
 * DYNAMIC_MODULES_ENABLED is on, the LMS is the only place a curriculum is changed: every write under these masters is
 * refused with 409 LMS_CURRICULUM_READ_ONLY. Reads keep working and nothing stored is touched. Off (default): no effect.
 * Mounted on the masters' routers (src/lms/index.ts), so a write route added to them later is covered too.
 */
export function curriculumReadOnly(req: Request, _res: Response, next: NextFunction): void {
  if (!env.DYNAMIC_MODULES_ENABLED || READS.includes(req.method)) return next();
  next(
    new AppError(
      HTTP_STATUS.CONFLICT,
      'Courses, modules and track variants are managed in the LMS. They can only be read here.',
      LMS_CURRICULUM_READ_ONLY,
    ),
  );
}
