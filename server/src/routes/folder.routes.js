import { Router } from 'express';
import { prisma } from '../prisma.js';
import { requireAuth } from '../auth.session.js';
import createDriveClient from '../services/createDriveClient.services.js';
import AppError from '../utils/AppError.utils.js';

const router = Router();

/**
 * GET /api/folders/:id/contents
 * Returns the folder itself, its direct subfolders, and its files (with tags).
 * Primary navigation endpoint — all data served from DB.
 */

router.get('/:id/contents', requireAuth, async (req, res) => {
  const folder = await prisma.folder.findUnique({
    where: { id: req.params.id },
  });

  if (!folder || folder.user_id !== req.auth.sub) {
    throw new AppError('Folder not found', 404, 'FOLDER_NOT_FOUND');
  }

  const [subfolders, files] = await Promise.all([
    prisma.folder.findMany({
      where: { parent_id: req.params.id, user_id: req.auth.sub },
      orderBy: { name: 'asc' },
    }),
    prisma.file.findMany({
      where: { folder_id: req.params.id, user_id: req.auth.sub },
      include: {
        file_tags: {
          include: { tag: true },
        },
      },
      orderBy: { name: 'asc' },
    }),
  ]);

  // Flatten file_tags join rows into a plain tags array
  const shapedFiles = files.map(({ file_tags, ...file }) => ({
    ...file,
    tags: file_tags.map((ft) => ft.tag),
  }));

  res.json({ data: { folder, subfolders, files: shapedFiles } });
});

router.get('/:id/drive-contents', requireAuth, async (req, res) => {
  const folder = await prisma.folder.findUnique({
    where: { id: req.params.id },
  });

  if (!folder || folder.user_id !== req.auth.sub) {
    throw new AppError('Folder not found', 404, 'FOLDER_NOT_FOUND');
  }

  const drive = await createDriveClient(req.auth.sub);

  try {
    const parentMeta = await drive.files.get({
      fileId: folder.drive_folder_id,
      fields: 'id, name, mimeType, trashed, parents',
    });

    const { data } = await drive.files.list({
      q: `'${folder.drive_folder_id}' in parents and trashed = false`,
      fields: 'files(id, name, mimeType, createdTime, modifiedTime, size, webViewLink, iconLink)',
      orderBy: 'folder,name',
      pageSize: 100,
    });

    const items = data.files || [];

    res.json({
      data: {
        folder: {
          id: folder.id,
          drive_folder_id: folder.drive_folder_id,
          drive_name: parentMeta.data.name,
          mimeType: parentMeta.data.mimeType,
          trashed: parentMeta.data.trashed,
        },
        subfolders: items.filter((item) => item.mimeType === 'application/vnd.google-apps.folder'),
        files: items.filter((item) => item.mimeType !== 'application/vnd.google-apps.folder'),
      },
    });
  } catch (error) {
    if (error?.response?.data?.error?.code === 404) {
      throw new AppError('Folder not found in Google Drive', 404, 'DRIVE_FOLDER_NOT_FOUND');
    }
    throw error;
  }
});

/**
 * GET /api/folders/:id/breadcrumbs
 * Walks the parent chain from the given folder up to root.
 * Returns an ordered array: [root, ..., current folder].
 */
router.get('/:id/breadcrumbs', requireAuth, async (req, res) => {
  const breadcrumbs = [];
  let currentId = req.params.id;

  while (currentId) {
    const folder = await prisma.folder.findUnique({
      where: { id: currentId },
      select: { id: true, name: true, parent_id: true, user_id: true, is_root: true },
    });

    if (!folder || folder.user_id !== req.auth.sub) break;

    breadcrumbs.unshift({ id: folder.id, name: folder.name });

    if (folder.is_root) break;
    currentId = folder.parent_id;
  }

  res.json({ data: breadcrumbs });
});

/**
 * POST /api/folders
 * Creates a new folder inside an existing parent folder.
 * Drive first, DB second.
 */
router.post('/', requireAuth, async (req, res) => {
  const { name, parent_id } = req.body;

  if (!name || typeof name !== 'string' || !name.trim()) {
    throw new AppError('Folder name is required', 400, 'VALIDATION_ERROR');
  }
  if (!parent_id) {
    throw new AppError('parent_id is required', 400, 'VALIDATION_ERROR');
  }

  // Verify parent exists and belongs to this user
  const parent = await prisma.folder.findUnique({
    where: { id: parent_id },
  });

  if (!parent || parent.user_id !== req.auth.sub) {
    throw new AppError('Parent folder not found', 404, 'FOLDER_NOT_FOUND');
  }

  // Drive first
  const drive = await createDriveClient(req.auth.sub);
  const driveFolder = await drive.files.create({
    requestBody: {
      name: name.trim(),
      mimeType: 'application/vnd.google-apps.folder',
      parents: [parent.drive_folder_id],
    },
    fields: 'id',
  });

  // DB second
  const folder = await prisma.folder.create({
    data: {
      user_id: req.auth.sub,
      drive_folder_id: driveFolder.data.id,
      name: name.trim(),
      parent_id: parent_id,
      is_root: false,
    },
  });

  res.status(201).json({ data: folder });
});

/**
 * PATCH /api/folders/:id
 * Renames a folder. Drive first, DB second.
 */
router.patch('/:id', requireAuth, async (req, res) => {
  const { name } = req.body;

  if (!name || typeof name !== 'string' || !name.trim()) {
    throw new AppError('Folder name is required', 400, 'VALIDATION_ERROR');
  }

  const folder = await prisma.folder.findUnique({
    where: { id: req.params.id },
  });

  if (!folder || folder.user_id !== req.auth.sub) {
    throw new AppError('Folder not found', 404, 'FOLDER_NOT_FOUND');
  }
  if (folder.is_root) {
    throw new AppError('Cannot rename the root DocFlow folder', 400, 'CANNOT_MODIFY_ROOT');
  }

  // Drive first
  const drive = await createDriveClient(req.auth.sub);
  await drive.files.update({
    fileId: folder.drive_folder_id,
    requestBody: { name: name.trim() },
  });

  // DB second
  const updated = await prisma.folder.update({
    where: { id: req.params.id },
    data: { name: name.trim() },
  });

  res.json({ data: updated });
});

/**
 * DELETE /api/folders/:id
 * Deletes a folder and all its contents recursively.
 * Drive handles recursive deletion. DB CASCADE handles child folders, files, file_tags.
 * If Drive returns 404 the folder is already gone — clean up DB anyway.
 */
router.delete('/:id', requireAuth, async (req, res) => {
  const folder = await prisma.folder.findUnique({
    where: { id: req.params.id },
  });

  if (!folder || folder.user_id !== req.auth.sub) {
    throw new AppError('Folder not found', 404, 'FOLDER_NOT_FOUND');
  }
  if (folder.is_root) {
    throw new AppError('Cannot delete the root DocFlow folder', 400, 'CANNOT_MODIFY_ROOT');
  }

  // Drive first — 404 means already deleted, safe to proceed with DB cleanup
  const drive = await createDriveClient(req.auth.sub);
  try {
    await drive.files.delete({ fileId: folder.drive_folder_id });
  } catch (err) {
    const status = err?.response?.status ?? err?.code;
    if (status !== 404) throw err;
  }

  // DB delete — CASCADE removes all child folders → their files → file_tags
  await prisma.folder.delete({ where: { id: req.params.id } });

  res.json({ data: { deleted: true, id: req.params.id } });
});

export default router;
