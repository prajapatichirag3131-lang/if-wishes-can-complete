const router = require('express').Router();
const db = require('../db');
const { authRequired } = require('../middleware/auth');

// GET /api/users/:id — public profile
router.get('/:id', async (req, res) => {
  try {
    const userRes = await db.query(
      'SELECT id,name,tagline,score,fulfilled,level,created_at FROM users WHERE id=$1',
      [req.params.id]
    );
    if (userRes.rows.length === 0)
      return res.status(404).json({ error: 'User not found' });

    const wishRes = await db.query(
      `SELECT id,text,category,status,is_priority,created_at FROM wishes
       WHERE user_id=$1 AND status!='removed' ORDER BY created_at DESC LIMIT 5`,
      [req.params.id]
    );

    res.json({ user: userRes.rows[0], wishes: wishRes.rows });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load profile' });
  }
});

// PATCH /api/users/me — update own profile
router.patch('/me', authRequired, async (req, res) => {
  try {
    const { name, tagline } = req.body;
    const result = await db.query(
      `UPDATE users SET
         name    = COALESCE($1, name),
         tagline = COALESCE($2, tagline)
       WHERE id=$3
       RETURNING id,name,email,tagline,score,fulfilled,level`,
      [name?.trim() || null, tagline?.trim() || null, req.user.id]
    );
    res.json({ user: result.rows[0] });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update profile' });
  }
});

// GET /api/users/me/notifications
router.get('/me/notifications', authRequired, async (req, res) => {
  try {
    const result = await db.query(
      `SELECT * FROM notifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT 20`,
      [req.user.id]
    );
    res.json({ notifications: result.rows });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load notifications' });
  }
});

// PATCH /api/users/me/notifications/read — mark all read
router.patch('/me/notifications/read', authRequired, async (req, res) => {
  try {
    await db.query('UPDATE notifications SET is_read=true WHERE user_id=$1', [req.user.id]);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to mark read' });
  }
});

// GET /api/users/me/notifications/unread-count
router.get('/me/notifications/unread-count', authRequired, async (req, res) => {
  try {
    const result = await db.query(
      'SELECT COUNT(*) FROM notifications WHERE user_id=$1 AND is_read=false',
      [req.user.id]
    );
    res.json({ count: parseInt(result.rows[0].count) });
  } catch (err) {
    res.status(500).json({ error: 'Failed to count notifications' });
  }
});

module.exports = router;
