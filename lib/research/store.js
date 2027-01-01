import pg from "pg";

const { Pool } = pg;
const RESEARCH_BALANCE_LOCK = 81127001;

function toSession(row) {
  if (!row) return null;
  return {
    sessionId: row.session_id,
    group: row.group_name,
    status: row.status,
    configVersion: row.config_version,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
    submittedAt: row.submitted_at ? (row.submitted_at instanceof Date ? row.submitted_at.toISOString() : String(row.submitted_at)) : null,
    data: row.data || {},
  };
}

function toEvent(row) {
  return {
    id: Number(row.id),
    sessionId: row.session_id,
    eventType: row.event_type,
    target: row.target || null,
    elapsedMs: row.elapsed_ms === null || row.elapsed_ms === undefined ? null : Number(row.elapsed_ms),
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
  };
}

/**
 * PostgreSQL-backed storage for anonymous research sessions.
 * The table schema is private to the research deployment; answers are stored as JSONB.
 */
export function createPostgresResearchStore({ connectionString, ssl } = {}) {
  if (!connectionString) throw new Error("RESEARCH_DATABASE_URL is required");
  const url = new URL(connectionString);
  const database = decodeURIComponent(url.pathname.replace(/^\//, ""));
  const privateHost = !url.hostname.includes(".");
  const configuredMax = Number(process.env.RESEARCH_DB_POOL_MAX) || 5;
  const pool = new Pool({
    host: url.hostname,
    port: Number(url.port || 5432),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database,
    ssl: ssl === false ? false : (ssl || (privateHost ? false : { rejectUnauthorized: false })),
    max: Math.min(20, Math.max(2, configuredMax)),
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: Number(process.env.RESEARCH_DB_CONNECT_TIMEOUT_MS) || 8000,
    query_timeout: 15000,
    allowExitOnIdle: true,
  });
  pool.on("error", () => {
    // Pool-level errors are handled at the request layer; never print credentials or row data.
  });

  async function init() {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS research_config (
        id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        version text NOT NULL,
        data jsonb NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS research_sessions (
        session_id text PRIMARY KEY,
        config_version text NOT NULL,
        group_name text NOT NULL CHECK (group_name IN ('tool', 'control')),
        status text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed')),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        submitted_at timestamptz,
        data jsonb NOT NULL DEFAULT '{}'::jsonb
      );
      CREATE INDEX IF NOT EXISTS research_sessions_created_idx ON research_sessions (created_at);
      CREATE TABLE IF NOT EXISTS research_events (
        id bigserial PRIMARY KEY,
        session_id text NOT NULL REFERENCES research_sessions(session_id) ON DELETE CASCADE,
        event_type text NOT NULL,
        target text,
        elapsed_ms integer,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS research_events_session_idx ON research_events (session_id);
    `);
  }

  async function getConfig() {
    const result = await pool.query("SELECT version, data FROM research_config WHERE id = 1");
    if (!result.rowCount) return null;
    return { version: result.rows[0].version, data: result.rows[0].data };
  }

  async function setConfig(version, data) {
    const result = await pool.query(
      `INSERT INTO research_config (id, version, data)
       VALUES (1, $1, $2::jsonb)
       ON CONFLICT (id) DO UPDATE SET version = EXCLUDED.version, data = EXCLUDED.data, updated_at = now()
       RETURNING version, data`,
      [version, JSON.stringify(data)],
    );
    return { version: result.rows[0].version, data: result.rows[0].data };
  }

  async function createSession({ sessionId, group, configVersion, data = {} }) {
    const result = await pool.query(
      `INSERT INTO research_sessions (session_id, config_version, group_name, data)
       VALUES ($1, $2, $3, $4::jsonb)
       RETURNING *`,
      [sessionId, configVersion, group, JSON.stringify(data)],
    );
    return toSession(result.rows[0]);
  }

  /**
   * 在同一事务内串行完成“计数 → 分组 → 写入”。
   * 500 人同时打开问卷时不会因并发读旧计数而全部分到同一组，
   * 也不需要每次把整张答卷表读回 Node 进程。
   */
  async function createBalancedSession({ sessionId, configVersion, data = {}, chooseGroup }) {
    if (typeof chooseGroup !== "function") throw new Error("chooseGroup is required");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock($1)", [RESEARCH_BALANCE_LOCK]);
      const counted = await client.query(`
        SELECT
          count(*) FILTER (WHERE group_name = 'tool')::int AS tool,
          count(*) FILTER (WHERE group_name = 'control')::int AS control
        FROM research_sessions
      `);
      const counts = {
        tool: Number(counted.rows[0]?.tool) || 0,
        control: Number(counted.rows[0]?.control) || 0,
      };
      const group = chooseGroup(counts);
      if (group !== "tool" && group !== "control") throw new Error("invalid research group");
      const result = await client.query(
        `INSERT INTO research_sessions (session_id, config_version, group_name, data)
         VALUES ($1, $2, $3, $4::jsonb)
         RETURNING *`,
        [sessionId, configVersion, group, JSON.stringify(data)],
      );
      await client.query("COMMIT");
      return toSession(result.rows[0]);
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { /* connection may already be gone */ }
      throw error;
    } finally {
      client.release();
    }
  }

  async function getSession(sessionId) {
    const result = await pool.query("SELECT * FROM research_sessions WHERE session_id = $1", [sessionId]);
    return result.rowCount ? toSession(result.rows[0]) : null;
  }

  async function updateSessionData(sessionId, patch, { status, submittedAt } = {}) {
    const sets = ["updated_at = now()"];
    const values = [sessionId];
    if (patch && typeof patch === "object") {
      values.push(JSON.stringify(patch));
      sets.push(`data = data || $${values.length}::jsonb`);
    }
    if (status) {
      values.push(status);
      sets.push(`status = $${values.length}`);
    }
    if (submittedAt) {
      values.push(submittedAt);
      sets.push(`submitted_at = $${values.length}`);
    }
    const result = await pool.query(
      `UPDATE research_sessions SET ${sets.join(", ")} WHERE session_id = $1 RETURNING *`,
      values,
    );
    return result.rowCount ? toSession(result.rows[0]) : null;
  }

  async function listSessions() {
    const result = await pool.query("SELECT * FROM research_sessions ORDER BY created_at ASC");
    return result.rows.map(toSession);
  }

  async function addEvent(sessionId, { eventType, target = null, elapsedMs = null }) {
    const result = await pool.query(
      `INSERT INTO research_events (session_id, event_type, target, elapsed_ms)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [sessionId, eventType, target, elapsedMs],
    );
    return toEvent(result.rows[0]);
  }

  async function listEvents() {
    const result = await pool.query("SELECT * FROM research_events ORDER BY id ASC");
    return result.rows.map(toEvent);
  }

  async function deleteSession(sessionId) {
    const result = await pool.query("DELETE FROM research_sessions WHERE session_id = $1 RETURNING session_id", [sessionId]);
    return result.rowCount > 0;
  }

  async function ping() {
    await pool.query("SELECT 1");
    return true;
  }

  async function close() {
    await pool.end();
  }

  return { kind: "postgres", pool, init, getConfig, setConfig, createSession, createBalancedSession, getSession, updateSessionData, listSessions, addEvent, listEvents, deleteSession, ping, close };
}

/**
 * Small in-memory store used only for unit tests and local browser QA fixtures.
 * Never used by the production main() when DATABASE_URL is configured.
 */
export function createMemoryResearchStore() {
  let config = null;
  const sessions = new Map();
  const events = [];
  let nextEventId = 1;
  const clone = (value) => structuredClone(value);

  return {
    kind: "memory",
    async init() {},
    async getConfig() { return config ? clone(config) : null; },
    async setConfig(version, data) { config = { version, data: clone(data) }; return clone(config); },
    async createSession({ sessionId, group, configVersion, data = {} }) {
      const now = new Date().toISOString();
      const session = { sessionId, group, status: "in_progress", configVersion, createdAt: now, updatedAt: now, submittedAt: null, data: clone(data) };
      sessions.set(sessionId, session);
      return clone(session);
    },
    async createBalancedSession({ sessionId, configVersion, data = {}, chooseGroup }) {
      const counts = { tool: 0, control: 0 };
      for (const session of sessions.values()) counts[session.group] += 1;
      const group = chooseGroup(counts);
      if (group !== "tool" && group !== "control") throw new Error("invalid research group");
      const now = new Date().toISOString();
      const session = { sessionId, group, status: "in_progress", configVersion, createdAt: now, updatedAt: now, submittedAt: null, data: clone(data) };
      sessions.set(sessionId, session);
      return clone(session);
    },
    async getSession(sessionId) { return sessions.has(sessionId) ? clone(sessions.get(sessionId)) : null; },
    async updateSessionData(sessionId, patch, { status, submittedAt } = {}) {
      const session = sessions.get(sessionId);
      if (!session) return null;
      if (patch && typeof patch === "object") session.data = { ...session.data, ...clone(patch) };
      if (status) session.status = status;
      if (submittedAt) session.submittedAt = submittedAt;
      session.updatedAt = new Date().toISOString();
      return clone(session);
    },
    async listSessions() { return [...sessions.values()].map(clone); },
    async addEvent(sessionId, { eventType, target = null, elapsedMs = null }) {
      if (!sessions.has(sessionId)) throw new Error("session not found");
      const event = { id: nextEventId++, sessionId, eventType, target, elapsedMs, createdAt: new Date().toISOString() };
      events.push(event);
      return clone(event);
    },
    async listEvents() { return events.map(clone); },
    async deleteSession(sessionId) { return sessions.delete(sessionId); },
    async ping() { return true; },
    async close() {},
  };
}
