import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { env } from './env.js';

import authRoutes from './auth.routes.js';
import driveRoutes from './routes/drive.routes.js';
import folderRoutes from './routes/folder.routes.js';
import errorMiddleware from './middleware/error.middleware.js';
const app = express();

app.use(express.json());
app.use(cookieParser(env.cookieSecret));

app.use(
  cors({
    origin: env.clientUrl,
    credentials: true,
  })
);

app.get('/', (req, res) => {
  res.json({ success: true, message: 'DocFlow API is running' });
});

app.use('/api/auth', authRoutes);
app.use('/api/drive', driveRoutes);
app.use('/api/folders', folderRoutes);

// Global error handler must be last
app.use(errorMiddleware);

export default app;
