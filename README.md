# Team Task Tracker API & Frontend Dashboard

A production-grade, multi-container Web Application and REST API built for managing tasks within teams. This repository implements JWT authentication (with secure refresh token rotation), hierarchical Role-Based Access Control (RBAC) middleware, Redis caching, real-time WebSocket state synchronization, and a custom MySQL query dashboard.

---

## 🚀 Quick Start (Docker Compose)

If you have Docker installed, simply run:
```bash
docker compose up --build
```

---

## 💻 Running Locally (Without Docker)

If you do not have Docker on your system, you can easily run the application services manually on your host machine.

### Prerequisites
1. **Node.js**: Version 18 or higher.
2. **MySQL Server**: Installed and running locally (default port `3306`).
3. **Redis Server** *(Optional)*: If Redis is not running, the application will automatically fall back to direct MySQL queries with zero delay.

### Step-by-Step Installation

#### 1. Setup the Backend Environment
Open a terminal in the project root and navigate to the backend directory:
```bash
cd backend
```
- Install dependencies:
  ```bash
  npm install
  ```
- Configure environment variables:
  Open `backend/.env` and replace `your_mysql_password` with your local MySQL server password:
  ```env
  DATABASE_URL="mysql://root:your_mysql_password@localhost:3306/task_tracker"
  ```

#### 2. Push Database Schema
Generate the Prisma Client and automatically create the tables inside your local MySQL instance:
```bash
npx prisma db push
```
*(This command will automatically create the `task_tracker` database and all required tables based on our schema definitions).*

#### 3. Start the Backend API
Start the development server (runs on `http://localhost:5000`):
```bash
npm run dev
```

#### 4. Start the Frontend Dashboard
Open a new terminal window, navigate to the frontend directory, install packages, and start Vite (runs on `http://localhost:5173`):
```bash
cd frontend
npm install
npm run dev
```

---

### Exposed Ports & Services
- **React Frontend Dashboard**: [http://localhost:5173](http://localhost:5173)
- **Node.js Express API**: [http://localhost:5000/api](http://localhost:5000/api)
- **WebSockets Endpoint**: `ws://localhost:5000/ws`

---

### 🔑 Seeded Login Credentials

When you run `npm run seed` inside the `backend` folder, the database is populated with the following test credentials:
- **Organization ID**: `1`
- **Admin User**: `admin@acme.com` (Password: `password123`)
- **Manager User**: `manager@acme.com` (Password: `password123`)
- **Member User**: `member@acme.com` (Password: `password123`)

---

## 🔒 Authentication & Role-Based Access Control (RBAC)

### JWT Token Rotation Flow
1. **Access Token**: Short-lived (15 minutes), passed via the `Authorization: Bearer <token>` header. Contains user info (`id`, `email`, `role`, `organizationId`).
2. **Refresh Token**: Long-lived (7 days), stored in an `httpOnly`, `secure` (in production) cookie.
3. **Rotation**: When the access token expires, the client calls `/api/auth/refresh`. The API validates the refresh token in the database, removes it, generates a brand new access token, issues a *new* rotated refresh token, and sets the new cookie. The old token is invalidated to prevent replay attacks.
4. **Logout**: Deletes the active refresh token from the database and clears the client's cookie.

### Hierarchy & Endpoint Security Matrix
Permissions are enforced at the Express Router level via modular middleware (`authenticate` and `authorize([...roles])`):

| Role | Access Permissions |
| :--- | :--- |
| **ADMIN** | Full rights. Manage users (onboard/view), projects, and tasks in their organization. |
| **MANAGER** | Manage projects and tasks, assign members; cannot onboard users. |
| **MEMBER** | Read tasks assigned to them; update **only** the `status` of their own tasks. |

---

## 🗄️ Database Design & Indexes

We use a relational MySQL schema configured via Prisma ORM:

```mermaid
erDiagram
    Organization ||--o{ User : contains
    Organization ||--o{ Project : owns
    User ||--o{ RefreshToken : issues
    User ||--o{ Task : assigned
    Project ||--o{ Task : contains

    User {
        int id PK
        string email UK
        string passwordHash
        string name
        enum role
        int organizationId FK
    }
    Organization {
        int id PK
        string name
    }
    Project {
        int id PK
        string name
        string description
        int organizationId FK
    }
    Task {
        int id PK
        string title
        string description
        enum priority
        enum status
        int assigneeId FK
        int projectId FK
        datetime dueDate
        datetime completedAt
    }
    RefreshToken {
        int id PK
        string token UK
        int userId FK
        datetime expiresAt
        boolean revoked
    }
```

### DB Design Decisions & Indexing Strategy
1. **Cascade Deletes**: Deleting an Organization automatically cascades and deletes all related Users, Projects, and RefreshTokens to preserve data integrity and prevent orphan records.
2. **Index Optimization**:
   - `INDEX [status]` on `Task`: Optimizes Kanban queries which slice tasks by current columns (`TODO`, `IN_PROGRESS`, etc.).
   - `INDEX [assigneeId]` on `Task`: Crucial for caching task lists scoped to individual users.
   - `INDEX [dueDate]` on `Task`: Speeds up overdue task lookups and pagination sort orders.
   - `INDEX [projectId]` on `Task`: Accelerates retrieval of tasks associated with single projects.

---

## ⚡ Redis Caching & Invalidation Policy

### Cache Format
Task queries matching a specific assignee are cached to avoid expensive database lookups on high-traffic boards:
- **Key Pattern**: `tasks:assignee:${assigneeId}:page:${page}:limit:${limit}:status:${status}:priority:${priority}`
- **TTL**: 5 minutes (300 seconds).

### Non-Blocking Invalidation Strategy
To prevent caching stale information, we hook into Task mutations (write-through eviction):
- **On Creation**: Evicts cache for the new assignee (`tasks:assignee:${assigneeId}:*`).
- **On Deletion**: Evicts cache for the assignee (`tasks:assignee:${assigneeId}:*`).
- **On Update**:
  - If the `assigneeId` is swapped: Evicts cache for **both** the previous assignee and the newly assigned member.
  - If any other field is updated: Evicts cache for the assignee.
- **Scanning**: Invalidation uses a non-blocking Redis `SCAN` command cursor loop rather than the blocking `KEYS` command, preserving Redis single-threaded performance.

---

## 📈 Aggregation & SQL Window Functions (Bonus)

To calculate productivity stats for managers and admins, the `/api/analytics/tasks` endpoint runs two raw SQL queries on MySQL:

1. **Efficiency Aggregation**: Calculates total assigned tasks, total completed tasks, overdue task counts, and the average completion time (in hours) grouped by user.
2. **Rank Window Function**: Partitions completed tasks by user and ranks them by completion speed (`completedAt` minus `createdAt`) to extract the top 5 fastest completions:
   ```sql
   SELECT taskId, taskTitle, assigneeId, durationHours, speedRank
   FROM (
     SELECT 
       t.id as taskId, t.title as taskTitle, t.assigneeId,
       TIMESTAMPDIFF(HOUR, t.createdAt, t.completedAt) as durationHours,
       RANK() OVER (PARTITION BY t.assigneeId ORDER BY TIMESTAMPDIFF(SECOND, t.createdAt, t.completedAt) ASC) as speedRank
     FROM Task t
     INNER JOIN User u ON t.assigneeId = u.id
     WHERE u.organizationId = ? AND t.status = 'DONE' AND t.completedAt IS NOT NULL
   ) sub
   WHERE sub.speedRank <= 5;
   ```

---

## 🔔 Real-time WebSockets Notifications

When a user's task status changes:
1. The backend triggers a status update and updates the database.
2. The WebSocket manager identifies if the `assigneeId` is currently connected via an active socket connection.
3. If connected, the manager pushes a live JSON payload to the user's browser.
4. The React dashboard displays a toast alert and automatically triggers an in-memory refresh of the task board.

---

---

## 🧪 Testing & CI/CD Pipeline

### Local Test Execution
We have configured a Jest test suite for the task state transitions. To run the tests locally:
```bash
cd backend
npm run test
```

### GitHub Actions CI/CD Configuration
A automated CI/CD pipeline is configured in `.github/workflows/ci-cd.yml`:
1. **Triggers**: On pushes and pull requests to the `main` or `master` branches.
2. **Environment**: Runs on `ubuntu-latest`.
3. **Database & Cache sidecars**: Automatically provisions active instances of **MySQL 8.0** and **Redis Alpine** inside the CI container, verifying connections before building.
4. **Backend Pipeline**:
   - Caches and installs packages.
   - Compiles Prisma DB models.
   - Transpiles the TypeScript codebase.
   - Runs Jest unit tests against the live sidecar instances.
5. **Frontend Pipeline**:
   - Caches and installs packages.
   - Runs type-checking verification (`npx tsc -b`).

---

## 🛠️ Given More Time: Future Enhancements

1. **Integration Test Coverage**: Expand `Supertest` suites to cover edge cases for JWT token rotation under active database transactions.
2. **Task Drag-and-Drop**: Integrate `@hello-pangea/dnd` for fluid visual Kanban state changes.
3. **Advanced WebSocket Rooms**: Scope socket subscriptions to Projects or Organizations so managers receive real-time notifications when any user updates a state.
4. **Third-party Integrations**: Set up automated email alerts on task blockers using SendGrid.
