import { PrismaClient, Role, Priority, TaskStatus } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  console.log('Clearing existing data...');
  // Delete in order to satisfy foreign key constraints
  await prisma.refreshToken.deleteMany({});
  await prisma.task.deleteMany({});
  await prisma.project.deleteMany({});
  await prisma.user.deleteMany({});
  await prisma.organization.deleteMany({});

  console.log('Seeding organization...');
  const org = await prisma.organization.create({
    data: {
      name: 'Acme Corporation',
    },
  });
  console.log(`Created organization: ${org.name} (ID: ${org.id})`);

  console.log('Hashing passwords...');
  const passwordHash = await bcrypt.hash('password123', 10);

  console.log('Seeding users...');
  const admin = await prisma.user.create({
    data: {
      email: 'admin@acme.com',
      name: 'Alice Admin',
      passwordHash,
      role: Role.ADMIN,
      organizationId: org.id,
    },
  });

  const manager = await prisma.user.create({
    data: {
      email: 'manager@acme.com',
      name: 'Bob Manager',
      passwordHash,
      role: Role.MANAGER,
      organizationId: org.id,
    },
  });

  const member = await prisma.user.create({
    data: {
      email: 'member@acme.com',
      name: 'Charlie Member',
      passwordHash,
      role: Role.MEMBER,
      organizationId: org.id,
    },
  });

  console.log('Seeding projects...');
  const generalProject = await prisma.project.create({
    data: {
      name: 'General Tasks',
      description: 'Default project for general task tracking',
      organizationId: org.id,
    },
  });

  const alphaProject = await prisma.project.create({
    data: {
      name: 'Alpha Project',
      description: 'First client-facing delivery project',
      organizationId: org.id,
    },
  });

  console.log('Seeding tasks...');
  const dueDate = new Date();
  dueDate.setDate(dueDate.getDate() + 30); // 30 days from now

  await prisma.task.create({
    data: {
      title: 'Design Database Schema',
      description: 'Migrate primary keys to auto-incrementing integers for performance optimization.',
      priority: Priority.HIGH,
      status: TaskStatus.DONE,
      assigneeId: admin.id,
      projectId: alphaProject.id,
      dueDate: dueDate,
      completedAt: new Date(),
    },
  });

  await prisma.task.create({
    data: {
      title: 'Implement JWT Token Rotation',
      description: 'Add secure session storage and refresh token rotation middleware.',
      priority: Priority.HIGH,
      status: TaskStatus.IN_PROGRESS,
      assigneeId: manager.id,
      projectId: alphaProject.id,
      dueDate: dueDate,
    },
  });

  await prisma.task.create({
    data: {
      title: 'React Dashboard Styling',
      description: 'Apply glassmorphism effects and modern colors to the main dashboard page.',
      priority: Priority.MEDIUM,
      status: TaskStatus.TODO,
      assigneeId: member.id,
      projectId: alphaProject.id,
      dueDate: dueDate,
    },
  });

  await prisma.task.create({
    data: {
      title: 'Deploy to Staging Environment',
      description: 'Deploy the Docker Compose containers to staging server for testing.',
      priority: Priority.LOW,
      status: TaskStatus.TODO,
      assigneeId: member.id,
      projectId: generalProject.id,
      dueDate: dueDate,
    },
  });

  console.log('Database seeded successfully!');
  console.log('\n--- Login Credentials ---');
  console.log(`Organization ID: ${org.id}`);
  console.log(`Admin User:      admin@acme.com  (Password: password123)`);
  console.log(`Manager User:    manager@acme.com (Password: password123)`);
  console.log(`Member User:     member@acme.com  (Password: password123)`);
}

main()
  .catch((e) => {
    console.error('Error during seed execution:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
