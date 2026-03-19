import { Router } from 'express';
import { google } from 'googleapis';
import { env } from './env.js';
import { prisma } from './prisma.js';
import { createOAuthClient } from './googleClient.js';
import { encrypt } from './crypto.js';
import { issueSessionCookie, clearSessionCookie, requireAuth } from './auth.session.js';
import createDriveClient from './services/createDriveClient.services.js';

const router = Router();

/**
 * STEP 1: Redirect user to Google OAuth consent screen
 */
router.get('/google', (_req, res) => {
  const oauth2Client = createOAuthClient();

  const url = oauth2Client.generateAuthUrl({
    access_type: 'offline', // required to receive refresh_token (first time)
    prompt: 'consent', // forces refresh_token issuance (dev/testing)
    scope: env.googleScopes,
  });

  res.redirect(url);
});

/**
 * STEP 2: Google redirects back with ?code=...
 * Exchange code for tokens, save user+tokens, create app session cookie, redirect to frontend
 */

// TODO: I am changing "/google/callback" to "/cookie". Reason: Currently just running the app and this was default set in google console. Might change later in both .env and google console
router.get('/cookie', async (req, res) => {
  const code = req.query.code;
  if (!code || typeof code !== 'string') {
    return res.status(400).send('Missing code');
  }

  const oauth2Client = createOAuthClient();

  // Exchange authorization code for tokens
  const { tokens } = await oauth2Client.getToken(code);
  oauth2Client.setCredentials(tokens);

  // Get user identity (openid)
  const oauth2 = google.oauth2({ version: 'v2', auth: oauth2Client });
  const me = await oauth2.userinfo.get();

  const googleSub = me.data.id;
  const email = me.data.email;
  const name = me.data.name || null;
  const avatarUrl = me.data.picture || null;

  if (!googleSub || !email) {
    return res.status(400).send('Failed to fetch user info');
  }

  // Upsert User
  const user = await prisma.user.upsert({
    where: { google_sub: googleSub },
    create: {
      google_sub: googleSub,
      email,
      name,
      avatar_url: avatarUrl,
    },
    update: {
      email,
      name,
      avatar_url: avatarUrl,
    },
  });

  // Store tokens (refresh token may be undefined if user already consented before)
  const refreshToken = tokens.refresh_token;
  const accessToken = tokens.access_token || null;
  const expiryDateMs = tokens.expiry_date || null;

  // Upsert GoogleToken row
  const existing = await prisma.googleToken.findUnique({
    where: { user_id: user.id },
  });

  let rootId = existing?.drive_root_folder_id ?? null;

  if (!rootId) {
    const drive = google.drive({ version: 'v3', auth: oauth2Client });
    const created = await drive.files.create({
      requestBody: {
        name: 'DocFlow',
        mimeType: 'application/vnd.google-apps.folder',
      },
      fields: 'id',
    });
    rootId = created.data.id;
  }

  await prisma.googleToken.upsert({
    where: { user_id: user.id },
    create: {
      user_id: user.id,
      refresh_token: refreshToken ? encrypt(refreshToken) : encrypt(''), // placeholder if missing
      access_token: accessToken,
      token_expiry: expiryDateMs ? new Date(expiryDateMs) : null,
      drive_root_folder_id: rootId,
    },
    update: {
      // Only overwrite refresh token if Google sent a new one
      refresh_token: refreshToken
        ? encrypt(refreshToken)
        : (existing?.refresh_token ?? encrypt('')),
      access_token: accessToken,
      token_expiry: expiryDateMs ? new Date(expiryDateMs) : null,
      drive_root_folder_id: rootId ?? undefined,
      // if rootId exists update it, otherwise undefined means prisma skips the column
    },
  });

  // Ensure root folder row exists in folders table.
  // Uses upsert on the unique(user_id, drive_folder_id) constraint so re-logins are a no-op.
  await prisma.folder.upsert({
    where: {
      user_id_drive_folder_id: { user_id: user.id, drive_folder_id: rootId },
    },
    create: {
      user_id: user.id,
      drive_folder_id: rootId,
      name: 'DocFlow',
      parent_id: null,
      is_root: true,
    },
    update: {}, // row already exists — nothing to change
  });

  // Create app session
  issueSessionCookie(res, user);

  // Redirect to frontend
  res.redirect(`${env.clientUrl}/dashboard`);
});

/**
 * Who am I? (protected)
 */
router.get('/me', requireAuth, async (req, res) => {
  const [user, rootFolder] = await Promise.all([
    prisma.user.findUnique({
      where: { id: req.auth.sub },
      select: { id: true, email: true, name: true, avatar_url: true },
    }),
    prisma.folder.findFirst({
      where: { user_id: req.auth.sub, is_root: true },
      select: { id: true },
    }),
  ]);

  res.json({ success: true, user: { ...user, root_folder_id: rootFolder?.id ?? null } });
});

/**
 * Drive access test (dev only) — lists files visible via drive.file scope
 */
router.get('/drive-test', requireAuth, async (req, res, next) => {
  try {
    const drive = await createDriveClient(req.auth.sub);

    const response = await drive.files.list({
      pageSize: 20,
      fields: 'files(id, name, mimeType, createdTime, parents)',
    });

    res.json({
      scope: 'drive.file — only files created by this app are visible',
      fileCount: response.data.files.length,
      files: response.data.files,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * Logout (clears session cookie)
 */
router.post('/logout', (_req, res) => {
  clearSessionCookie(res);
  res.json({ success: true });
});

export default router;
