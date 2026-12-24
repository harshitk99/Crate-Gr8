// npm run reset-password -- you@example.com "new password"
import { randomBytes, scryptSync } from 'node:crypto';
import { get, run } from '../server/db.js';
const [email, pass] = process.argv.slice(2);
if (!email || !pass || pass.length < 8) { console.error('Usage: npm run reset-password -- <email> "<new password, 8+ characters>"'); process.exit(1); }
const u = get('SELECT id FROM users WHERE email=?', email.toLowerCase());
if (!u) { console.error('No account with that email.'); process.exit(1); }
const salt = randomBytes(16);
run('UPDATE users SET pass=? WHERE id=?', `${salt.toString('hex')}:${scryptSync(pass, salt, 64).toString('hex')}`, u.id);
run('DELETE FROM sessions WHERE user_id=?', u.id);
console.log('Password changed. Every device has been signed out.');
