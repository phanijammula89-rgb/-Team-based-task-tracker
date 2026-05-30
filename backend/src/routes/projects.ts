import { Router, Response, NextFunction } from 'express';
import { z } from 'zod';
import prisma from '../config/prisma';
import { AuthRequest, authenticate, authorize } from '../middlewares/auth';
import { ValidationError, NotFoundError } from '../utils/errors';

const router = Router();

const projectSchema = z.object({
  name: z.string().min(2, 'Name must be at least 2 characters'),
  description: z.string().optional()
});

router.use(authenticate);

// GET /api/projects - List projects in organization
router.get('/', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const orgId = req.user!.organizationId;
    const projects = await prisma.project.findMany({
      where: { organizationId: orgId },
      orderBy: { createdAt: 'desc' }
    });
    return res.json(projects);
  } catch (error) {
    next(error);
  }
});

// POST /api/projects - Create project (ADMIN or MANAGER)
router.post('/', authorize(['ADMIN', 'MANAGER']), async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const orgId = req.user!.organizationId;
    const { name, description } = projectSchema.parse(req.body);

    const project = await prisma.project.create({
      data: {
        name,
        description,
        organizationId: orgId
      }
    });

    return res.status(201).json(project);
  } catch (error) {
    next(error);
  }
});

export default router;
