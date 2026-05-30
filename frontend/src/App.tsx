import React, { useState, useEffect, useRef } from 'react';
import { 
  LayoutDashboard, 
  Users, 
  BarChart3, 
  LogOut, 
  CheckCircle, 
  Clock, 
  AlertTriangle, 
  Play, 
  RefreshCw, 
  Plus, 
  X, 
  Calendar, 
  ShieldCheck, 
  FileText, 
  AlertCircle 
} from 'lucide-react';

interface User {
  id: number;
  email: string;
  name: string;
  role: 'ADMIN' | 'MANAGER' | 'MEMBER';
  organizationId: number;
}

interface Project {
  id: number;
  name: string;
  description?: string;
}

interface Task {
  id: number;
  title: string;
  description?: string;
  priority: 'LOW' | 'MEDIUM' | 'HIGH';
  status: 'TODO' | 'IN_PROGRESS' | 'IN_REVIEW' | 'DONE' | 'BLOCKED';
  assigneeId: number | null;
  assignee: { id: number; name: string; email: string } | null;
  projectId: number | null;
  project: { id: number; name: string } | null;
  dueDate: string;
  completedAt: string | null;
  createdAt: string;
}

interface AnalyticsStats {
  overview: Array<{
    userId: number;
    userName: string;
    userEmail: string;
    userRole: string;
    overdueCount: number;
    avgCompletionTimeHours: number | null;
    totalTasksAssigned: number;
    completedTasksCount: number;
  }>;
  fastestTasksRanked: Array<{
    taskId: number;
    taskTitle: string;
    assigneeId: number;
    assigneeName: string;
    durationHours: number;
    speedRank: number;
  }>;
}

const API_BASE = 'http://localhost:5000/api';
const WS_BASE = 'ws://localhost:5000/ws';

export default function App() {
  // Auth state
  const [token, setToken] = useState<string | null>(localStorage.getItem('accessToken'));
  const [currentUser, setCurrentUser] = useState<User | null>(
    localStorage.getItem('currentUser') ? JSON.parse(localStorage.getItem('currentUser')!) : null
  );
  const [isLogin, setIsLogin] = useState(true);

  // Auth form fields
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authName, setAuthName] = useState('');
  const [authRole, setAuthRole] = useState<'ADMIN' | 'MANAGER' | 'MEMBER'>('MEMBER');
  const [authOrgName, setAuthOrgName] = useState('');
  const [authOrgId, setAuthOrgId] = useState('');

  // Dashboard state
  const [currentView, setCurrentView] = useState<'board' | 'members' | 'analytics'>('board');
  const [tasks, setTasks] = useState<Task[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [analyticsData, setAnalyticsData] = useState<AnalyticsStats | null>(null);

  // Filters and Pagination
  const [statusFilter, setStatusFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [assigneeFilter, setAssigneeFilter] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  // Modals and notifications
  const [selectedTask, setSelectedTask] = useState<Task | null>(null);
  const [showCreateTaskModal, setShowCreateTaskModal] = useState(false);
  const [showCreateUserModal, setShowCreateUserModal] = useState(false);
  const [showCreateProjectModal, setShowCreateProjectModal] = useState(false);
  
  const [toasts, setToasts] = useState<Array<{ id: string; title: string; message: string }>>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Task creation fields
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskDesc, setNewTaskDesc] = useState('');
  const [newTaskPriority, setNewTaskPriority] = useState<'LOW' | 'MEDIUM' | 'HIGH'>('LOW');
  const [newTaskAssignee, setNewTaskAssignee] = useState('');
  const [newTaskProject, setNewTaskProject] = useState('');
  const [newTaskDueDate, setNewTaskDueDate] = useState('');

  // User creation fields
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserName, setNewUserName] = useState('');
  const [newUserRole, setNewUserRole] = useState<'MANAGER' | 'MEMBER'>('MEMBER');

  // Project creation fields
  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectDesc, setNewProjectDesc] = useState('');

  const wsRef = useRef<WebSocket | null>(null);

  // API Call Interceptor with Auto-Refresh Rotation
  const apiCall = async (endpoint: string, options: RequestInit = {}): Promise<Response> => {
    let headers = {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    } as any;

    const currentToken = localStorage.getItem('accessToken');
    if (currentToken) {
      headers['Authorization'] = `Bearer ${currentToken}`;
    }

    let res = await fetch(`${API_BASE}${endpoint}`, {
      ...options,
      headers,
    });

    // Check for token expiration (401)
    if (
      res.status === 401 &&
      endpoint !== '/auth/login' &&
      endpoint !== '/auth/register' &&
      endpoint !== '/auth/refresh'
    ) {
      try {
        const refreshRes = await fetch(`${API_BASE}/auth/refresh`, { method: 'POST' });
        if (refreshRes.ok) {
          const data = await refreshRes.json();
          const newToken = data.accessToken;
          
          localStorage.setItem('accessToken', newToken);
          setToken(newToken);

          // Retry the request with the new token
          headers['Authorization'] = `Bearer ${newToken}`;
          res = await fetch(`${API_BASE}${endpoint}`, {
            ...options,
            headers,
          });
        } else {
          handleLogout();
        }
      } catch (err) {
        handleLogout();
      }
    }

    return res;
  };

  const addToast = (title: string, message: string) => {
    const id = Math.random().toString(36).substr(2, 9);
    setToasts((prev) => [...prev, { id, title, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5000);
  };

  // WebSockets setup
  useEffect(() => {
    if (!token) {
      if (wsRef.current) {
        wsRef.current.close();
      }
      return;
    }

    const wsUrl = `${WS_BASE}?token=${token}`;
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      console.log('WebSocket connected');
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data.type === 'TASK_STATUS_UPDATED') {
          addToast(
            'Task Status Updated',
            `"${data.title}" was moved from ${data.previousStatus} to ${data.status}`
          );
          // Reload task board
          fetchTasks();
        }
      } catch (e) {
        console.error('Error parsing WebSocket message', e);
      }
    };

    ws.onclose = () => {
      console.log('WebSocket disconnected');
    };

    return () => {
      ws.close();
    };
  }, [token]);

  // Fetch tasks
  const fetchTasks = async () => {
    try {
      const queryParams = new URLSearchParams({
        page: currentPage.toString(),
        limit: '10',
        status: statusFilter,
        priority: priorityFilter,
        assigneeId: assigneeFilter
      });

      const res = await apiCall(`/tasks?${queryParams.toString()}`);
      if (res.ok) {
        const data = await res.json();
        setTasks(data.tasks);
        setTotalPages(data.pagination.pages || 1);
      }
    } catch (e) {
      console.error('Fetch tasks failed', e);
    }
  };

  // Fetch users (ADMIN/MANAGER)
  const fetchUsers = async () => {
    if (!currentUser || currentUser.role === 'MEMBER') return;
    try {
      const res = await apiCall('/users');
      if (res.ok) {
        const data = await res.json();
        setUsers(data);
      }
    } catch (e) {
      console.error('Fetch users failed', e);
    }
  };

  // Fetch projects
  const fetchProjects = async () => {
    if (!token) return;
    try {
      const res = await apiCall('/projects');
      if (res.ok) {
        const data = await res.json();
        setProjects(data);
      }
    } catch (e) {
      console.error('Fetch projects failed', e);
    }
  };

  // Fetch analytics
  const fetchAnalytics = async () => {
    if (!currentUser || currentUser.role === 'MEMBER') return;
    try {
      const res = await apiCall('/analytics/tasks');
      if (res.ok) {
        const data = await res.json();
        setAnalyticsData(data);
      }
    } catch (e) {
      console.error('Fetch analytics failed', e);
    }
  };

  // Trigger fetches on filter/view changes
  useEffect(() => {
    if (token) {
      fetchTasks();
    }
  }, [token, statusFilter, priorityFilter, assigneeFilter, currentPage]);

  useEffect(() => {
    if (token && currentUser) {
      fetchProjects();
      fetchUsers();
      if (currentView === 'analytics') {
        fetchAnalytics();
      }
    }
  }, [token, currentView, currentUser]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      const res = await fetch(`${API_BASE}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: authEmail, password: authPassword }),
      });

      const data = await res.json();
      if (res.ok) {
        localStorage.setItem('accessToken', data.accessToken);
        localStorage.setItem('currentUser', JSON.stringify(data.user));
        setToken(data.accessToken);
        setCurrentUser(data.user);
        setAuthEmail('');
        setAuthPassword('');
      } else {
        setErrorMsg(data.message || 'Login failed');
      }
    } catch (err) {
      setErrorMsg('Server connection failed');
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const payload: any = {
        email: authEmail,
        password: authPassword,
        name: authName,
        role: authRole,
      };

      if (authRole === 'ADMIN') {
        payload.orgName = authOrgName;
      } else {
        if (authOrgId) {
          const parsedId = Number(authOrgId);
          if (isNaN(parsedId)) {
            setErrorMsg('Organization ID must be a valid number');
            return;
          }
          payload.organizationId = parsedId;
        } else if (authOrgName) {
          payload.orgName = authOrgName;
        }
      }

      const res = await fetch(`${API_BASE}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (res.ok) {
        setSuccessMsg('Registration successful! Please login.');
        setIsLogin(true);
        setAuthName('');
        setAuthEmail('');
        setAuthPassword('');
        setAuthOrgName('');
        setAuthOrgId('');
      } else {
        setErrorMsg(data.message || 'Registration failed');
      }
    } catch (err) {
      setErrorMsg('Server connection failed');
    }
  };

  const handleLogout = async () => {
    try {
      await apiCall('/auth/logout', { method: 'POST' });
    } catch (e) {
      // Ignore error
    }
    localStorage.removeItem('accessToken');
    localStorage.removeItem('currentUser');
    setToken(null);
    setCurrentUser(null);
    setTasks([]);
    setUsers([]);
    setProjects([]);
    setAnalyticsData(null);
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      const res = await apiCall('/tasks', {
        method: 'POST',
        body: JSON.stringify({
          title: newTaskTitle,
          description: newTaskDesc,
          priority: newTaskPriority,
          assigneeId: newTaskAssignee ? Number(newTaskAssignee) : null,
          projectId: newTaskProject ? Number(newTaskProject) : null,
          dueDate: newTaskDueDate,
        }),
      });

      const data = await res.json();
      if (res.ok) {
        setShowCreateTaskModal(false);
        setNewTaskTitle('');
        setNewTaskDesc('');
        setNewTaskAssignee('');
        setNewTaskProject('');
        setNewTaskDueDate('');
        fetchTasks();
        addToast('Task Created', `"${data.title}" was created successfully.`);
      } else {
        setErrorMsg(data.message || 'Could not create task');
      }
    } catch (e) {
      setErrorMsg('Failed to submit task request');
    }
  };

  const handleUpdateTaskStatus = async (taskId: string, newStatus: Task['status']) => {
    setErrorMsg(null);
    try {
      const res = await apiCall(`/tasks/${taskId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: newStatus }),
      });

      const data = await res.json();
      if (res.ok) {
        fetchTasks();
        if (selectedTask && selectedTask.id === taskId) {
          setSelectedTask(data);
        }
        addToast('Task Updated', `Task status changed to ${newStatus}`);
      } else {
        setErrorMsg(data.message || 'Status transition failed');
        addToast('Action Failed', data.message || 'Could not update task status');
      }
    } catch (e) {
      setErrorMsg('Could not connect to update status');
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    if (!window.confirm('Are you sure you want to delete this task?')) return;
    try {
      const res = await apiCall(`/tasks/${taskId}`, { method: 'DELETE' });
      if (res.ok) {
        setSelectedTask(null);
        fetchTasks();
        addToast('Task Deleted', 'Task was successfully removed.');
      } else {
        const data = await res.json();
        addToast('Action Failed', data.message || 'Could not delete task');
      }
    } catch (e) {
      console.error('Delete task error', e);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      const res = await apiCall('/users', {
        method: 'POST',
        body: JSON.stringify({
          email: newUserEmail,
          password: newUserPassword,
          name: newUserName,
          role: newUserRole,
        }),
      });

      const data = await res.json();
      if (res.ok) {
        setShowCreateUserModal(false);
        setNewUserEmail('');
        setNewUserPassword('');
        setNewUserName('');
        fetchUsers();
        addToast('User Added', `${data.name} has been added to your team.`);
      } else {
        setErrorMsg(data.message || 'Failed to add user');
      }
    } catch (e) {
      setErrorMsg('Connection error during team update');
    }
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      const res = await apiCall('/projects', {
        method: 'POST',
        body: JSON.stringify({
          name: newProjectName,
          description: newProjectDesc,
        }),
      });

      const data = await res.json();
      if (res.ok) {
        setShowCreateProjectModal(false);
        setNewProjectName('');
        setNewProjectDesc('');
        fetchProjects();
        addToast('Project Created', `"${data.name}" project was created.`);
      } else {
        setErrorMsg(data.message || 'Failed to create project');
      }
    } catch (e) {
      setErrorMsg('Connection error during project creation');
    }
  };

  // Renders Authentication flow
  const renderAuth = () => {
    return (
      <div className="auth-container">
        <div className="auth-card">
          <div className="auth-header">
            <h1 className="auth-logo">TaskTracker</h1>
            <p className="auth-subtitle">
              {isLogin ? 'Sign in to access your dashboard' : 'Create an organization or team member account'}
            </p>
          </div>

          {errorMsg && (
            <div className="error-alert">
              <AlertCircle size={18} />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="success-alert">
              <span>{successMsg}</span>
            </div>
          )}

          <form onSubmit={isLogin ? handleLogin : handleRegister}>
            {!isLogin && (
              <div className="form-group">
                <label className="form-label">Full Name</label>
                <input
                  type="text"
                  required
                  className="form-input"
                  placeholder="John Doe"
                  value={authName}
                  onChange={(e) => setAuthName(e.target.value)}
                />
              </div>
            )}

            <div className="form-group">
              <label className="form-label">Email Address</label>
              <input
                type="email"
                required
                className="form-input"
                placeholder="you@example.com"
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
              />
            </div>

            <div className="form-group">
              <label className="form-label">Password</label>
              <input
                type="password"
                required
                className="form-input"
                placeholder="••••••••"
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
              />
            </div>

            {!isLogin && (
              <>
                <div className="form-group">
                  <label className="form-label">Account Role</label>
                  <select
                    className="form-select"
                    value={authRole}
                    onChange={(e) => setAuthRole(e.target.value as any)}
                  >
                    <option value="MEMBER">Team Member (MEMBER)</option>
                    <option value="MANAGER">Project Manager (MANAGER)</option>
                    <option value="ADMIN">Organization Administrator (ADMIN)</option>
                  </select>
                </div>

                {authRole === 'ADMIN' ? (
                  <div className="form-group">
                    <label className="form-label">Organization Name (Creates New Org)</label>
                    <input
                      type="text"
                      required
                      className="form-input"
                      placeholder="Acme Corp"
                      value={authOrgName}
                      onChange={(e) => setAuthOrgName(e.target.value)}
                    />
                  </div>
                ) : (
                  <div className="form-group" style={{ border: '1px solid rgba(255, 255, 255, 0.05)', padding: '12px', borderRadius: '8px' }}>
                    <p style={{ fontSize: '11px', color: 'var(--text-muted)', marginBottom: '8px' }}>
                      To register as a Manager/Member, you must join an existing Organization. Provide either the ID or Name below.
                    </p>
                    <div style={{ marginBottom: '8px' }}>
                      <label className="form-label" style={{ fontSize: '10px' }}>Organization ID (Number)</label>
                      <input
                        type="text"
                        className="form-input"
                        placeholder="e.g. 1"
                        value={authOrgId}
                        onChange={(e) => setAuthOrgId(e.target.value)}
                      />
                    </div>
                    <div style={{ textAlign: 'center', fontSize: '11px', color: 'var(--text-muted)', margin: '4px 0' }}>— OR —</div>
                    <div>
                      <label className="form-label" style={{ fontSize: '10px' }}>Organization Name (Creates & Joins New Org)</label>
                      <input
                        type="text"
                        className="form-input"
                        placeholder="Acme Corp"
                        value={authOrgName}
                        onChange={(e) => setAuthOrgName(e.target.value)}
                      />
                    </div>
                  </div>
                )}
              </>
            )}

            <button type="submit" className="btn btn-primary" style={{ marginTop: '10px' }}>
              {isLogin ? 'Sign In' : 'Create Account'}
            </button>
          </form>

          <div className="auth-toggle">
            {isLogin ? "Don't have an account?" : 'Already have an account?'}
            <button
              onClick={() => {
                setIsLogin(!isLogin);
                setErrorMsg(null);
                setSuccessMsg(null);
              }}
              className="auth-toggle-btn"
            >
              {isLogin ? 'Register now' : 'Login here'}
            </button>
          </div>
        </div>
      </div>
    );
  };

  // Sidebar Layout
  const renderSidebar = () => {
    return (
      <aside className="sidebar">
        <div className="sidebar-brand">
          <LayoutDashboard size={22} color="#818cf8" />
          <span>TaskTracker</span>
        </div>

        {currentUser && (
          <div className="sidebar-user">
            <div className="user-name">{currentUser.name}</div>
            <div style={{ fontSize: '11px', color: 'var(--text-muted)', textOverflow: 'ellipsis', overflow: 'hidden' }}>
              {currentUser.email}
            </div>
            <div className={`user-role-badge role-${currentUser.role.toLowerCase()}`}>
              {currentUser.role}
            </div>
            <div style={{ fontSize: '9px', color: 'var(--text-muted)', marginTop: '6px' }}>
              Org ID: {currentUser.organizationId}
            </div>
          </div>
        )}

        <ul className="sidebar-menu">
          <li>
            <button
              onClick={() => setCurrentView('board')}
              className={`menu-item ${currentView === 'board' ? 'active' : ''}`}
            >
              <LayoutDashboard size={18} />
              <span>Kanban Board</span>
            </button>
          </li>
          
          {currentUser && currentUser.role === 'ADMIN' && (
            <li>
              <button
                onClick={() => setCurrentView('members')}
                className={`menu-item ${currentView === 'members' ? 'active' : ''}`}
              >
                <Users size={18} />
                <span>Onboard Team</span>
              </button>
            </li>
          )}

          {currentUser && (currentUser.role === 'ADMIN' || currentUser.role === 'MANAGER') && (
            <li>
              <button
                onClick={() => setCurrentView('analytics')}
                className={`menu-item ${currentView === 'analytics' ? 'active' : ''}`}
              >
                <BarChart3 size={18} />
                <span>Analytics Stats</span>
              </button>
            </li>
          )}
        </ul>

        <div className="sidebar-footer">
          <button onClick={handleLogout} className="menu-item" style={{ color: '#ef4444' }}>
            <LogOut size={18} />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>
    );
  };

  // Kanban Board Render
  const renderBoard = () => {
    const columns: Array<{ id: Task['status']; label: string; color: string }> = [
      { id: 'TODO', label: 'To Do', color: 'rgba(255, 255, 255, 0.4)' },
      { id: 'IN_PROGRESS', label: 'In Progress', color: 'var(--primary)' },
      { id: 'IN_REVIEW', label: 'In Review', color: 'var(--info)' },
      { id: 'DONE', label: 'Done', color: 'var(--success)' },
      { id: 'BLOCKED', label: 'Blocked', color: 'var(--danger)' },
    ];

    const getTasksByStatus = (status: Task['status']) => {
      return tasks.filter((t) => t.status === status);
    };

    const isOverdue = (dateStr: string) => {
      return new Date(dateStr) < new Date();
    };

    return (
      <div>
        <div className="dashboard-header">
          <div className="header-title">
            <h2>Kanban Board</h2>
            <p>Manage and track team workflow status transitions</p>
          </div>
          <div className="header-actions">
            {currentUser && (currentUser.role === 'ADMIN' || currentUser.role === 'MANAGER') && (
              <>
                <button onClick={() => setShowCreateProjectModal(true)} className="btn btn-secondary" style={{ width: 'auto' }}>
                  <Plus size={16} /> Add Project
                </button>
                <button onClick={() => setShowCreateTaskModal(true)} className="btn btn-primary" style={{ width: 'auto' }}>
                  <Plus size={16} /> New Task
                </button>
              </>
            )}
          </div>
        </div>

        {/* Filters */}
        <div className="board-filters">
          <select
            className="filter-select"
            value={statusFilter}
            onChange={(e) => { setStatusFilter(e.target.value); setCurrentPage(1); }}
          >
            <option value="">All Statuses</option>
            <option value="TODO">To Do</option>
            <option value="IN_PROGRESS">In Progress</option>
            <option value="IN_REVIEW">In Review</option>
            <option value="DONE">Done</option>
            <option value="BLOCKED">Blocked</option>
          </select>

          <select
            className="filter-select"
            value={priorityFilter}
            onChange={(e) => { setPriorityFilter(e.target.value); setCurrentPage(1); }}
          >
            <option value="">All Priorities</option>
            <option value="LOW">Low</option>
            <option value="MEDIUM">Medium</option>
            <option value="HIGH">High</option>
          </select>

          {currentUser && currentUser.role !== 'MEMBER' && (
            <select
              className="filter-select"
              value={assigneeFilter}
              onChange={(e) => { setAssigneeFilter(e.target.value); setCurrentPage(1); }}
            >
              <option value="">All Assignees</option>
              <option value={currentUser.id}>Assigned to Me</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({u.role})
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Board Columns Grid */}
        <div className="kanban-grid">
          {columns.map((col) => {
            const columnTasks = getTasksByStatus(col.id);
            return (
              <div key={col.id} className="kanban-column">
                <div className="column-header">
                  <span className="column-title" style={{ borderLeft: `3px solid ${col.color}`, paddingLeft: '8px' }}>
                    {col.label}
                  </span>
                  <span className="column-count-badge">{columnTasks.length}</span>
                </div>

                <div style={{ flex: 1, minHeight: '400px' }}>
                  {columnTasks.map((task) => (
                    <div
                      key={task.id}
                      className="task-card"
                      onClick={() => setSelectedTask(task)}
                    >
                      <div className="task-header">
                        <span className="task-title">{task.title}</span>
                        <span className={`priority-badge priority-${task.priority.toLowerCase()}`}>
                          {task.priority}
                        </span>
                      </div>
                      
                      {task.description && (
                        <p className="task-desc">{task.description}</p>
                      )}

                      <div className="task-footer">
                        <div className="task-assignee">
                          <div className="task-assignee-avatar">
                            {task.assignee ? task.assignee.name.substring(0, 2).toUpperCase() : '?'}
                          </div>
                          <span style={{ fontSize: '11px', textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap', maxWidth: '80px' }}>
                            {task.assignee ? task.assignee.name : 'Unassigned'}
                          </span>
                        </div>

                        <div className={`task-due-date ${task.status !== 'DONE' && isOverdue(task.dueDate) ? 'task-due-overdue' : ''}`}>
                          <Calendar size={12} />
                          <span>{new Date(task.dueDate).toLocaleDateString(undefined, {month: 'short', day: 'numeric'})}</span>
                        </div>
                      </div>
                    </div>
                  ))}

                  {columnTasks.length === 0 && (
                    <div className="empty-state" style={{ padding: '20px 0', opacity: 0.5 }}>
                      <span style={{ fontSize: '12px' }}>No tasks</span>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Pagination UI */}
        <div className="pagination-container">
          <div>
            Showing page {currentPage} of {totalPages}
          </div>
          <div className="pagination-buttons">
            <button
              disabled={currentPage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              className="pagination-btn"
            >
              Previous
            </button>
            <button
              disabled={currentPage >= totalPages}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              className="pagination-btn"
            >
              Next
            </button>
          </div>
        </div>
      </div>
    );
  };

  // Team Onboarding Panel
  const renderMembers = () => {
    return (
      <div>
        <div className="dashboard-header">
          <div className="header-title">
            <h2>Team Onboarding</h2>
            <p>Manage access credentials and roles for organization members</p>
          </div>
          <div className="header-actions">
            <button onClick={() => setShowCreateUserModal(true)} className="btn btn-primary" style={{ width: 'auto' }}>
              <Plus size={16} /> Add Team Member
            </button>
          </div>
        </div>

        <div className="team-grid">
          {users.map((u) => (
            <div key={u.id} className="member-card">
              <div className="member-avatar">
                {u.name.substring(0, 2).toUpperCase()}
              </div>
              <div className="member-info">
                <div className="member-name">{u.name}</div>
                <div className="member-email">{u.email}</div>
                <div className={`user-role-badge role-${u.role.toLowerCase()}`} style={{ marginTop: '6.px' }}>
                  {u.role}
                </div>
              </div>
            </div>
          ))}
          
          {users.length === 0 && (
            <div className="empty-state" style={{ gridColumn: '1 / -1' }}>
              <Users size={48} className="empty-state-icon" />
              <h3>No team members found</h3>
              <p>Start onboarding users to assign them tasks.</p>
            </div>
          )}
        </div>
      </div>
    );
  };

  // SQL Analytics Panel
  const renderAnalytics = () => {
    const totalOverdue = analyticsData?.overview.reduce((sum, u) => sum + u.overdueCount, 0) || 0;
    const totalTasks = analyticsData?.overview.reduce((sum, u) => sum + u.totalTasksAssigned, 0) || 0;
    const totalCompleted = analyticsData?.overview.reduce((sum, u) => sum + u.completedTasksCount, 0) || 0;

    return (
      <div>
        <div className="dashboard-header">
          <div className="header-title">
            <h2>Performance & Analytics</h2>
            <p>Compute completion efficiency, overdue counts, and user speeds via SQL Windowing</p>
          </div>
          <div className="header-actions">
            <button onClick={fetchAnalytics} className="btn btn-secondary" style={{ width: 'auto' }}>
              <RefreshCw size={16} /> Refresh
            </button>
          </div>
        </div>

        {/* Aggregated Stats Cards */}
        <div className="analytics-stats-grid">
          <div className="stat-card" style={{ borderLeft: '4px solid var(--danger)' }}>
            <span className="stat-title">Overdue Tasks</span>
            <div className="stat-value" style={{ color: '#ef4444' }}>{totalOverdue}</div>
            <span className="stat-footer">Across all organization users</span>
          </div>

          <div className="stat-card" style={{ borderLeft: '4px solid var(--primary)' }}>
            <span className="stat-title">Active Workload</span>
            <div className="stat-value">{totalTasks - totalCompleted}</div>
            <span className="stat-footer">Assigned active tasks</span>
          </div>

          <div className="stat-card" style={{ borderLeft: '4px solid var(--success)' }}>
            <span className="stat-title">Completed Work</span>
            <div className="stat-value" style={{ color: '#10b981' }}>{totalCompleted}</div>
            <span className="stat-footer">Tasks marked as Done</span>
          </div>
        </div>

        {/* Overview Table */}
        <h3 className="analytics-section-title">
          <Users size={18} /> User Completion Efficiency (SQL Grouping)
        </h3>
        <div className="analytics-table-card">
          <table className="analytics-table">
            <thead>
              <tr>
                <th>Team Member</th>
                <th>Role</th>
                <th>Total Assigned</th>
                <th>Completed</th>
                <th>Overdue Count</th>
                <th>Avg Completion Speed</th>
              </tr>
            </thead>
            <tbody>
              {analyticsData?.overview.map((user) => (
                <tr key={user.userId}>
                  <td style={{ fontWeight: 600 }}>{user.userName}</td>
                  <td>
                    <span className={`user-role-badge role-${user.userRole.toLowerCase()}`}>
                      {user.userRole}
                    </span>
                  </td>
                  <td>{user.totalTasksAssigned}</td>
                  <td>{user.completedTasksCount}</td>
                  <td style={{ color: user.overdueCount > 0 ? '#ef4444' : 'inherit', fontWeight: user.overdueCount > 0 ? 600 : 'normal' }}>
                    {user.overdueCount}
                  </td>
                  <td>
                    {user.avgCompletionTimeHours !== null ? (
                      <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <Clock size={14} color="#a855f7" /> {user.avgCompletionTimeHours} hrs
                      </span>
                    ) : (
                      <span style={{ color: 'var(--text-muted)' }}>No completed tasks</span>
                    )}
                  </td>
                </tr>
              ))}
              {(!analyticsData || analyticsData.overview.length === 0) && (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
                    No stats available
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Speed Rankings Table via Window Function */}
        <h3 className="analytics-section-title">
          <Clock size={18} style={{ color: '#a855f7' }} /> Fastest Tasks Completion Speeds (SQL Windowing)
        </h3>
        <p style={{ color: 'var(--text-muted)', fontSize: '13px', marginBottom: '16px', marginTop: '-12px' }}>
          Displays the top 5 fastest completed tasks partitioned by each individual user (`RANK() OVER (PARTITION BY assigneeId ORDER BY speed)`).
        </p>
        <div className="analytics-table-card">
          <table className="analytics-table">
            <thead>
              <tr>
                <th>Speed Rank</th>
                <th>Task Title</th>
                <th>Assignee</th>
                <th>Completion Duration</th>
              </tr>
            </thead>
            <tbody>
              {analyticsData?.fastestTasksRanked.map((rank, i) => (
                <tr key={`${rank.taskId}-${i}`}>
                  <td>
                    <span style={{ 
                      background: rank.speedRank === 1 ? '#d97706' : 'rgba(255,255,255,0.06)',
                      borderRadius: '4px',
                      padding: '2px 8px',
                      fontSize: '11px',
                      fontWeight: 700,
                      color: 'white'
                    }}>
                      Rank #{rank.speedRank}
                    </span>
                  </td>
                  <td style={{ fontWeight: 600 }}>{rank.taskTitle}</td>
                  <td>{rank.assigneeName}</td>
                  <td style={{ color: 'var(--success)', fontWeight: 600 }}>
                    {rank.durationHours} hours
                  </td>
                </tr>
              ))}
              {(!analyticsData || analyticsData.fastestTasksRanked.length === 0) && (
                <tr>
                  <td colSpan={4} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
                    No completed tasks ranked yet
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  // Modals & Dialogue Cards
  const renderModals = () => {
    const isOverdue = (dateStr: string) => {
      return new Date(dateStr) < new Date();
    };

    return (
      <>
        {/* Task Detail / Status Transitions Modal */}
        {selectedTask && (
          <div className="modal-overlay" onClick={() => setSelectedTask(null)}>
            <div className="modal-content" onClick={(e) => e.stopPropagation()}>
              <div className="modal-header">
                <h3>Task Details</h3>
                <button className="modal-close-btn" onClick={() => setSelectedTask(null)}>
                  <X size={20} />
                </button>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <h2 style={{ color: 'white', fontSize: '22px' }}>{selectedTask.title}</h2>
                    <span className={`priority-badge priority-${selectedTask.priority.toLowerCase()}`}>
                      {selectedTask.priority}
                    </span>
                  </div>
                  <p style={{ color: 'var(--text-muted)', fontSize: '14px', whiteSpace: 'pre-wrap' }}>
                    {selectedTask.description || 'No description provided.'}
                  </p>
                </div>

                <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: '16px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px', fontSize: '13px' }}>
                  <div>
                    <span style={{ color: 'var(--text-muted)', display: 'block', fontSize: '11px', textTransform: 'uppercase' }}>Assignee</span>
                    <strong style={{ color: 'white' }}>{selectedTask.assignee ? selectedTask.assignee.name : 'Unassigned'}</strong>
                  </div>
                  <div>
                    <span style={{ color: 'var(--text-muted)', display: 'block', fontSize: '11px', textTransform: 'uppercase' }}>Project</span>
                    <strong style={{ color: 'white' }}>{selectedTask.project ? selectedTask.project.name : 'General Tasks'}</strong>
                  </div>
                  <div>
                    <span style={{ color: 'var(--text-muted)', display: 'block', fontSize: '11px', textTransform: 'uppercase' }}>Current Status</span>
                    <strong className={`user-role-badge role-${selectedTask.status.toLowerCase()}`}>{selectedTask.status}</strong>
                  </div>
                  <div>
                    <span style={{ color: 'var(--text-muted)', display: 'block', fontSize: '11px', textTransform: 'uppercase' }}>Due Date</span>
                    <strong style={{ color: selectedTask.status !== 'DONE' && isOverdue(selectedTask.dueDate) ? '#ef4444' : 'white' }}>
                      {new Date(selectedTask.dueDate).toLocaleDateString()}
                    </strong>
                  </div>
                </div>

                {/* Transition Controllers */}
                <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: '16px' }}>
                  <span style={{ color: 'var(--text-muted)', display: 'block', fontSize: '11px', textTransform: 'uppercase', marginBottom: '10px' }}>
                    Workflow Transitions
                  </span>

                  {currentUser && (currentUser.role !== 'MEMBER' || selectedTask.assigneeId === currentUser.id) ? (
                    <div>
                      <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '10px' }}>
                        Advance status or mark as Blocked:
                      </p>
                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                        {selectedTask.status === 'TODO' && (
                          <button onClick={() => handleUpdateTaskStatus(selectedTask.id, 'IN_PROGRESS')} className="btn btn-primary" style={{ width: 'auto', padding: '6px 12px' }}>
                            <Play size={14} /> Start Progress
                          </button>
                        )}
                        {selectedTask.status === 'IN_PROGRESS' && (
                          <button onClick={() => handleUpdateTaskStatus(selectedTask.id, 'IN_REVIEW')} className="btn btn-secondary" style={{ width: 'auto', padding: '6px 12px', borderColor: 'var(--info)', color: 'var(--info)' }}>
                            <FileText size={14} /> Request Review
                          </button>
                        )}
                        {selectedTask.status === 'IN_REVIEW' && (
                          <button onClick={() => handleUpdateTaskStatus(selectedTask.id, 'DONE')} className="btn btn-primary" style={{ width: 'auto', padding: '6px 12px', background: 'var(--success)' }}>
                            <CheckCircle size={14} /> Approve & Done
                          </button>
                        )}
                        {selectedTask.status === 'BLOCKED' && (
                          <>
                            <button onClick={() => handleUpdateTaskStatus(selectedTask.id, 'TODO')} className="btn btn-secondary" style={{ width: 'auto', padding: '6px 12px' }}>
                              Reset to Todo
                            </button>
                            <button onClick={() => handleUpdateTaskStatus(selectedTask.id, 'IN_PROGRESS')} className="btn btn-primary" style={{ width: 'auto', padding: '6px 12px' }}>
                              Resume Work
                            </button>
                          </>
                        )}
                        {selectedTask.status !== 'BLOCKED' && selectedTask.status !== 'DONE' && (
                          <button onClick={() => handleUpdateTaskStatus(selectedTask.id, 'BLOCKED')} className="btn btn-secondary" style={{ width: 'auto', padding: '6px 12px', borderColor: 'var(--danger)', color: '#f87171' }}>
                            <AlertTriangle size={14} /> Block Task
                          </button>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="error-alert" style={{ fontSize: '11px', margin: 0 }}>
                      <ShieldCheck size={14} />
                      <span>Only the task Assignee or a Manager/Admin can advance this task's status.</span>
                    </div>
                  )}
                </div>

                {/* Delete / Admin controls */}
                {currentUser && (currentUser.role === 'ADMIN' || currentUser.role === 'MANAGER') && (
                  <div style={{ display: 'flex', gap: '8px', borderTop: '1px solid var(--border-color)', paddingTop: '16px', marginTop: '8px' }}>
                    <button
                      onClick={() => handleDeleteTask(selectedTask.id)}
                      className="btn"
                      style={{ background: 'rgba(239, 68, 68, 0.1)', color: '#ef4444', border: '1px solid rgba(239, 68, 68, 0.2)', width: 'auto', padding: '6px 12px' }}
                    >
                      Delete Task
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Create Task Modal */}
        {showCreateTaskModal && (
          <div className="modal-overlay" onClick={() => setShowCreateTaskModal(false)}>
            <div className="modal-content" onClick={(e) => e.stopPropagation()}>
              <div className="modal-header">
                <h3>Create New Task</h3>
                <button className="modal-close-btn" onClick={() => setShowCreateTaskModal(false)}>
                  <X size={20} />
                </button>
              </div>

              {errorMsg && (
                <div className="error-alert">
                  <AlertCircle size={18} />
                  <span>{errorMsg}</span>
                </div>
              )}

              <form onSubmit={handleCreateTask}>
                <div className="form-group">
                  <label className="form-label">Task Title</label>
                  <input
                    type="text"
                    required
                    className="form-input"
                    placeholder="Implement auth token rotation"
                    value={newTaskTitle}
                    onChange={(e) => setNewTaskTitle(e.target.value)}
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Description</label>
                  <textarea
                    className="form-textarea"
                    placeholder="Details about task execution boundaries..."
                    rows={3}
                    value={newTaskDesc}
                    onChange={(e) => setNewTaskDesc(e.target.value)}
                  />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
                  <div className="form-group">
                    <label className="form-label">Priority</label>
                    <select
                      className="form-select"
                      value={newTaskPriority}
                      onChange={(e) => setNewTaskPriority(e.target.value as any)}
                    >
                      <option value="LOW">Low</option>
                      <option value="MEDIUM">Medium</option>
                      <option value="HIGH">High</option>
                    </select>
                  </div>

                  <div className="form-group">
                    <label className="form-label">Due Date</label>
                    <input
                      type="date"
                      required
                      className="form-input"
                      value={newTaskDueDate}
                      onChange={(e) => setNewTaskDueDate(e.target.value)}
                    />
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
                  <div className="form-group">
                    <label className="form-label">Assignee</label>
                    <select
                      className="form-select"
                      value={newTaskAssignee}
                      onChange={(e) => setNewTaskAssignee(e.target.value)}
                    >
                      <option value="">Unassigned</option>
                      {users.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name} ({u.role})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="form-group">
                    <label className="form-label">Project</label>
                    <select
                      className="form-select"
                      value={newTaskProject}
                      onChange={(e) => setNewTaskProject(e.target.value)}
                    >
                      <option value="">General Tasks (Default)</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <button type="submit" className="btn btn-primary" style={{ marginTop: '16px' }}>
                  Create Task
                </button>
              </form>
            </div>
          </div>
        )}

        {/* Add Team Member Modal */}
        {showCreateUserModal && (
          <div className="modal-overlay" onClick={() => setShowCreateUserModal(false)}>
            <div className="modal-content" onClick={(e) => e.stopPropagation()}>
              <div className="modal-header">
                <h3>Add Team Member</h3>
                <button className="modal-close-btn" onClick={() => setShowCreateUserModal(false)}>
                  <X size={20} />
                </button>
              </div>

              {errorMsg && (
                <div className="error-alert">
                  <AlertCircle size={18} />
                  <span>{errorMsg}</span>
                </div>
              )}

              <form onSubmit={handleCreateUser}>
                <div className="form-group">
                  <label className="form-label">Full Name</label>
                  <input
                    type="text"
                    required
                    className="form-input"
                    placeholder="Alice Smith"
                    value={newUserName}
                    onChange={(e) => setNewUserName(e.target.value)}
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Email Address</label>
                  <input
                    type="email"
                    required
                    className="form-input"
                    placeholder="alice@nxtwave.tech"
                    value={newUserEmail}
                    onChange={(e) => setNewUserEmail(e.target.value)}
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Temp Password</label>
                  <input
                    type="password"
                    required
                    className="form-input"
                    placeholder="••••••••"
                    value={newUserPassword}
                    onChange={(e) => setNewUserPassword(e.target.value)}
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Role</label>
                  <select
                    className="form-select"
                    value={newUserRole}
                    onChange={(e) => setNewUserRole(e.target.value as any)}
                  >
                    <option value="MEMBER">MEMBER (View & edit assigned tasks)</option>
                    <option value="MANAGER">MANAGER (Manage projects and tasks)</option>
                  </select>
                </div>

                <button type="submit" className="btn btn-primary" style={{ marginTop: '16px' }}>
                  Register Member
                </button>
              </form>
            </div>
          </div>
        )}

        {/* Create Project Modal */}
        {showCreateProjectModal && (
          <div className="modal-overlay" onClick={() => setShowCreateProjectModal(false)}>
            <div className="modal-content" onClick={(e) => e.stopPropagation()}>
              <div className="modal-header">
                <h3>Create New Project</h3>
                <button className="modal-close-btn" onClick={() => setShowCreateProjectModal(false)}>
                  <X size={20} />
                </button>
              </div>

              {errorMsg && (
                <div className="error-alert">
                  <AlertCircle size={18} />
                  <span>{errorMsg}</span>
                </div>
              )}

              <form onSubmit={handleCreateProject}>
                <div className="form-group">
                  <label className="form-label">Project Name</label>
                  <input
                    type="text"
                    required
                    className="form-input"
                    placeholder="Frontend Integration"
                    value={newProjectName}
                    onChange={(e) => setNewProjectName(e.target.value)}
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Project Description</label>
                  <textarea
                    className="form-textarea"
                    placeholder="Describe project deliverables..."
                    rows={3}
                    value={newProjectDesc}
                    onChange={(e) => setNewProjectDesc(e.target.value)}
                  />
                </div>

                <button type="submit" className="btn btn-primary" style={{ marginTop: '16px' }}>
                  Create Project
                </button>
              </form>
            </div>
          </div>
        )}
      </>
    );
  };

  return (
    <div>
      {/* Toast notifications */}
      <div className="toast-container">
        {toasts.map((t) => (
          <div key={t.id} className="toast">
            <div className="toast-content">
              <div className="toast-title">{t.title}</div>
              <div className="toast-message">{t.message}</div>
            </div>
            <button className="toast-close" onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}>
              <X size={14} />
            </button>
          </div>
        ))}
      </div>

      {!token ? (
        renderAuth()
      ) : (
        <div className="dashboard-layout">
          {renderSidebar()}
          <main className="main-content">
            {currentView === 'board' && renderBoard()}
            {currentView === 'members' && renderMembers()}
            {currentView === 'analytics' && renderAnalytics()}
          </main>
          {renderModals()}
        </div>
      )}
    </div>
  );
}
