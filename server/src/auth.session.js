import jwt from 'jsonwebtoken';
import { env } from './env.js';

const COOKIE_NAME = 'docflow_session';

export function issueSessionCookie(res, user) {
  const token = jwt.sign({ sub: user.id, email: user.email }, env.jwtSecret, {
    expiresIn: '7d',
  });

  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    secure: env.nodeEnv === 'production',
    sameSite: 'lax',
    signed: true,
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

export function clearSessionCookie(res) {
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    secure: env.nodeEnv === 'production',
    sameSite: 'lax',
    signed: true,
  });
}

export function requireAuth(req, res, next) {
  try {
    const token = req.signedCookies[COOKIE_NAME];
    if (!token) return res.status(401).json({ success: false, message: 'Not authenticated' });

    const payload = jwt.verify(token, env.jwtSecret);
    req.auth = payload; // { sub, email, iat, exp }
    next();
  } catch {
    return res.status(401).json({ success: false, message: 'Invalid session' });
  }
}
