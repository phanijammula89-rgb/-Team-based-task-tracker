import { TaskStatus } from '@prisma/client';
import { isValidTransition } from './tasks';

describe('Task State Machine - isValidTransition helper', () => {
  test('should allow self transitions (no status change)', () => {
    expect(isValidTransition(TaskStatus.TODO, TaskStatus.TODO)).toBe(true);
    expect(isValidTransition(TaskStatus.IN_PROGRESS, TaskStatus.IN_PROGRESS)).toBe(true);
    expect(isValidTransition(TaskStatus.IN_REVIEW, TaskStatus.IN_REVIEW)).toBe(true);
    expect(isValidTransition(TaskStatus.DONE, TaskStatus.DONE)).toBe(true);
    expect(isValidTransition(TaskStatus.BLOCKED, TaskStatus.BLOCKED)).toBe(true);
  });

  test('should follow standard flow progression', () => {
    // TODO -> IN_PROGRESS (allowed)
    expect(isValidTransition(TaskStatus.TODO, TaskStatus.IN_PROGRESS)).toBe(true);
    // IN_PROGRESS -> IN_REVIEW (allowed)
    expect(isValidTransition(TaskStatus.IN_PROGRESS, TaskStatus.IN_REVIEW)).toBe(true);
    // IN_REVIEW -> DONE (allowed)
    expect(isValidTransition(TaskStatus.IN_REVIEW, TaskStatus.DONE)).toBe(true);
  });

  test('should block illegal skips in standard progression', () => {
    // Skip to Done directly (not allowed)
    expect(isValidTransition(TaskStatus.TODO, TaskStatus.DONE)).toBe(false);
    expect(isValidTransition(TaskStatus.IN_PROGRESS, TaskStatus.DONE)).toBe(false);
    // Skip backwards (not allowed through standard path)
    expect(isValidTransition(TaskStatus.IN_PROGRESS, TaskStatus.TODO)).toBe(false);
    expect(isValidTransition(TaskStatus.IN_REVIEW, TaskStatus.IN_PROGRESS)).toBe(false);
  });

  test('should handle BLOCKED state transitions correctly', () => {
    // Any active state can move to BLOCKED
    expect(isValidTransition(TaskStatus.TODO, TaskStatus.BLOCKED)).toBe(true);
    expect(isValidTransition(TaskStatus.IN_PROGRESS, TaskStatus.BLOCKED)).toBe(true);
    expect(isValidTransition(TaskStatus.IN_REVIEW, TaskStatus.BLOCKED)).toBe(true);

    // Completed tasks (DONE) cannot be blocked
    expect(isValidTransition(TaskStatus.DONE, TaskStatus.BLOCKED)).toBe(false);

    // BLOCKED tasks can reset to TODO, IN_PROGRESS, or IN_REVIEW
    expect(isValidTransition(TaskStatus.BLOCKED, TaskStatus.TODO)).toBe(true);
    expect(isValidTransition(TaskStatus.BLOCKED, TaskStatus.IN_PROGRESS)).toBe(true);
    expect(isValidTransition(TaskStatus.BLOCKED, TaskStatus.IN_REVIEW)).toBe(true);

    // BLOCKED tasks cannot go straight to DONE
    expect(isValidTransition(TaskStatus.BLOCKED, TaskStatus.DONE)).toBe(false);
  });

  test('should not allow transitions out of DONE (final state)', () => {
    expect(isValidTransition(TaskStatus.DONE, TaskStatus.TODO)).toBe(false);
    expect(isValidTransition(TaskStatus.DONE, TaskStatus.IN_PROGRESS)).toBe(false);
    expect(isValidTransition(TaskStatus.DONE, TaskStatus.IN_REVIEW)).toBe(false);
    expect(isValidTransition(TaskStatus.DONE, TaskStatus.BLOCKED)).toBe(false);
  });
});
