const router = require('express').Router();
const db = require('../db');
const { authRequired, authOptional } = require('../middleware/auth');
const { moderateWish, computeLevel } = require('../middleware/moderation');

const VALID_CATEGORIES = ['advice','creative','feedback','learning','support','ideas','other'];

// GET /api/wishes  — paginated feed with filter/sort
router.get('/', authOptional, async (req, res) => {
  try {
    const { category, status = 'open', page = 1, limit = 20 } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(limit);
    const params = [];
    const conditions = ['w.status != $1'];
    params.push('removed');

    if (status === 'open')      { conditions.push(`w.status = $${params.length+1}`); params.push('open'); }
    if (status === 'fulfilled') { conditions.push(`w.status = $${params.length+1}`); params.push('fulfilled'); }
    if (category && VALID_CATEGORIES.includes(category)) {
      conditions.push(`w.category = $${params.length+1}`); params.push(category);
    }

    const where = conditions.join(' AND ');
    const countRes = await db.query(`SELECT COUNT(*) FROM wishes w WHERE ${where}`, params);
    const total = parseInt(countRes.rows[0].count);

    params.push(parseInt(limit), offset);
    const result = await db.query(
      `SELECT
         w.id, w.text, w.category, w.status, w.is_priority, w.priority_score, w.created_at,
         u.id as user_id, u.name, u.score as user_score, u.level,
         f.id as fulfillment_id, f.text as fulfillment_text, f.created_at as fulfilled_at,
         fu.name as fulfiller_name
       FROM wishes w
       JOIN users u ON u.id = w.user_id
       LEFT JOIN fulfillments f ON f.wish_id = w.id
       LEFT JOIN users fu ON fu.id = f.fulfiller_id
       WHERE ${where}
       ORDER BY w.is_priority DESC, w.priority_score DESC, w.created_at DESC
       LIMIT $${params.length-1} OFFSET $${params.length}`,
      params
    );

    res.json({
      wishes: result.rows,
      pagination: { total, page: parseInt(page), limit: parseInt(limit), pages: Math.ceil(total / parseInt(limit)) }
    });
  } catch (err) {
    console.error('get wishes error:', err);
    res.status(500).json({ error: 'Failed to load wishes' });
  }
});

// GET /api/wishes/stats
router.get('/stats', async (req, res) => {
  try {
    const result = await db.query(`
      SELECT
        COUNT(*) FILTER (WHERE status != 'removed') as total,
        COUNT(*) FILTER (WHERE status = 'open')      as open,
        COUNT(*) FILTER (WHERE status = 'fulfilled') as fulfilled
      FROM wishes
    `);
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Failed to load stats' });
  }
});

// GET /api/wishes/my — current user's active wish
router.get('/my', authRequired, async (req, res) => {
  try {
    const result = await db.query(
      `SELECT w.*, f.text as fulfillment_text, f.created_at as fulfilled_at,
              fu.name as fulfiller_name
       FROM wishes w
       LEFT JOIN fulfillments f ON f.wish_id = w.id
       LEFT JOIN users fu ON fu.id = f.fulfiller_id
       WHERE w.user_id = $1 AND w.status != 'removed'
       ORDER BY w.created_at DESC LIMIT 1`,
      [req.user.id]
    );
    res.json({ wish: result.rows[0] || null });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load your wish' });
  }
});

// GET /api/wishes/:id
router.get('/:id', authOptional, async (req, res) => {
  try {
    const result = await db.query(
      `SELECT w.*, u.name, u.score as user_score, u.level,
              f.text as fulfillment_text, f.created_at as fulfilled_at,
              fu.name as fulfiller_name
       FROM wishes w
       JOIN users u ON u.id = w.user_id
       LEFT JOIN fulfillments f ON f.wish_id = w.id
       LEFT JOIN users fu ON fu.id = f.fulfiller_id
       WHERE w.id = $1 AND w.status != 'removed'`,
      [req.params.id]
    );
    if (result.rows.length === 0)
      return res.status(404).json({ error: 'Wish not found' });
    res.json({ wish: result.rows[0] });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load wish' });
  }
});

// POST /api/wishes — create a wish
router.post('/', authRequired, async (req, res) => {
  try {
    const { text, category } = req.body;

    // Validate category
    if (!category || !VALID_CATEGORIES.includes(category))
      return res.status(400).json({ error: 'Invalid category' });

    // Moderate content
    const mod = moderateWish(text || '');
    if (!mod.ok) return res.status(400).json({ error: mod.reason });

    // Check: user can only have 1 open wish at a time
    const existing = await db.query(
      `SELECT id FROM wishes WHERE user_id=$1 AND status='open'`,
      [req.user.id]
    );
    if (existing.rows.length > 0)
      return res.status(409).json({ error: 'You already have an open wish. Fulfill others first!' });

    // Check if user has score ≥ 2 for auto-priority
    const userRes = await db.query('SELECT score FROM users WHERE id=$1', [req.user.id]);
    const isPriority = userRes.rows[0]?.score >= 2;

    const result = await db.query(
      `INSERT INTO wishes (user_id, text, category, is_priority, priority_score)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [req.user.id, text.trim(), category, isPriority, isPriority ? 10 : 0]
    );

    res.status(201).json({ wish: result.rows[0] });
  } catch (err) {
    console.error('create wish error:', err);
    res.status(500).json({ error: 'Failed to create wish' });
  }
});

// POST /api/wishes/:id/fulfill — fulfill a wish
router.post('/:id/fulfill', authRequired, async (req, res) => {
  const client = await require('../db').pool.connect();
  try {
    await client.query('BEGIN');

    const { text } = req.body;
    if (!text || text.trim().length < 30)
      return res.status(400).json({ error: 'Fulfillment must be at least 30 characters' });

    // Load wish
    const wishRes = await client.query('SELECT * FROM wishes WHERE id=$1', [req.params.id]);
    if (wishRes.rows.length === 0) throw Object.assign(new Error('Wish not found'), { status: 404 });
    const wish = wishRes.rows[0];

    if (wish.status !== 'open')
      throw Object.assign(new Error('This wish is already fulfilled'), { status: 409 });
    if (wish.user_id === req.user.id)
      throw Object.assign(new Error('You cannot fulfill your own wish'), { status: 400 });

    // Insert fulfillment (trigger handles score + priority update in DB)
    const fulfillRes = await client.query(
      `INSERT INTO fulfillments (wish_id, fulfiller_id, text) VALUES ($1,$2,$3) RETURNING *`,
      [wish.id, req.user.id, text.trim()]
    );

    // Update wish status
    await client.query(`UPDATE wishes SET status='fulfilled', updated_at=NOW() WHERE id=$1`, [wish.id]);

    // Increment fulfiller score + count
    await client.query(
      `UPDATE users SET score=score+1, fulfilled=fulfilled+1 WHERE id=$1`,
      [req.user.id]
    );

    // Compute new level
    const userRes = await client.query('SELECT score FROM users WHERE id=$1', [req.user.id]);
    const newLevel = computeLevel(userRes.rows[0].score);
    await client.query('UPDATE users SET level=$1 WHERE id=$2', [newLevel, req.user.id]);

    // Boost fulfiller's own open wish priority
    await client.query(
      `UPDATE wishes SET is_priority=true, priority_score=priority_score+10
       WHERE user_id=$1 AND status='open'`,
      [req.user.id]
    );

    // Create notification for wish owner
    await client.query(
      `INSERT INTO notifications (user_id, type, title, body, wish_id)
       VALUES ($1,'wish_fulfilled','Your wish was fulfilled! ✦',
               'Someone just fulfilled your wish. Go check it out!', $2)`,
      [wish.user_id, wish.id]
    );

    await client.query('COMMIT');

    // Return updated fulfiller profile
    const updatedUser = await db.query(
      'SELECT id,name,email,tagline,score,fulfilled,level FROM users WHERE id=$1',
      [req.user.id]
    );

    res.status(201).json({
      fulfillment: fulfillRes.rows[0],
      user: updatedUser.rows[0]
    });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('fulfill error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Failed to fulfill wish' });
  } finally {
    client.release();
  }
});

// DELETE /api/wishes/:id — remove own wish
router.delete('/:id', authRequired, async (req, res) => {
  try {
    const result = await db.query(
      `UPDATE wishes SET status='removed' WHERE id=$1 AND user_id=$2 RETURNING id`,
      [req.params.id, req.user.id]
    );
    if (result.rows.length === 0)
      return res.status(404).json({ error: 'Wish not found or not yours' });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete wish' });
  }
});

module.exports = router;
