require('dotenv').config();
const { pool } = require('./index');

const schema = `
  CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

  CREATE TABLE IF NOT EXISTS users (
    id          UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    name        TEXT NOT NULL,
    email       TEXT UNIQUE NOT NULL,
    password    TEXT NOT NULL,
    tagline     TEXT DEFAULT 'Wish Exchange member',
    score       INTEGER DEFAULT 0 NOT NULL,
    fulfilled   INTEGER DEFAULT 0 NOT NULL,
    level       TEXT DEFAULT 'newcomer' NOT NULL,
    created_at  TIMESTAMPTZ DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS wishes (
    id            UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    user_id       UUID REFERENCES users(id) ON DELETE CASCADE NOT NULL,
    text          TEXT NOT NULL,
    category      TEXT NOT NULL,
    status        TEXT DEFAULT 'open' NOT NULL,
    is_priority   BOOLEAN DEFAULT FALSE,
    priority_score INTEGER DEFAULT 0,
    created_at    TIMESTAMPTZ DEFAULT NOW(),
    updated_at    TIMESTAMPTZ DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS fulfillments (
    id           UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    wish_id      UUID REFERENCES wishes(id) ON DELETE CASCADE UNIQUE NOT NULL,
    fulfiller_id UUID REFERENCES users(id) ON DELETE SET NULL,
    text         TEXT NOT NULL,
    created_at   TIMESTAMPTZ DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id         UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    user_id    UUID REFERENCES users(id) ON DELETE CASCADE NOT NULL,
    type       TEXT NOT NULL,
    title      TEXT NOT NULL,
    body       TEXT NOT NULL,
    wish_id    UUID REFERENCES wishes(id) ON DELETE SET NULL,
    is_read    BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMPTZ DEFAULT NOW()
  );

  CREATE INDEX IF NOT EXISTS wishes_status_idx ON wishes(status);
  CREATE INDEX IF NOT EXISTS wishes_user_idx ON wishes(user_id);
  CREATE INDEX IF NOT EXISTS wishes_priority_idx ON wishes(is_priority DESC, priority_score DESC, created_at DESC);
  CREATE INDEX IF NOT EXISTS notifications_user_idx ON notifications(user_id, is_read);
`;

async function migrate() {
  const client = await pool.connect();
  try {
    console.log('Running migrations...');
    await client.query(schema);
    console.log('✅ Migration complete');
  } catch (err) {
    console.error('❌ Migration failed:', err.message);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

migrate();
