import { Router, Request, Response, NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import prisma from '../config/prisma';
import { ValidationError, ConflictError, AuthenticationError, NotFoundError } from '../utils/errors';

const router = Router();

const ACCESS_TOKEN_EXPIRY = '15m';
const REFRESH_TOKEN_EXPIRY_DAYS = 7;
const COOKIE_NAME = 'refreshToken';

const getAccessSecret = () => process.env.JWT_ACCESS_SECRET || 'access_secret_key_12345';
const getRefreshSecret = () => process.env.JWT_REFRESH_SECRET || 'refresh_secret_key_12345';

// Zod validation schemas
const registerSchema = z.object({
  email: z.string().email('Invalid email address'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
  name: z.string().min(2, 'Name must be at least 2 characters'),
  role: z.enum(['ADMIN', 'MANAGER', 'MEMBER']).default('MEMBER'),
  orgName: z.string().min(2, 'Organization name must be at least 2 characters').optional(),
  organizationId: z.coerce.number().int('Invalid organization ID').optional()
}).refine(data => {
  if (data.role === 'ADMIN' && !data.orgName) {
    return false;
  }
  if ((data.role === 'MANAGER' || data.role === 'MEMBER') && !data.organizationId && !data.orgName) {
    return false;
  }
  return true;
}, {
  message: 'ADMIN requires orgName; MANAGER/MEMBER requires organizationId or orgName',
  path: ['organizationId']
});

const loginSchema = z.object({
  email: z.string().email('Invalid email address'),
  password: z.string().min(1, 'Password is required')
});

// Register endpoint
router.post('/register', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = registerSchema.parse(req.body);

    const existingUser = await prisma.user.findUnique({
      where: { email: data.email }
    });

    if (existingUser) {
      throw new ConflictError('Email already registered');
    }

    const passwordHash = await bcrypt.hash(data.password, 10);
    let organizationId = data.organizationId;

    // If orgName is provided, create a new organization
    if (data.orgName) {
      const org = await prisma.organization.create({
        data: { name: data.orgName }
      });
      organizationId = org.id;
    }

    if (!organizationId) {
      throw new ValidationError('Organization ID or Organization Name must be specified');
    }

    // Verify organization exists
    const orgExists = await prisma.organization.findUnique({
      where: { id: organizationId }
    });
    if (!orgExists) {
      throw new NotFoundError('Organization not found');
    }

    const user = await prisma.user.create({
      data: {
        email: data.email,
        passwordHash,
        name: data.name,
        role: data.role,
        organizationId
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

    return res.status(201).json({
      message: 'Registration successful',
      user
    });
  } catch (error) {
    next(error);
  }
});

// Login endpoint
router.post('/login', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { email, password } = loginSchema.parse(req.body);

    const user = await prisma.user.findUnique({
      where: { email }
    });

    if (!user) {
      throw new AuthenticationError('Invalid email or password');
    }

    const passwordMatch = await bcrypt.compare(password, user.passwordHash);
    if (!passwordMatch) {
      throw new AuthenticationError('Invalid email or password');
    }

    // Generate tokens
    const accessToken = jwt.sign(
      { id: user.id, email: user.email, role: user.role, organizationId: user.organizationId },
      getAccessSecret(),
      { expiresIn: ACCESS_TOKEN_EXPIRY }
    );

    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + REFRESH_TOKEN_EXPIRY_DAYS);

    // Create Refresh Token entry (rotation mechanism)
    const tokenString = jwt.sign(
      { id: user.id },
      getRefreshSecret(),
      { expiresIn: `${REFRESH_TOKEN_EXPIRY_DAYS}d` }
    );

    await prisma.refreshToken.create({
      data: {
        token: tokenString,
        userId: user.id,
        expiresAt
      }
    });

    // Set refresh token in httpOnly cookie
    res.cookie(COOKIE_NAME, tokenString, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      expires: expiresAt
    });

    return res.json({
      accessToken,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        organizationId: user.organizationId
      }
    });
  } catch (error) {
    next(error);
  }
});

// Refresh endpoint with Rotation
router.post('/refresh', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const refreshToken = req.cookies[COOKIE_NAME];
    if (!refreshToken) {
      throw new AuthenticationError('Refresh token is missing');
    }

    // Verify token exists in database and is not revoked/expired
    const dbToken = await prisma.refreshToken.findUnique({
      where: { token: refreshToken },
      include: { user: true }
    });

    if (!dbToken || dbToken.revoked || dbToken.expiresAt < new Date()) {
      throw new AuthenticationError('Invalid or expired refresh token');
    }

    // Generate new Access Token
    const user = dbToken.user;
    const newAccessToken = jwt.sign(
      { id: user.id, email: user.email, role: user.role, organizationId: user.organizationId },
      getAccessSecret(),
      { expiresIn: ACCESS_TOKEN_EXPIRY }
    );

    // Rotate refresh token
    const newExpiresAt = new Date();
    newExpiresAt.setDate(newExpiresAt.getDate() + REFRESH_TOKEN_EXPIRY_DAYS);

    const newRefreshToken = jwt.sign(
      { id: user.id },
      getRefreshSecret(),
      { expiresIn: `${REFRESH_TOKEN_EXPIRY_DAYS}d` }
    );

    // Delete old refresh token & create new one in transaction
    await prisma.$transaction([
      prisma.refreshToken.delete({ where: { id: dbToken.id } }),
      prisma.refreshToken.create({
        data: {
          token: newRefreshToken,
          userId: user.id,
          expiresAt: newExpiresAt
        }
      })
    ]);

    // Set new cookie
    res.cookie(COOKIE_NAME, newRefreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      expires: newExpiresAt
    });

    return res.json({
      accessToken: newAccessToken
    });
  } catch (error) {
    next(error);
  }
});

// Logout endpoint
router.post('/logout', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const refreshToken = req.cookies[COOKIE_NAME];
    if (refreshToken) {
      // Delete or revoke the token in DB
      await prisma.refreshToken.deleteMany({
        where: { token: refreshToken }
      });
    }

    res.clearCookie(COOKIE_NAME);
    return res.json({ message: 'Logged out successfully' });
  } catch (error) {
    next(error);
  }
});

export default router;
