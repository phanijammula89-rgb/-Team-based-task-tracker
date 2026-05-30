import { TaskStatus } from '@prisma/client';
import { isValidTransition } from './tasks';

describe('Task State Machine - isValidTransition helper (Flexible Transitions)', () => {
  test('should allow any transition between any two states', () => {
    const statuses = Object.values(TaskStatus);
    for (const current of statuses) {
      for (const next of statuses) {
        expect(isValidTransition(current, next)).toBe(true);
      }
    }
  });
});
