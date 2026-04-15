import { connectDB } from './lib/db.js';
import dotenv from 'dotenv';

// Load .env if present
dotenv.config();

console.log('Testing MongoDB Connection...');
console.log('MONGODB_URI:', process.env.MONGODB_URI ? 'Set' : 'Not Set');

async function test() {
  try {
    const conn = await connectDB();
    console.log('✅ Connection Successful!');
    console.log(`Connected to host: ${conn.connection.host}`);
    console.log(`Database name: ${conn.connection.name}`);
    process.exit(0);
  } catch (err) {
    console.error('❌ Connection Failed!');
    console.error(err.message);
    process.exit(1);
  }
}

test();
