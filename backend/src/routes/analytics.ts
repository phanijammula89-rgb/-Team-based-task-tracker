import { Router, Response, NextFunction } from 'express';
import prisma from '../config/prisma';
import { AuthRequest, authenticate, authorize } from '../middlewares/auth';

const router = Router();

router.use(authenticate);
router.use(authorize(['ADMIN', 'MANAGER']));

// GET /api/analytics/tasks
router.get('/tasks', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const orgId = req.user!.organizationId;

    // Query 1: Aggregation for overdue count and average completion time per user
    // We calculate completion time in hours
    const userStats = await prisma.$queryRaw<any[]>`
      SELECT 
        u.id as userId,
        u.name as userName,
        u.email as userEmail,
        u.role as userRole,
        COUNT(CASE WHEN t.status != 'DONE' AND t.dueDate < NOW() THEN 1 END) as overdueCount,
        ROUND(AVG(CASE WHEN t.status = 'DONE' AND t.completedAt IS NOT NULL THEN TIMESTAMPDIFF(HOUR, t.createdAt, t.completedAt) END), 1) as avgCompletionTimeHours,
        COUNT(t.id) as totalTasksAssigned,
        COUNT(CASE WHEN t.status = 'DONE' THEN 1 END) as completedTasksCount
      FROM User u
      LEFT JOIN Task t ON u.id = t.assigneeId
      WHERE u.organizationId = ${orgId}
      GROUP BY u.id, u.name, u.email, u.role
      ORDER BY overdueCount DESC, userName ASC
    `;

    // Query 2: SQL Window Function to rank tasks by speed of completion (fastest first) within each user
    const speedRankings = await prisma.$queryRaw<any[]>`
      SELECT 
        sub.taskId,
        sub.taskTitle,
        sub.assigneeId,
        sub.assigneeName,
        sub.durationHours,
        sub.speedRank
      FROM (
        SELECT 
          t.id as taskId,
          t.title as taskTitle,
          t.assigneeId,
          u.name as assigneeName,
          TIMESTAMPDIFF(HOUR, t.createdAt, t.completedAt) as durationHours,
          RANK() OVER (PARTITION BY t.assigneeId ORDER BY TIMESTAMPDIFF(SECOND, t.createdAt, t.completedAt) ASC) as speedRank
        FROM Task t
        INNER JOIN User u ON t.assigneeId = u.id
        WHERE u.organizationId = ${orgId} AND t.status = 'DONE' AND t.completedAt IS NOT NULL
      ) sub
      WHERE sub.speedRank <= 5
      ORDER BY sub.assigneeId, sub.speedRank
    `;

    // Format results to return nice camelCase properties
    const formattedStats = userStats.map(stat => ({
      userId: stat.userId,
      userName: stat.userName,
      userEmail: stat.userEmail,
      userRole: stat.userRole,
      overdueCount: Number(stat.overdueCount || 0),
      avgCompletionTimeHours: stat.avgCompletionTimeHours !== null ? Number(stat.avgCompletionTimeHours) : null,
      totalTasksAssigned: Number(stat.totalTasksAssigned || 0),
      completedTasksCount: Number(stat.completedTasksCount || 0)
    }));

    const formattedRankings = speedRankings.map(rank => ({
      taskId: rank.taskId,
      taskTitle: rank.taskTitle,
      assigneeId: rank.assigneeId,
      assigneeName: rank.assigneeName,
      durationHours: Number(rank.durationHours || 0),
      speedRank: Number(rank.speedRank || 0)
    }));

    return res.json({
      overview: formattedStats,
      fastestTasksRanked: formattedRankings
    });
  } catch (error) {
    next(error);
  }
});

export default router;
