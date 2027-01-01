import 'dotenv/config';
import { createApp, ensureReady } from './server/app.js';

const PORT = Number(process.env.PORT) || 3001;
const app = createApp();

ensureReady()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`University Virtual Practical Lab API running on http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Failed to initialize server:', err);
    process.exit(1);
  });
