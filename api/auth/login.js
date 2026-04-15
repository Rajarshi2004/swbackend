import bcrypt from 'bcryptjs';
import { connectDB, User } from '../../lib/db.js';
import { signToken, handleCORS } from '../../lib/auth.js';

export default async function handler(req, res) {
  if (handleCORS(req, res)) return;
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  await connectDB();

  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password required' });
  }

  const user = await User.findOne({ email: email.toLowerCase() });
  if (!user) return res.status(401).json({ error: 'Invalid credentials' });

  const valid = await bcrypt.compare(password, user.password);
  if (!valid) return res.status(401).json({ error: 'Invalid credentials' });

  const token = signToken({ id: user._id, email: user.email, name: user.name });

  return res.status(200).json({
    token,
    user: { id: user._id, email: user.email, name: user.name },
  });
}
