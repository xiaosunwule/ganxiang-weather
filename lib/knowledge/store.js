import pg from "pg";

const { Pool } = pg;

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function normalizeRecord(row) {
  if (!row) return null;
  return {
    version: row.version,
    overlay: row.overlay || {},
    state: row.state || {},
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  };
}

function normalizeRelease(row) {
  if (!row) return null;
  return {
    version: row.version,
    publishedAt: row.published_at instanceof Date ? row.published_at.toISOString() : String(row.published_at),
    publishedBy: row.published_by,
    summary: row.summary || "",
    changes: row.changes || {},
  };
}

/**
 * Small PostgreSQL store for the reviewed source overlay and its check history.
 * The latest published overlay and current check state live in one atomic row;
 * every human-approved publication adds an immutable audit record.
 */
export function createPostgresKnowledgeStore({ connectionString, ssl, pool: sharedPool = null } = {}) {
  if (!sharedPool && !connectionString) throw new Error("DATABASE_URL is required for the PostgreSQL knowledge store");
  // Share the research pool when both services use the same database so a small
  // managed PostgreSQL plan is not consumed by two independent pools.
  const ownsPool = !sharedPool;
  const pool = sharedPool || new Pool({
    connectionString,
    ssl,
    max: Math.min(4, Math.max(1, Number(process.env.RESEARCH_DB_POOL_MAX) || 5)),
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: Number(process.env.RESEARCH_DB_CONNECTION_TIMEOUT_MS) || 8000,
    allowExitOnIdle: true,
  });

  async function init() {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS knowledge_meta (
        id SMALLINT PRIMARY KEY CHECK (id = 1),
        version TEXT NOT NULL,
        overlay JSONB NOT NULL DEFAULT '{}'::jsonb,
        state JSONB NOT NULL DEFAULT '{}'::jsonb,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS knowledge_releases (
        version TEXT PRIMARY KEY,
        published_at TIMESTAMPTZ NOT NULL,
        published_by TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        changes JSONB NOT NULL DEFAULT '{}'::jsonb
      )
    `);
  }

  async function writeRecord(client, record) {
    await client.query(
      `INSERT INTO knowledge_meta (id, version, overlay, state, updated_at)
       VALUES (1, $1, $2::jsonb, $3::jsonb, $4)
       ON CONFLICT (id) DO UPDATE SET
         version = EXCLUDED.version,
         overlay = EXCLUDED.overlay,
         state = EXCLUDED.state,
         updated_at = EXCLUDED.updated_at`,
      [record.version, JSON.stringify(record.overlay || {}), JSON.stringify(record.state || {}), record.updatedAt]
    );
  }

  return {
    async init() {
      await init();
    },
    async getRecord() {
      const result = await pool.query("SELECT version, overlay, state, updated_at FROM knowledge_meta WHERE id = 1");
      return normalizeRecord(result.rows[0]);
    },
    async saveRecord(record) {
      const client = await pool.connect();
      try {
        await writeRecord(client, record);
      } finally {
        client.release();
      }
    },
    async commitRelease({ record, release }) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await writeRecord(client, record);
        await client.query(
          `INSERT INTO knowledge_releases (version, published_at, published_by, summary, changes)
           VALUES ($1, $2, $3, $4, $5::jsonb)`,
          [release.version, release.publishedAt, release.publishedBy, release.summary || "", JSON.stringify(release.changes || {})]
        );
        await client.query("COMMIT");
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* ignore */ }
        throw error;
      } finally {
        client.release();
      }
    },
    async listReleases(limit = 20) {
      const result = await pool.query(
        "SELECT version, published_at, published_by, summary, changes FROM knowledge_releases ORDER BY published_at DESC, version DESC LIMIT $1",
        [Math.min(100, Math.max(1, Number(limit) || 20))]
      );
      return result.rows.map(normalizeRelease);
    },
    async ping() {
      const result = await pool.query("SELECT 1 AS ok");
      return result.rows[0]?.ok === 1;
    },
    async close() {
      if (ownsPool) await pool.end();
    },
  };
}

export function createMemoryKnowledgeStore(initial = null) {
  let record = initial ? clone(initial) : null;
  const releases = [];
  return {
    async init() {},
    async getRecord() {
      return record ? clone(record) : null;
    },
    async saveRecord(next) {
      record = clone(next);
    },
    async commitRelease({ record: nextRecord, release }) {
      record = clone(nextRecord);
      releases.unshift(clone(release));
    },
    async listReleases(limit = 20) {
      return releases.slice(0, Math.min(100, Math.max(1, Number(limit) || 20))).map(clone);
    },
    async ping() {
      return true;
    },
    async close() {},
  };
}
