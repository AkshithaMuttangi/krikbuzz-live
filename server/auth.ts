import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { Request, Response, NextFunction } from 'express';
import type { AppConfig } from './config.js';
import { isUniqueViolation, type DbInstance } from './db.js';
import type { PublicUser, UserRole, UserRow } from './types.js';

export interface JwtPayload {
  sub: string;
  email: string;
  name: string;
  role: UserRole;
}

declare global {
  namespace Express {
    interface Request {
      user?: PublicUser;
    }
  }
}

export function toPublicUser(row: UserRow): PublicUser {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
  };
}

export function signToken(user: PublicUser, config: AppConfig): string {
  const payload: JwtPayload = {
    sub: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  };
  return jwt.sign(payload, config.jwtSecret, {
    expiresIn: config.jwtExpiresIn as jwt.SignOptions['expiresIn'],
  });
}

export function createAuthService(db: DbInstance, config: AppConfig) {
  async function verifyAndLoadUser(token: string): Promise<PublicUser | null> {
    try {
      const decoded = jwt.verify(token, config.jwtSecret) as JwtPayload;
      if (!decoded?.sub) return null;
      const result = await db.query<UserRow>(
        'SELECT id, name, email, password_hash, role, created_at FROM users WHERE id = $1',
        [decoded.sub]
      );
      const row = result.rows[0];
      if (!row) return null;
      return toPublicUser(row);
    } catch {
      return null;
    }
  }

  function extractBearerToken(req: Request): string | null {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) return null;
    const token = header.slice('Bearer '.length).trim();
    return token.length > 0 ? token : null;
  }

  async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const token = extractBearerToken(req);
      if (!token) {
        res.status(401).json({ error: 'Authentication required' });
        return;
      }
      const user = await verifyAndLoadUser(token);
      if (!user) {
        res.status(401).json({ error: 'Invalid or expired token' });
        return;
      }
      req.user = user;
      next();
    } catch (err) {
      next(err);
    }
  }

  async function optionalAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
    try {
      const token = extractBearerToken(req);
      if (token) {
        const user = await verifyAndLoadUser(token);
        if (user) req.user = user;
      }
      next();
    } catch (err) {
      next(err);
    }
  }

  function requireAdmin(req: Request, res: Response, next: NextFunction): void {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (req.user.role !== 'admin') {
      res.status(403).json({ error: 'Admin privileges required' });
      return;
    }
    next();
  }

  async function signup(req: Request, res: Response): Promise<void> {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!name || name.length < 2 || name.length > 60) {
      res.status(400).json({ error: 'Name must be between 2 and 60 characters' });
      return;
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'A valid email address is required' });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Password must be at least 6 characters' });
      return;
    }

    const existing = await db.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length > 0) {
      res.status(409).json({ error: 'Email is already registered' });
      return;
    }

    // Never trust a role supplied by the frontend; always create 'fan'.
    const id = crypto.randomUUID();
    const passwordHash = await bcrypt.hash(password, 10);
    const createdAt = new Date().toISOString();

    try {
      await db.query(
        `
          INSERT INTO users (id, name, email, password_hash, role, created_at)
          VALUES ($1, $2, $3, $4, 'fan', $5)
        `,
        [id, name, email, passwordHash, createdAt]
      );
    } catch (err) {
      if (isUniqueViolation(err)) {
        res.status(409).json({ error: 'Email is already registered' });
        return;
      }
      throw err;
    }

    const user: PublicUser = { id, name, email, role: 'fan' };
    const token = signToken(user, config);
    res.status(201).json({ token, user });
  }

  async function login(req: Request, res: Response): Promise<void> {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required' });
      return;
    }

    const result = await db.query<UserRow>(
      'SELECT id, name, email, password_hash, role, created_at FROM users WHERE email = $1',
      [email]
    );
    const row = result.rows[0];

    if (!row) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    const valid = await bcrypt.compare(password, row.password_hash);
    if (!valid) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    const user = toPublicUser(row);
    const token = signToken(user, config);
    res.status(200).json({ token, user });
  }

  function me(req: Request, res: Response): void {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    res.status(200).json({ user: req.user });
  }

  return {
    requireAuth,
    optionalAuth,
    requireAdmin,
    verifyAndLoadUser,
    signup,
    login,
    me,
  };
}
