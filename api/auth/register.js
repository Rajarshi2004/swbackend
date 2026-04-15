import bcrypt from 'bcryptjs';
import { connectDB, User } from '../../lib/db.js';
import { signToken, handleCORS } from '../../lib/auth.js';

export default async function handler(req, res) {
  if (handleCORS(req, res)) return;
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  await connectDB();

  const { email, password, name } = req.body;

  if (!email || !password || !name) {
    return res.status(400).json({ error: 'Email, password and name are required' });
  }

  if (password.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters' });
  }

  const exists = await User.findOne({ email: email.toLowerCase() });
  if (exists) {
    return res.status(409).json({ error: 'Email already registered' });
  }

  const hashed = await bcrypt.hash(password, 12);
  const user = await User.create({
    email: email.toLowerCase(),
    password: hashed,
    name: name.trim(),
  });

  const token = signToken({ id: user._id, email: user.email, name: user.name });

  return res.status(201).json({
    token,
    user: { id: user._id, email: user.email, name: user.name },
  });
}
