# DocFlow — Features Specification

## Overview

This document lists every feature of DocFlow from high-level capabilities down to specific behaviors. Features are organized by module and tagged with their target phase.

---

## 1. Authentication & Session Management

### 1.1 Google OAuth Login `Phase 1`
- User authenticates exclusively via Google OAuth 2.0
- No email/password or other auth providers
- OAuth scope: `email profile https://www.googleapis.com/auth/drive.file`
  - `drive.file` scope only accesses files created by the app — user's personal Drive is untouched
- On first login: system creates a root folder ("DocFlow") in user's Google Drive
- On subsequent logins: system reconnects to existing root folder

### 1.2 Token Management `Phase 1`
- Backend stores refresh_token (encrypted), access_token, and token_expiry in google_tokens table
- Access tokens are refreshed automatically when expired (~1 hour lifetime)
- If refresh token is revoked (user removed app access, 6 months inactive, Google policy): redirect user to full re-authorization flow
- All tokens remain server-side — never exposed to frontend

### 1.3 JWT Authentication `Phase 1`
- Backend signs a JWT containing `userId` and sends it as a secure httpOnly cookie
- Cookie settings: httpOnly, secure, sameSite=lax, maxAge=7 days
- JWT expiry: 7 days (matches cookie maxAge)
- All protected API routes require a valid JWT via auth middleware
- Logout clears the JWT cookie (client-side invalidation)

### 1.4 First-Time Onboarding `Phase 1`
- After first OAuth consent, backend creates root folder in Drive
- Root folder Drive ID stored in google_tokens.drive_root_folder_id
- Root folder entry created in folders table (is_root=true, parent_id=NULL)
- User is redirected to empty dashboard with guidance on getting started

---

## 2. Folder Management

### 2.1 Create Folder `Phase 1`
- User creates a named folder inside any existing folder
- System creates folder in Google Drive first, then stores metadata in DB
- Folder appears in UI immediately after creation

### 2.2 Nested Folders `Phase 1`
- Unlimited subfolder depth supported
- Folder tree uses adjacency list model (each folder stores parent_id)
- Breadcrumbs show full path from root to current folder

### 2.3 Navigate Folders `Phase 1`
- Clicking a folder shows its contents (subfolders + files)
- Contents loaded from database for instant display
- Breadcrumb trail for navigation back up the tree
- Background Layer 2 sync verifies against Drive (non-blocking)

### 2.4 Rename Folder `Phase 1`
- User renames folder → Drive update first, DB update second
- Via inline edit or context menu

### 2.5 Delete Folder `Phase 1`
- Deleting a folder deletes all contents recursively
- Drive API deletes recursively; DB CASCADE handles the rest
- Confirmation dialog showing count of affected items

### 2.6 Move Folder `Phase 1.5`
- Move a folder (and its contents) to a different parent folder
- Same Drive-first-DB-second pattern as file move

---

## 3. File Management

### 3.1 Upload File `Phase 1`
- User uploads files to the current folder
- File streams through backend to Google Drive (not stored on server)
- Metadata (name, mime_type, size, drive_file_id) saved to DB after Drive upload succeeds
- Upload size limit: 50MB (Phase 1)
- Supported: all file types that Google Drive accepts

### 3.2 List Files `Phase 1`
- Files in current folder displayed with: name, type icon, size, modified date, tags
- Loaded from database for fast response
- Sortable by name, date, size, type

### 3.3 Rename File `Phase 1`
- User renames file → Drive update first, DB update second
- Via inline edit or context menu

### 3.4 Move File `Phase 1`
- "Move to" button opens folder picker modal
- Modal shows expandable folder tree (lazy-loaded on expand)
- Current folder is greyed out / disabled
- After selection: Drive move first, DB update second
- Tags are preserved on move

### 3.5 Delete File `Phase 1`
- User deletes file → Drive delete first, DB delete second (CASCADE removes file_tags)
- Confirmation dialog before deletion
- If Drive returns 404 (already deleted): proceed with DB cleanup

### 3.6 File Preview `Phase 1`
- Clicking a file opens a detail/preview panel (side panel or modal)
- Preview proxied through backend (streaming) — no direct Drive URLs
- Preview behavior by type:
  - **Images**: rendered inline via `<img>` tag
  - **PDFs**: embedded viewer via `<iframe>`
  - **Google Docs/Sheets/Slides**: Google's embed preview URL
  - **Other types**: file type icon + metadata only
- Panel also shows: file name, size, mime type, modified date, tags, action buttons

### 3.7 File Download `Phase 1`
- Download button streams file through backend to browser
- Backend sets Content-Disposition header to trigger browser download
- Streaming (pipe) — minimal server memory regardless of file size

### 3.8 Drag-and-Drop Upload `Phase 1.5`
- Drag files from desktop into the current folder view to upload
- Visual drop zone indicator

### 3.9 Bulk Operations `Phase 1.5`
- Multi-select files (checkboxes or shift+click)
- Bulk move, bulk delete, bulk tag assignment
- Confirmation dialogs for destructive operations

### 3.10 Drag-and-Drop Move `Phase 2`
- Drag files between folders in the UI
- Visual feedback during drag (ghost element, drop target highlight)

### 3.11 File Thumbnails `Phase 1.5`
- Store drive_thumbnail_url from Google Drive API response
- Display visual thumbnails in grid view instead of generic icons
- Fallback to generic icon if thumbnail URL has expired

### 3.12 Soft Delete / Trash `Phase 1.5`
- Instead of permanent delete, move to app-level trash
- Drive: move to trash (`trashed: true`), DB: set `deleted_at` timestamp
- Trash view to see and restore deleted files
- Permanent delete from trash

---

## 4. Tag System

### 4.1 Create Tag `Phase 1`
- User creates named tags (e.g., "invoice", "tax", "2024")
- Tag names are unique per user (case-insensitive)
- Default color: grey (#6B7280)

### 4.2 Tag Colors `Phase 1`
- Each tag has a hex color for visual distinction in the UI
- User can set/change color when creating or editing a tag
- Colored chips/badges displayed next to file names

### 4.3 Assign Tags to Files `Phase 1`
- User assigns one or more tags to a file
- Available from file detail panel or context menu
- Tag selector shows all user's tags with search/filter
- Duplicate assignments prevented by composite PK in file_tags

### 4.4 Remove Tags from Files `Phase 1`
- User removes individual tags from a file
- Available from file detail panel (click X on tag chip)

### 4.5 Delete Tag `Phase 1`
- Deleting a tag removes it from all files (CASCADE on file_tags)
- Confirmation showing how many files will be affected

### 4.6 Rename Tag `Phase 1`
- User renames an existing tag
- Change reflected across all files that have it

### 4.7 Tag Persistence on Move `Phase 1`
- When a file is moved between folders, all tags are preserved
- Tags live in the database, not tied to folder location

### 4.8 Bulk Tag Assignment `Phase 1.5`
- Select multiple files → assign or remove tags in batch

---

## 5. Search & Filtering

### 5.1 Folder Search (Scoped) `Phase 1`
- Search by file name within the current folder only
- Does NOT search subfolders (Phase 1)
- Real-time filtering as user types (debounced)
- Query: `WHERE folder_id = :current AND name ILIKE '%term%'`

### 5.2 Global Search `Phase 1`
- Search by file name across ALL folders
- Query: `WHERE user_id = :user AND name ILIKE '%term%'`
- Results show file location (folder path) for context

### 5.3 Tag Filtering `Phase 1`
- Filter files by selecting one or more tags
- Uses AND logic: selecting "invoice" + "2024" shows files with BOTH tags
- Can be combined with name search
- Works in both folder-scoped and global search modes

### 5.4 Combined Search `Phase 1`
- User can combine: name search + tag filter + folder scope
- All filters are additive (AND logic)

### 5.5 Deep Recursive Folder Search `Phase 2`
- Option to search within current folder AND all subfolders
- Uses recursive CTE to find all descendant folder IDs

---

## 6. Smart Collections `Phase 2`

Predefined virtual views powered by DB queries. No special tables needed.

### 6.1 Recently Added
- Shows 20 most recently uploaded files across all folders
- Query: `ORDER BY created_at DESC LIMIT 20`

### 6.2 Untagged Files
- Shows files with no tags assigned
- Helps users organize forgotten files
- Query: `LEFT JOIN file_tags ... WHERE file_tags.file_id IS NULL`

### 6.3 Images
- Shows all image files across all folders
- Query: `WHERE mime_type LIKE 'image/%'`

### 6.4 PDFs
- Shows all PDF files across all folders
- Query: `WHERE mime_type = 'application/pdf'`

---

## 7. Sync & Consistency

### 7.1 Drive-First Writes (Layer 1) `Phase 1`
- All create/update/delete operations write to Drive first, then DB
- Uses centralized DriveSync service for consistent error handling
- If Drive fails: return error, DB untouched
- If DB fails: queue retry job with exponential backoff

### 7.2 Retry Queue `Phase 1`
- Failed DB writes are queued in sync_jobs table
- Retry worker runs every 30 seconds
- Exponential backoff: 1s, 2s, 4s, 8s, 16s between retries
- Max 5 retries, then marked as 'failed' for investigation

### 7.3 Navigation Sync (Layer 2) `Phase 1`
- When user opens a folder, background task compares DB with Drive
- Non-blocking: UI shows DB results instantly, sync runs async
- Reconciles differences: inserts missing, removes stale, updates moved files
- Preserves tags when detecting moved files (matches by drive_file_id)

### 7.4 Sync Throttling `Phase 1.5`
- Use last_synced_at to skip Layer 2 if folder was recently verified (< 5 minutes)
- Saves Drive API quota on repeated navigation

### 7.5 Background Polling (Layer 3) `Phase 2+`
- Periodic polling via Drive changes.list API
- Catches external changes without user navigation
- Only needed if supporting direct Drive modifications

---

## 8. UI/UX Features

### 8.1 Folder Tree Navigation `Phase 1`
- Sidebar or main area showing folder hierarchy
- Click to navigate into folders
- Breadcrumb trail for path context

### 8.2 File List View `Phase 1`
- Default view showing files and folders in current directory
- Columns: name, type, size, modified date, tags
- Sortable columns

### 8.3 File Grid View `Phase 1.5`
- Alternative grid layout with thumbnails
- Toggle between list and grid view

### 8.4 Context Menu `Phase 1`
- Right-click on file/folder for quick actions
- Options: Open, Download, Rename, Move, Delete, Manage Tags

### 8.5 Empty States `Phase 1`
- Helpful messaging when folder is empty ("Drop files here or click Upload")
- First-time user guidance after onboarding

### 8.6 Loading & Error States `Phase 1`
- Skeleton loaders during data fetch
- Error toasts for failed operations
- Retry buttons where appropriate
- "Syncing" indicator when DB write is queued (DriveSync.syncing flag)

### 8.7 Responsive Design `Phase 1.5`
- Usable on tablet and mobile screen sizes
- Adaptive layout (sidebar collapses on small screens)

---

## 9. Security

### 9.1 Token Security `Phase 1`
- All Google tokens stored server-side only
- Refresh token encrypted at application level in DB
- Access tokens never exposed to frontend

### 9.2 JWT Cookie Security `Phase 1`
- JWT stored in httpOnly cookie (no JS access — blocks XSS)
- Secure flag (HTTPS only)
- SameSite=lax (CSRF protection)
- JWT signed with `JWT_SECRET` — tamper-proof

### 9.3 Authorization `Phase 1`
- Every API endpoint verifies user_id ownership of the requested resource
- Auth middleware on all protected routes
- Users can only access their own files, folders, and tags

### 9.4 Input Validation `Phase 1`
- All endpoint inputs validated (file names, folder names, tag names, IDs)
- Sanitize to prevent injection

### 9.5 CORS Configuration `Phase 1`
- Properly configured CORS allowing only the frontend origin

---

## 10. Future Enhancements (Post Phase 2)

| Feature | Description |
|---------|-------------|
| AI Auto-Tagging | Analyze file content/name to suggest tags automatically |
| OCR Extraction | Extract text from scanned documents for searchability |
| Document Expiry Reminders | Set expiry dates on documents, get reminders |
| Timeline View | Chronological view of all documents |
| User Sharing | Share files/folders between DocFlow users |
| Version History | Track and access previous versions of files |
| Real-time Sync | WebSocket-based instant updates |

---

## Phase Summary

| Phase | Features |
|-------|----------|
| **Phase 1 (MVP)** | OAuth login (JWT auth), folder CRUD, file upload/rename/move/delete, file preview/download, tags (create/assign/filter), folder search, global search, DriveSync + retry queue, Layer 2 navigation sync |
| **Phase 1.5** | Soft delete/trash, bulk operations, drag-drop upload, file thumbnails, grid view, tag colors customization, sync throttling, responsive design |
| **Phase 2** | Smart Collections, drag-drop move, deep recursive search, background Drive polling |
| **Future** | AI auto-tagging, OCR, expiry reminders, timeline view, sharing, version history, real-time sync |
