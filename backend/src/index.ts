import express from 'express';
import cors from 'cors';
import morgan from 'morgan';

const app = express();
app.use(cors());
app.use(express.json());
app.use(morgan('dev'));

app.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

app.get('/projects', (_req, res) => {
  res.json({ projects: [] });
});

app.post('/launch', (req, res) => {
  const body = req.body;
  if (!body?.name || !body?.symbol) {
    return res.status(400).json({ error: 'name and symbol are required' });
  }
  return res.json({ ok: true, projectId: 'stub' });
});

const port = process.env.PORT || 4100;
app.listen(port, () => {
  console.log(`Backend listening on :${port}`);
});


