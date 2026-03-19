import AppError from '../utils/AppError.utils.js';
import { clearSessionCookie } from '../auth.session.js';
import { env } from '../env.js';

function errorMiddleware(err, _req, res, _next) {
  err.statusCode = err.statusCode || 500;
  err.status = err.status || 'error';

  // Special handling: if Google auth is revoked/broken, log the user out
  if (
    err.code === 'GOOGLE_AUTH_REVOKED' ||
    err.code === 'GOOGLE_REFRESH_TOKEN_MISSING' ||
    err.code === 'GOOGLE_REFRESH_TOKEN_INVALID' ||
    err.code === 'GOOGLE_REFRESH_TOKEN_EMPTY' ||
    err.code === 'GOOGLE_TOKEN_MISSING'
  ) {
    clearSessionCookie(res);
  }

  if (env.nodeEnv === 'development') {
    sendErrorDev(err, res);
  } else if (env.nodeEnv === 'production') {
    let error = err;
    if (err.name === 'JsonWebTokenError') error = handleJwtError();
    if (err.name === 'TokenExpiredError') error = handleJwtExpiredError();

    sendErrorProd(error, res);
  }
}

export default errorMiddleware;
const sendErrorDev = (err, res) => {
  res.status(err.statusCode).json({
    status: err.status,
    code: err.code || null,
    error: err,
    message: err.message,
    stack: err.stack,
  });
};

const sendErrorProd = (err, res) => {
  if (err.isOperational) {
    res.status(err.statusCode).json({
      status: err.status,
      code: err.code || null,
      message: err.message,
    });
  } else {
    console.error('-----------------ERROR🚩🚩🚩🚩----------------------');
    console.error(err);

    res.status(500).json({
      status: 'error',
      message: 'Something went very wrong',
    });
  }
};

// TODO: Added by gpt adjust to your need in future. Keeping it here for now
const handleJwtError = () => new AppError('Invalid token, please log in again', 401, 'JWT_INVALID');

const handleJwtExpiredError = () =>
  new AppError('Token expired, please log in again', 401, 'JWT_EXPIRED');
