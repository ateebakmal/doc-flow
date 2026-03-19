# DocFlow — Architecture & Flows

## Overview

This document describes how data flows through the application — the sync strategy between Google Drive and the database, authentication lifecycle, and every core operation (CRUD, preview, download, upload).

## Core Principle

**Google Drive = source of truth for files.**
**Database = source of truth for metadata (tags, search).**

All writes go through the app (user never modifies Drive directly), so the DB stays consistent by design. The sync layers exist as safety nets for partial failures.

---

## Sync Architecture

### Layer 1: App-Driven Writes (Primary Flow)

Every mutation follows the same pattern via the centralized **DriveSync service**:

```
User action
    │
    ▼
Drive API call FIRST
    │
    ├── FAILS? → Return error. DB untouched. Clean state.
    │
    ▼
Try DB write IMMEDIATELY
    │
    ├── SUCCEEDS? → Return success. Done. (99% of the time)
    │
    └── FAILS? → Queue retry job in sync_jobs table
        │
        ├── Queue SUCCEEDS? → Retry worker handles it.
        │                     Return success to user.
        │
        └── Queue ALSO FAILS? → Fallback log (in-memory/disk).
                                 Layer 2 catches it on next navigation.
                                 Return partial success to user.
```

### DriveSync Service (Centralized)

All operations go through this single service so error handling is consistent everywhere:

```javascript
class DriveSync {
  async execute({ driveAction, dbAction }) {
    // Step 1: Drive operation (the critical one)
    const driveResult = await driveAction();

    // Step 2: Try DB immediately
    try {
      const dbResult = await dbAction(driveResult);
      return { success: true, data: dbResult };
    } catch (dbError) {
      // Step 3: Queue for retry
      try {
        await this.queueRetry(dbAction, driveResult, dbError);
        return { success: true, data: driveResult, syncing: true };
      } catch (queueError) {
        // Step 4: Last resort fallback
        this.fallbackLog(dbAction, driveResult, queueError);
        return { success: true, data: driveResult, syncing: true };
      }
    }
  }
}
```

### Retry Worker

Runs every 30 seconds, processes pending sync_jobs with exponential backoff:

```javascript
async function processRetryQueue() {
  const jobs = await prisma.syncJob.findMany({
    where: { status: 'pending', next_retry_at: { lte: new Date() } },
    take: 10,
  });

  for (const job of jobs) {
    try {
      await executeDbAction(job.action, job.payload);
      await prisma.syncJob.update({
        where: { id: job.id },
        data: { status: 'completed' },
      });
    } catch (error) {
      // Exponential backoff: 2^retries seconds (1s, 2s, 4s, 8s, 16s...)
      const nextRetrySeconds = Math.pow(2, job.retries);
      await prisma.syncJob.update({
        where: { id: job.id },
        data: {
          retries: { increment: 1 },
          next_retry_at: new Date(Date.now() + nextRetrySeconds * 1000),
          error_log: error.message,
          status: job.retries >= job.max_retries ? 'failed' : 'pending',
        },
      });
    }
  }
}
```

### Layer 2: Sync on Navigation (Safety Net)

Runs in the background every time a user opens a folder. Does NOT block the UI.

```
User navigates into folder
    │
    ▼
FAST PATH (blocking): DB query → show results immediately
    │
    ▼ (async, non-blocking background task)
BACKGROUND: Fetch Drive folder children → compare with DB → reconcile
    │
    ├── Check last_synced_at: if recent (< 5 min), skip
    │
    ▼
Drive returns: [file_A, file_B, file_C]
DB returns:    [file_A, file_B, file_D]
    │
    ├── file_C in Drive but not DB:
    │     Check if drive_file_id exists elsewhere in DB
    │     ├── YES → File was moved. UPDATE folder_id. Tags preserved.
    │     └── NO  → New file. INSERT fresh record.
    │
    ├── file_D in DB but not Drive:
    │     DELETE from DB (it's gone from Drive)
    │
    └── If changes found → notify frontend to refresh
```

### Layer 3: Background Polling (Phase 2+, NOT built in Phase 1)

Uses Google Drive's `changes.list` API to poll for changes every N minutes. Only needed if users will also work directly in Google Drive.

---

## Authentication Flow

### First-Time User Login

```
User visits DocFlow → No session cookie → Show "Sign in with Google"
    │
    ▼
Browser redirects to: GET /api/auth/google
    │
    ▼
Backend redirects to Google OAuth:
  https://accounts.google.com/o/oauth2/v2/auth?
    client_id=YOUR_CLIENT_ID
    &redirect_uri=https://docflow.app/api/auth/google/callback
    &response_type=code
    &scope=email profile https://www.googleapis.com/auth/drive.file
    &access_type=offline     ← requests refresh token
    &prompt=consent          ← forces consent, ensures refresh token
    │
    ▼
User sees consent screen: "DocFlow wants to access your Google Drive files"
User clicks "Allow"
    │
    ▼
Google redirects to: /api/auth/google/callback?code=4/0AX4XfWh...
    │
    ▼
Backend exchanges code for tokens:
  POST https://oauth2.googleapis.com/token
  → Returns: access_token, refresh_token, expires_in, id_token
    │
    ▼
Backend decodes id_token → gets: sub, email, name, picture
    │
    ▼
UPSERT user in DB (find by google_sub, create or update)
    │
    ▼
Store tokens in google_tokens table (refresh_token ENCRYPTED)
    │
    ▼
Check if drive_root_folder_id exists:
  ├── YES → User has logged in before. Skip.
  └── NO  → First login. Create root folder:
            drive.files.create({ name: "DocFlow", mimeType: "folder" })
            Store drive ID in google_tokens + create folders table entry
    │
    ▼
Sign JWT: jwt.sign({ userId: user.id }, JWT_SECRET, { expiresIn: '7d' })
  → Sets httpOnly cookie: token=<signed_jwt>
    │
    ▼
Redirect to frontend dashboard
```

### Returning User (Within JWT Lifetime)

```
Browser sends JWT cookie automatically
    │
    ▼
GET /api/auth/me → JWT middleware verifies token → extracts userId → return user data
    │
    ▼
Show dashboard. API calls use stored access token.
If access_token expired → silently refresh using refresh_token.
```

### Returning User (JWT Expired, e.g., after 7 days)

```
Browser sends expired JWT cookie → JWT middleware rejects it → GET /api/auth/me returns 401
    │
    ▼
Show login page → "Sign in with Google"
    │
    ▼
Google recognizes user (already logged into Google)
Google skips consent (already approved the app)
    │
    ▼
New code → new tokens → new JWT cookie → dashboard
```

### Token Refresh (Happens Transparently)

```
Backend needs to call Drive API
    │
    ▼
Check: is access_token expired? (current time > token_expiry)
    │
    ├── NOT expired → Use it directly
    │
    └── EXPIRED → POST to Google token endpoint with refresh_token
                  → Get new access_token + expiry
                  → Update google_tokens table
                  → Use new token for the API call
```

### Refresh Token Revocation (Edge Case)

```
Refresh call returns "invalid_grant" error
    │
    ▼
Refresh token is dead. Causes:
  - User revoked app access in Google settings
  - Token unused for 6+ months
  - Google security policy triggered
    │
    ▼
Clear JWT cookie → redirect to login → full OAuth flow including consent screen
```

### JWT Cookie Settings

```javascript
// JWT is signed with JWT_SECRET and sent as an httpOnly cookie
res.cookie('token', jwt.sign({ userId: user.id }, JWT_SECRET, { expiresIn: '7d' }), {
  httpOnly: true,      // JS cannot read — prevents XSS token theft
  secure: true,        // HTTPS only — prevents MITM attacks
  sameSite: 'lax',     // Same-site + top-level nav — prevents CSRF
  maxAge: 7 * 24 * 60 * 60 * 1000  // 7 days
});
```

JWT payload: `{ userId: user.id, iat: <issued_at>, exp: <expiry> }`
Verification on each request: `jwt.verify(req.cookies.token, JWT_SECRET)` → extracts `userId`

### OAuth Scope

```
https://www.googleapis.com/auth/drive.file
```

This scope ONLY gives access to files created by the app. The user's personal Drive files, photos, and docs are completely inaccessible to DocFlow. This is the minimum permission needed and maximizes user trust.

---

## Operation Flows

### Create Folder

```
Frontend: POST /api/folders { name: "Tax Docs", parent_id: "uuid" }
    │
    ▼
Backend looks up parent's drive_folder_id from DB
    │
    ▼
DriveSync.execute({
  driveAction: () => drive.files.create({
    name: "Tax Docs",
    mimeType: "application/vnd.google-apps.folder",
    parents: [parentDriveFolderId]
  }),
  dbAction: (driveResult) => prisma.folder.create({
    data: { userId, drive_folder_id: driveResult.id, name: "Tax Docs", parent_id: parentId }
  })
})
    │
    ▼
Return new folder to frontend → UI adds it to list
```

### Upload File

```
Frontend: POST /api/files/upload (multipart: file + folder_id)
    │
    ▼
Backend looks up folder's drive_folder_id
    │
    ▼
DriveSync.execute({
  driveAction: () => drive.files.create({
    name: file.originalname,
    parents: [driveFolderId],
    media: { mimeType: file.mimetype, body: Readable.from(file.buffer) }
  }),
  dbAction: (driveResult) => prisma.file.create({
    data: { userId, drive_file_id: driveResult.id, folderId, name, mimeType, size, thumbnailLink }
  })
})
```

Upload uses streaming to minimize memory: bytes flow through the server, not stored in full.

**File size handling:**
- Small files (< 10MB): multer memory storage, fine
- Medium files (10-50MB): multer with limits, brief memory spike
- Large files (50MB+): use busboy for true streaming (Phase 1.5)
- Default limit: 50MB

### Rename File/Folder

```
Frontend: PATCH /api/files/:id { name: "new-name.pdf" }
    │
    ▼
Backend reads file from DB → gets drive_file_id + verifies user_id
    │
    ▼
DriveSync.execute({
  driveAction: () => drive.files.update(driveFileId, { name: "new-name.pdf" }),
  dbAction: () => prisma.file.update({
    where: { id: fileId },
    data: { name: "new-name.pdf", modified_at: new Date() }
  })
})
```

### Move File

```
Frontend: PATCH /api/files/:id/move { target_folder_id: "uuid" }
    │
    ▼
Backend reads from DB:
  - file's drive_file_id
  - current folder's drive_folder_id
  - target folder's drive_folder_id
  - verifies user owns all resources
    │
    ▼
DriveSync.execute({
  driveAction: () => drive.files.update(driveFileId, {
    addParents: [targetDriveFolderId],
    removeParents: [currentDriveFolderId]
  }),
  dbAction: () => prisma.file.update({
    where: { id: fileId },
    data: { folder_id: targetFolderId, modified_at: new Date() }
  })
})
```

**Move UX (Phase 1):** "Move to" button opens a folder picker modal with expandable tree. Lazy-loads children on expand via `GET /api/folders?parent_id=:id`. Current folder is greyed out. Phase 2 adds drag-and-drop.

### Delete File

```
Frontend: DELETE /api/files/:id
    │
    ▼
DriveSync.execute({
  driveAction: () => drive.files.delete(driveFileId),
  dbAction: () => prisma.file.delete({ where: { id: fileId } })
  // Prisma CASCADE removes related file_tags automatically (defined in schema)
})
```

Note: if Drive returns 404, the file is already gone — proceed with DB delete anyway (cleanup).

### Delete Folder (Recursive)

```
Frontend: DELETE /api/folders/:id
    │
    ▼
DriveSync.execute({
  driveAction: () => drive.files.delete(driveFolderId),
    // Drive recursively deletes all contents
  dbAction: () => prisma.folder.delete({ where: { id: folderId } })
  // Prisma CASCADE: child folders → their files → file_tags all cleaned up (defined in schema)
})
```

One DB DELETE mirrors Drive's recursive behavior thanks to ON DELETE CASCADE.

---

## File Preview & Download

All file access is **proxied through the backend** using streaming. The user never interacts with Google Drive directly, avoiding auth issues with Drive URLs.

### Preview

```
Frontend: GET /api/files/:id/preview
    │
    ▼
Backend authenticates with Drive using stored access_token
    │
    ▼
Backend streams file content to frontend:
  const response = await drive.files.get(
    { fileId: driveFileId, alt: 'media' },
    { responseType: 'stream' }    // STREAM, not arraybuffer
  );
  response.data.pipe(res);
```

**Preview behavior by file type:**
| File Type | Preview Method |
|-----------|---------------|
| Images (jpg, png, gif) | `<img src="/api/files/:id/preview" />` |
| PDFs | `<iframe src="/api/files/:id/preview" />` or embedded PDF viewer |
| Google Docs/Sheets/Slides | Embed URL: `https://docs.google.com/document/d/{driveId}/preview` |
| Everything else | File type icon + metadata only, with Open/Download buttons |

### Download

```
Frontend: window.open('/api/files/:id/download')
  OR: <a href="/api/files/:id/download">Download</a>
    │
    ▼
Backend fetches file from Drive using stored access_token
Backend streams to browser with download headers:
  res.setHeader('Content-Type', file.mime_type);
  res.setHeader('Content-Disposition', 'attachment; filename="invoice.pdf"');
  driveResponse.data.pipe(res);    // streaming — minimal server memory
```

### File Detail Panel

When user clicks a file, a side panel shows:
- Thumbnail/preview (for supported types)
- File name, size, mime type, modified date
- Tags (with ability to add/remove)
- Action buttons: Open in Drive, Download, Rename, Move, Delete

---

## Data Source Rules

### When to read from DATABASE:
- User navigates into a folder (list contents)
- User searches by name across all folders
- User filters by tags
- User views Smart Collections
- Building breadcrumbs (walk parent chain)
- Showing tag assignments on files

### When to read from GOOGLE DRIVE API:
- User opens/previews a file (stream content)
- User downloads a file (stream content)
- Layer 2 background sync (verify folder contents)
- Fetching fresh thumbnail URLs (when cached ones expire)

### When to WRITE to both (Drive first, DB second):
- Create folder
- Upload file
- Rename file/folder
- Move file/folder
- Delete file/folder

---

## Error Handling Summary

| Scenario | Behavior |
|----------|----------|
| Drive call fails | Return error to user. DB untouched. Clean state. |
| Drive succeeds, DB fails | Queue retry job. Return success (file is safe in Drive). |
| Drive succeeds, DB fails, queue fails | Fallback log. Layer 2 catches it on next navigation. |
| Drive returns 404 on delete | File already gone. Proceed with DB delete (cleanup). |
| Access token expired | Silently refresh using refresh_token. Transparent to user. |
| Refresh token revoked | Clear JWT cookie. Redirect to login. Full OAuth re-consent. |

---

## What's NOT Built in Phase 1

- Background Drive polling (Layer 3)
- Webhooks / push notifications from Drive
- Real-time sync
- Handling users modifying Drive directly (all writes go through app)
- Resumable uploads (for very large files)
- last_synced_at optimization (always run Layer 2 for now, optimize later)
