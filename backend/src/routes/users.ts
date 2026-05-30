import { Router, Response, NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import prisma from '../config/prisma';
import { AuthRequest, authenticate, authorize } from '../middlewares/auth';
import { ValidationError, ConflictError } from '../utils/errors';

const router = Router();

const createUserSchema = z.object({
  email: z.string().email('Invalid email address'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
  name: z.string().min(2, 'Name must be at least 2 characters'),
  role: z.enum(['MANAGER', 'MEMBER']).default('MEMBER')
});

// Protect all routes here
router.use(authenticate);

// GET /api/users - List users in organization
router.get('/', authorize(['ADMIN', 'MANAGER']), async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const orgId = req.user!.organizationId;

    const users = await prisma.user.findMany({
      where: { organizationId: orgId },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        createdAt: true
      },
      orderBy: { name: 'asc' }
    });

    return res.json(users);
  } catch (error) {
    next(error);
  }
});

// POST /api/users - Create user in organization
router.post('/', authorize(['ADMIN']), async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const orgId = req.user!.organizationId;
    const data = createUserSchema.parse(req.body);

    const existingUser = await prisma.user.findUnique({
      where: { email: data.email }
    });

    if (existingUser) {
      throw new ConflictError('Email already registered');
    }

    const passwordHash = await bcrypt.hash(data.password, 10);

    const user = await prisma.user.create({
      data: {
        email: data.email,
        passwordHash,
        name: data.name,
        role: data.role,
        organizationId: orgId
      },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        organizationId: true,
        createdAt: true
      }
    });

    return res.status(201).json(user);
  } catch (error) {
    next(error);
  }
});

export default router;
