require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

// ─── Security & middleware ───
app.use(helmet({ contentSecurityPolicy: false }));
app.use(compression());
app.use(cookieParser());
app.use(express.json({ limit: '10kb' }));
app.use(express.urlencoded({ extended: true }));

// CORS — allow all origins in dev, restrict in prod
app.use(cors({
  origin: process.env.ALLOWED_ORIGIN || '*',
  methods: ['GET','POST','PATCH','DELETE','OPTIONS'],
  allowedHeaders: ['Content-Type','Authorization'],
  credentials: true
}));

// Rate limiting
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,  // 15 min
  max: 100,
  message: { error: 'Too many requests. Please wait a few minutes.' }
});
const authLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,  // 1 hour
  max: 20,
  message: { error: 'Too many auth attempts. Please wait.' }
});

app.use('/api/', apiLimiter);
app.use('/api/auth/', authLimiter);

// ─── Routes ───
app.use('/api/auth',  require('./routes/auth'));
app.use('/api/wishes', require('./routes/wishes'));
app.use('/api/users',  require('./routes/users'));

// ─── Health check ───
app.get('/api/health', async (req, res) => {
  try {
    await require('./db').query('SELECT 1');
    res.json({ status: 'ok', db: 'connected', uptime: Math.floor(process.uptime()) });
  } catch (err) {
    res.status(503).json({ status: 'error', db: 'disconnected' });
  }
});

// ─── Serve frontend ───
app.use(express.static(path.join(__dirname, '../public')));
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/index.html'));
});

// ─── Error handler ───
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

// ─── Start ───
async function start() {
  try {
    // Run migrations on startup
    const { pool } = require('./db');
    const client = await pool.connect();
    await client.query('SELECT 1');
    client.release();
    console.log('✅ Database connected');

    // Auto-migrate in production
    if (process.env.AUTO_MIGRATE === 'true') {
      console.log('Running auto-migration...');
      const { execSync } = require('child_process');
      execSync('node src/db/migrate.js', { stdio: 'inherit' });
    }

    app.listen(PORT, '0.0.0.0', () => {
      console.log(`🚀 Wish Exchange server running on port ${PORT}`);
      console.log(`   ENV: ${process.env.NODE_ENV || 'development'}`);
    });
  } catch (err) {
    console.error('❌ Failed to start:', err.message);
    process.exit(1);
  }
}

start();
