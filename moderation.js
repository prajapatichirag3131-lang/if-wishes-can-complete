const BLOCKED = [
  'kill','murder','suicide','die','death','hurt','harm','weapon','bomb',
  'poison','blood','violence','rape','abuse','attack','destroy','gun',
  'knife','drug','illegal','steal','hack','exploit'
];

function moderateWish(text) {
  const lower = text.toLowerCase();
  const found = BLOCKED.find(w => lower.includes(w));
  if (found) return { ok: false, reason: `Wish contains disallowed content: "${found}"` };
  if (text.trim().length < 20) return { ok: false, reason: 'Wish is too short (min 20 chars)' };
  if (text.trim().length > 280) return { ok: false, reason: 'Wish is too long (max 280 chars)' };
  return { ok: true };
}

function computeLevel(score) {
  if (score >= 10) return 'guardian';
  if (score >= 5)  return 'contributor';
  if (score >= 2)  return 'helper';
  return 'newcomer';
}

module.exports = { moderateWish, computeLevel };
