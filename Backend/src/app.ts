import express, { Request, Response, NextFunction } from 'express';
import router from './routes';
import { loggingHandler } from './middleware/logging';
import { corsHandler } from './middleware/cors';
import { routeNotFound } from './middleware/route-not-found';
import cookieParser from 'cookie-parser';

export const createApp = () => {
  const app = express();

  // Render's proxies sit in front of the app, so without this req.ip is a proxy's
  // address and all visitors share one demo-session limit. The number of proxies
  // isn't documented, so this takes the first X-Forwarded-For entry. A client can
  // fake that entry: don't use req.ip for anything security-critical.
  app.set('trust proxy', true);

  app.use(corsHandler);
  app.use(express.json());
  app.use(cookieParser());
  app.use(loggingHandler);

  app.get('/', (_req, res) => {
    res.status(200).json({
      status: 'OK',
      message: 'RSS Backend is running',
    });
  });

  app.use('/', router);
  app.use(routeNotFound);

  app.use((err: Error, req: Request, res: Response, _next: NextFunction) => {
    console.error(`[ERROR] ${err.message}`);
    res.status(500).json({ error: 'Something went wrong!' });
  });

  return app;
};
