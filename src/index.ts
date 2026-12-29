import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { createServer, getServerPort } from '@devvit/web/server';
import api from './routes/api.ts';
import forms from './routes/forms.ts';
import menu from './routes/menu.ts';
import scheduler, { migrate } from './routes/scheduler.ts';
import settings from './routes/settings.ts';
import triggers from './routes/triggers.ts';

const app = new Hono();
// Old installs keep picks in one hash. Move them before any route reads or writes a week.
app.use('*', async (_c, next) => {
  await migrate();
  await next();
});
app.route('/api', api);
app.route('/internal/menu', menu);
app.route('/internal/form', forms);
app.route('/internal/scheduler', scheduler);
app.route('/internal/settings', settings);
app.route('/internal/triggers', triggers);

serve({ fetch: app.fetch, createServer, port: getServerPort() });
