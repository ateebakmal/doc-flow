import { decrypt, encrypt } from '../crypto.js';
import { createOAuthClient } from '../googleClient.js';
import { prisma } from '../prisma.js';
import AppError from '../utils/AppError.utils.js';
import { google } from 'googleapis';

// TODO: Right now when we are unable to refresh token, we throw an error since its an operational error we send the message and response as it is with same message. We might wanna update the logic which includes message needed to send to frontend so we have both the frontend and backend message as needed

/**
 * Returns a ready-to-use Google Drive client for a given DocFlow user.
 *
 * Responsibilities:
 * 1. Load token row from DB
 * 2. Validate + decrypt refresh token
 * 3. Create OAuth client and attach stored credentials
 * 4. Ensure valid access token
 * 5. Persist refreshed tokens back to DB
 * 6. Throw AppError for missing / revoked Google auth
 *
 * @param {string} userId
 * @returns {Promise<import("googleapis").drive_v3.Drive>}
 */

export default async function createDriveClient(user_id) {
  // 1. Load stored token row. If no row found. Ask user to log in again
  const tokenRow = await prisma.googleToken.findUnique({
    where: { user_id: user_id },
  });

  if (!tokenRow) {
    throw new AppError(
      'No google token record found for this user. Please log in again',
      401,
      'GOOGLE_TOKEN_MISSING'
    );
  }

  if (!tokenRow.refresh_token) {
    throw new AppError(
      'No Google refresh token stored for this user. Please log in again.',
      401,
      'GOOGLE_REFRESH_TOKEN_MISSING'
    );
  }

  // 2) Decrypt refresh token
  let refreshToken;
  try {
    refreshToken = decrypt(tokenRow.refresh_token);
  } catch {
    throw new AppError(
      'Stored Google refresh token could not be decrypted. Please log in again.',
      401,
      'GOOGLE_REFRESH_TOKEN_INVALID'
    );
  }

  if (!refreshToken) {
    throw new AppError(
      'Stored Google refresh token is empty. Please log in again.',
      401,
      'GOOGLE_REFRESH_TOKEN_EMPTY'
    );
  }

  //   All of this would logout user, but we keep them as seperate so we can log them and figure out bugs in future

  // 3) Create OAuth client and set stored credentials
  const oauth2Client = createOAuthClient();

  oauth2Client.setCredentials({
    access_token: tokenRow.access_token ?? undefined,
    refresh_token: refreshToken,
    expiry_date: tokenRow.token_expiry?.getTime() ?? undefined,
  });

  /**
   * 4) Ensure we have a valid access token
   *
   * Strategy:
   * - If current access token exists and is not expired, use it
   * - Otherwise refresh it
   * - If refresh fails with invalid_grant, throw AppError so middleware can clear session
   */

  const now = Date.now();
  const expiryMs = tokenRow.token_expiry?.getTime() ?? 0;

  // Refresh slightly before actual expiry to avoid edge-case failures mid-request
  const shouldRefresh = !tokenRow.access_token || !expiryMs || expiryMs - now <= 60 * 1000;

  if (shouldRefresh) {
    // We have few cases here,
    // if some error happens from google client api during getting new access token, we handle it in the catch
    // if google sends a grant error, we handle in catch -> Ask user to log in again
    // Extremely rare to occur, but we are still just handling it just in case because i thought this can happen

    try {
      const { credentials } = await oauth2Client.refreshAccessToken();

      // If either access token and expiry_date is missing we throw an error instead of just moving on
      if (!credentials.access_token || !credentials.expiry_date) {
        throw new AppError(
          'Didnt recieve access token when refreshing access token',
          500,
          'GOOGLE_TOKEN_REFRESH_INVALID_DATA'
        );
      }

      const newAccessToken = credentials.access_token;
      const newExpiryDate = new Date(credentials.expiry_date);

      //   Update the oauth client with new tokens
      oauth2Client.setCredentials({
        access_token: newAccessToken, // ✅ Always new
        refresh_token: refreshToken,
        expiry_date: newExpiryDate.getTime(),
      });

      await prisma.googleToken.update({
        where: { user_id: user_id },
        data: {
          access_token: newAccessToken ?? null,
          token_expiry: newExpiryDate ?? null,
          // Persist rotated refresh token if Google issued a new one
          ...(credentials.refresh_token && {
            refresh_token: encrypt(credentials.refresh_token),
          }),
        },
      });
    } catch (err) {
      // 1. if its a validation error (AppError that we sent from try)
      if (err instanceof AppError) throw err;

      //   If we get here its a run time error
      const message = err?.message || '';
      const code = err?.response?.data?.error || err?.code || '';

      if (code === 'invalid_grant' || message.includes('invalid_grant')) {
        throw new AppError(
          'Google authorization has expired or been revoked. Please log in again.',
          401,
          'GOOGLE_AUTH_REVOKED'
        );
      }

      throw new AppError(
        'Failed to refresh Google access token.',
        500,
        'GOOGLE_TOKEN_REFRESH_FAILED'
      );
    }
  }
  // 5) Return ready-to-use Drive client
  const drive = google.drive({
    version: 'v3',
    auth: oauth2Client,
  });

  return drive;
}
