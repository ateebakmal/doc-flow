import { Router } from 'express';
import { requireAuth } from '../auth.session.js';
import createDriveClient from '../services/createDriveClient.services.js';

const router = Router();

/**
 * GET /api/drive/list
 * Lists first 20 files (metadata) to test Drive access
 */
router.get('/list', requireAuth, async (req, res, next) => {
  try {
    const drive = await createDriveClient(req.auth.sub);
    const response = await drive.files.list({
      pageSize: 20,
      fields: 'files(id, name, mimeType, createdTime, parents)',
    });

    res.json({
      scope: 'drive.file — only files created by this app are visible',
      fileCount: response.data.files?.length || 0,
      files: response.data.files || [],
    });
  } catch (err) {
    next(err);
  }
});

export default router;
