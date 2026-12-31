import { Pool } from 'pg';

const DATABASE_URL = process.env.DATABASE_URL;
const DATABASE_SSL = process.env.DATABASE_SSL === 'true' || process.env.PGSSLMODE === 'require';

export const postgresConfigured = Boolean(DATABASE_URL || process.env.PGHOST || process.env.PGDATABASE);

const pool = postgresConfigured ? new Pool({
  connectionString: DATABASE_URL,
  ssl: DATABASE_SSL ? { rejectUnauthorized: false } : undefined,
}) : null;

export async function ensurePostgresSchema(): Promise<void> {
  if (!pool) throw new Error('PostgreSQL is not configured. Set DATABASE_URL or PGHOST/PGDATABASE/PGUSER/PGPASSWORD.');
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_state (
      id TEXT PRIMARY KEY,
      data JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

export async function readPostgresState(): Promise<any | null> {
  if (!pool) throw new Error('PostgreSQL is not configured.');
  const result = await pool.query('SELECT data FROM app_state WHERE id = $1', ['main']);
  return result.rows.length ? result.rows[0].data : null;
}

export async function writePostgresState(data: any): Promise<void> {
  if (!pool) throw new Error('PostgreSQL is not configured.');
  await pool.query(`
    INSERT INTO app_state (id, data, updated_at)
    VALUES ($1, $2::jsonb, NOW())
    ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()
  `, ['main', JSON.stringify(data)]);
}
