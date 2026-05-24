import dotenv from 'dotenv';
dotenv.config();
import pkg from 'pg';
const { Pool } = pkg;

const DATABASE_URL = process.env.DATABASE_URL || '';
if (!DATABASE_URL) {
  console.error('❌ DATABASE_URL is not set');
  process.exit(1);
}

const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: /sslmode=require/i.test(DATABASE_URL) ? { rejectUnauthorized: false } : undefined
});

async function run() {
  console.log('⚡ Starting drop of legacy marketplace tables...');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const tablesToDrop = [
      'transactions',
      'system_settings',
      'rollbacks',
      'blocks',
      'credit_transactions',
      'reward_transactions'
    ];

    for (const table of tablesToDrop) {
      console.log(`Dropping table if exists: "${table}"...`);
      await client.query(`DROP TABLE IF EXISTS "${table}" CASCADE`);
    }

    await client.query('COMMIT');
    console.log('✅ Successfully dropped all legacy tables!');
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('❌ Error dropping legacy tables:', error);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

run();
