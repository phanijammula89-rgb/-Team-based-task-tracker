import { Router, Response, NextFunction } from 'express';
import { z } from 'zod';
import { TaskStatus, Priority } from '@prisma/client';
import prisma from '../config/prisma';
import { getCache, setCache, invalidateCachePattern } from '../config/redis';
import { sendRealtimeNotification } from '../config/websocket';
import { AuthRequest, authenticate, authorize } from '../middlewares/auth';
import { ValidationError, NotFoundError, AuthorizationError } from '../utils/errors';

const router = Router();

// Helper to validate transitions
export const isValidTransition = (current: TaskStatus, next: TaskStatus): boolean => {
  if (current === next) return true;
  if (next === TaskStatus.BLOCKED) {
    // BLOCKED is reachable from any active state (TODO, IN_PROGRESS, IN_REVIEW)
    return current !== TaskStatus.DONE;
  }

  switch (current) {
    case TaskStatus.TODO:
      return next === TaskStatus.IN_PROGRESS;
    case TaskStatus.IN_PROGRESS:
      return next === TaskStatus.IN_REVIEW;
    case TaskStatus.IN_REVIEW:
      return next === TaskStatus.DONE;
    case TaskStatus.BLOCKED:
      // Return to working states
      return ([TaskStatus.TODO, TaskStatus.IN_PROGRESS, TaskStatus.IN_REVIEW] as TaskStatus[]).includes(next);
    case TaskStatus.DONE:
      return false; // DONE is final
    default:
      return false;
  }
};

// Zod schemas for input validation
const createTaskSchema = z.object({
  title: z.string().min(1, 'title is required'),
  description: z.string().optional(),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH']).default('LOW'),
  status: z.enum(['TODO', 'IN_PROGRESS', 'IN_REVIEW', 'DONE', 'BLOCKED']).default('TODO'),
  assigneeId: z.coerce.number().int('Invalid assignee ID').optional().nullable(),
  projectId: z.coerce.number().int('Invalid project ID').optional().nullable(),
  dueDate: z.string().refine((val) => {
    const date = new Date(val);
    return !isNaN(date.getTime()) && date > new Date();
  }, {
    message: 'due_date must be a future date'
  })
});

const updateTaskSchema = z.object({
  title: z.string().min(1).optional(),
  description: z.string().optional(),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional(),
  status: z.enum(['TODO', 'IN_PROGRESS', 'IN_REVIEW', 'DONE', 'BLOCKED']).optional(),
  assigneeId: z.coerce.number().int().optional().nullable(),
  projectId: z.coerce.number().int().optional().nullable(),
  dueDate: z.string().refine((val) => {
    const date = new Date(val);
    return !isNaN(date.getTime()) && date > new Date();
  }, {
    message: 'due_date must be a future date'
  }).optional()
});

router.use(authenticate);

// GET /api/tasks - List tasks (Filtered, Paginated, Cached per Assignee)
router.get('/', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const user = req.user!;
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 10;
    const skip = (page - 1) * limit;

    const statusFilter = req.query.status as TaskStatus | undefined;
    const priorityFilter = req.query.priority as Priority | undefined;

    // Enforce that MEMBERs can only view their own tasks
    let assigneeIdFilter: number | undefined = undefined;
    if (user.role === 'MEMBER') {
      assigneeIdFilter = user.id;
    } else if (req.query.assigneeId) {
      assigneeIdFilter = parseInt(req.query.assigneeId as string, 10);
      if (isNaN(assigneeIdFilter)) {
        throw new ValidationError('Invalid assigneeId');
      }
    }

    // Build Prisma query filters
    const whereClause: any = {
      project: {
        organizationId: user.organizationId
      }
    };

    if (statusFilter) whereClause.status = statusFilter;
    if (priorityFilter) whereClause.priority = priorityFilter;
    if (assigneeIdFilter) whereClause.assigneeId = assigneeIdFilter;

    // Caching Strategy: Cache query result when requesting tasks for a specific assignee
    let cacheKey = '';
    if (assigneeIdFilter) {
      cacheKey = `tasks:assignee:${assigneeIdFilter}:page:${page}:limit:${limit}:status:${statusFilter || 'all'}:priority:${priorityFilter || 'all'}`;
      const cached = await getCache(cacheKey);
      if (cached) {
        return res.json(JSON.parse(cached));
      }
    }

    const [tasks, total] = await prisma.$transaction([
      prisma.task.findMany({
        where: whereClause,
        include: {
          assignee: {
            select: { id: true, name: true, email: true, role: true }
          },
          project: {
            select: { id: true, name: true }
          }
        },
        skip,
        take: limit,
        orderBy: { dueDate: 'asc' }
      }),
      prisma.task.count({ where: whereClause })
    ]);

    const result = {
      tasks,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit)
      }
    };

    // Cache the result if applicable
    if (cacheKey) {
      await setCache(cacheKey, result, 300); // 5 min TTL
    }

    return res.json(result);
  } catch (error) {
    next(error);
  }
});

// GET /api/tasks/:id - Get single task
router.get('/:id', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const user = req.user!;
    const taskId = parseInt(req.params.id, 10);
    if (isNaN(taskId)) {
      throw new ValidationError('Invalid task ID');
    }
    const task = await prisma.task.findUnique({
      where: { id: taskId },
      include: {
        assignee: true,
        project: true
      }
    });

    if (!task) {
      throw new NotFoundError('Task not found');
    }

    // Verify task belongs to the user's organization
    const project = task.projectId ? await prisma.project.findUnique({ where: { id: task.projectId } }) : null;
    if (project && project.organizationId !== user.organizationId) {
      throw new AuthorizationError();
    }

    // MEMBER restriction
    if (user.role === 'MEMBER' && task.assigneeId !== user.id) {
      throw new AuthorizationError('You can only view tasks assigned to you');
    }

    return res.json(task);
  } catch (error) {
    next(error);
  }
});

// POST /api/tasks - Create Task (ADMIN/MANAGER)
router.post('/', authorize(['ADMIN', 'MANAGER']), async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const user = req.user!;
    const data = createTaskSchema.parse(req.body);

    // Validate assignee belongs to the same organization
    if (data.assigneeId) {
      const assignee = await prisma.user.findUnique({
        where: { id: data.assigneeId }
      });
      if (!assignee || assignee.organizationId !== user.organizationId) {
        throw new ValidationError('Assignee must belong to your organization');
      }
    }

    // Validate project belongs to the same organization
    let projectId = data.projectId;
    if (projectId) {
      const project = await prisma.project.findUnique({
        where: { id: projectId }
      });
      if (!project || project.organizationId !== user.organizationId) {
        throw new ValidationError('Project must belong to your organization');
      }
    } else {
      // Default fallback: find or create a default project for the organization to keep tasks grouped
      let defaultProject = await prisma.project.findFirst({
        where: { name: 'General Tasks', organizationId: user.organizationId }
      });
      if (!defaultProject) {
        defaultProject = await prisma.project.create({
          data: {
            name: 'General Tasks',
            description: 'Default project for general task tracking',
            organizationId: user.organizationId
          }
        });
      }
      projectId = defaultProject.id;
    }

    const task = await prisma.task.create({
      data: {
        title: data.title,
        description: data.description,
        priority: data.priority,
        status: data.status,
        assigneeId: data.assigneeId,
        projectId,
        dueDate: new Date(data.dueDate),
        completedAt: data.status === TaskStatus.DONE ? new Date() : null
      },
      include: {
        assignee: { select: { id: true, name: true } },
        project: { select: { id: true, name: true } }
      }
    });

    // Invalidate Cache for new assignee
    if (task.assigneeId) {
      await invalidateCachePattern(`tasks:assignee:${task.assigneeId}:*`);
    }

    return res.status(201).json(task);
  } catch (error) {
    next(error);
  }
});

// PATCH /api/tasks/:id - Update Task
router.patch('/:id', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const user = req.user!;
    const taskId = parseInt(req.params.id, 10);
    if (isNaN(taskId)) {
      throw new ValidationError('Invalid task ID');
    }
    const data = updateTaskSchema.parse(req.body);

    const task = await prisma.task.findUnique({
      where: { id: taskId },
      include: { project: true }
    });

    if (!task) {
      throw new NotFoundError('Task not found');
    }

    // Verify task organization boundary
    if (task.project && task.project.organizationId !== user.organizationId) {
      throw new AuthorizationError('You do not have access to this task');
    }

    // Role validation
    if (user.role === 'MEMBER') {
      // MEMBER can ONLY update tasks assigned to them
      if (task.assigneeId !== user.id) {
        throw new AuthorizationError('You can only update tasks assigned to you');
      }

      // MEMBER can ONLY update status
      const keys = Object.keys(req.body);
      const isOnlyStatusUpdate = keys.length === 1 && keys[0] === 'status';
      if (!isOnlyStatusUpdate) {
        throw new ValidationError('Members are only permitted to update task status');
      }
    }

    // Validate status transition
    if (data.status) {
      if (!isValidTransition(task.status, data.status)) {
        throw new ValidationError(`Invalid task status transition from ${task.status} to ${data.status}`);
      }
    }

    // Validate assignee belongs to organization
    if (data.assigneeId && data.assigneeId !== task.assigneeId) {
      const assignee = await prisma.user.findUnique({
        where: { id: data.assigneeId }
      });
      if (!assignee || assignee.organizationId !== user.organizationId) {
        throw new ValidationError('Assignee must belong to your organization');
      }
    }

    // Prepare update data
    const updateData: any = {};
    if (data.title !== undefined) updateData.title = data.title;
    if (data.description !== undefined) updateData.description = data.description;
    if (data.priority !== undefined) updateData.priority = data.priority;
    if (data.status !== undefined) {
      updateData.status = data.status;
      if (data.status === TaskStatus.DONE && task.status !== TaskStatus.DONE) {
        updateData.completedAt = new Date();
      } else if (data.status !== TaskStatus.DONE && task.status === TaskStatus.DONE) {
        updateData.completedAt = null;
      }
    }
    if (data.assigneeId !== undefined) updateData.assigneeId = data.assigneeId;
    if (data.projectId !== undefined) updateData.projectId = data.projectId;
    if (data.dueDate !== undefined) updateData.dueDate = new Date(data.dueDate);

    const updatedTask = await prisma.task.update({
      where: { id: task.id },
      data: updateData,
      include: {
        assignee: { select: { id: true, name: true, email: true } },
        project: { select: { id: true, name: true } }
      }
    });

    // Invalidate Cache for old assignee and new assignee
    if (task.assigneeId) {
      await invalidateCachePattern(`tasks:assignee:${task.assigneeId}:*`);
    }
    if (updatedTask.assigneeId && updatedTask.assigneeId !== task.assigneeId) {
      await invalidateCachePattern(`tasks:assignee:${updatedTask.assigneeId}:*`);
    }

    // Trigger Realtime WebSocket Notification if status changed
    if (data.status && updatedTask.assigneeId) {
      sendRealtimeNotification(updatedTask.assigneeId, {
        type: 'TASK_STATUS_UPDATED',
        taskId: updatedTask.id,
        title: updatedTask.title,
        status: updatedTask.status,
        previousStatus: task.status
      });
    }

    return res.json(updatedTask);
  } catch (error) {
    next(error);
  }
});

// DELETE /api/tasks/:id - Delete Task (ADMIN/MANAGER)
router.delete('/:id', authorize(['ADMIN', 'MANAGER']), async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const user = req.user!;
    const taskId = parseInt(req.params.id, 10);
    if (isNaN(taskId)) {
      throw new ValidationError('Invalid task ID');
    }
    const task = await prisma.task.findUnique({
      where: { id: taskId },
      include: { project: true }
    });

    if (!task) {
      throw new NotFoundError('Task not found');
    }

    // Verify task organization boundary
    if (task.project && task.project.organizationId !== user.organizationId) {
      throw new AuthorizationError('You do not have access to this task');
    }

    await prisma.task.delete({
      where: { id: task.id }
    });

    // Invalidate cache
    if (task.assigneeId) {
      await invalidateCachePattern(`tasks:assignee:${task.assigneeId}:*`);
    }

    return res.json({ message: 'Task deleted successfully' });
  } catch (error) {
    next(error);
  }
});

export default router;
