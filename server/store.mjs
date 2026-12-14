import pg from 'pg'
import { createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { existsSync } from 'node:fs'
import { dirname, isAbsolute, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const scrypt = promisify(scryptCb)
const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const tokenSecret = process.env.JWT_SECRET
if (!tokenSecret) throw new Error('Set JWT_SECRET in the backend .env before starting the server.')
const secret = tokenSecret

const connectionString = process.env.DATABASE_URL
if (!connectionString) throw new Error('Set DATABASE_URL in the backend .env before starting the server. (PostgreSQL connection string, e.g. your Neon database URL.)')

function needsSsl(cs) {
  try {
    const url = new URL(cs)
    const host = url.hostname.toLowerCase()
    if (['localhost', '127.0.0.1', '::1'].includes(host)) return url.searchParams.get('sslmode') && url.searchParams.get('sslmode') !== 'disable' ? true : false
    return url.searchParams.get('sslmode') !== 'disable'
  } catch { return true }
}

/** Sanitized connection target (no credentials) for logs; kept under the old name for compatibility. */
export const databasePath = (() => {
  try { const url = new URL(connectionString); return `${url.protocol}//${url.host}${url.pathname}` }
  catch { return 'PostgreSQL (DATABASE_URL)' }
})()

export const pool = new pg.Pool({
  connectionString,
  ssl: needsSsl(connectionString) ? { rejectUnauthorized: false } : undefined,
  max: Number(process.env.PG_POOL_MAX ?? 10),
})
pool.on('error', error => console.error('PostgreSQL pool error:', error.message))

const queryAll = async (text, params = []) => (await pool.query(text, params)).rows
const queryOne = async (text, params = []) => (await pool.query(text, params)).rows[0] ?? null
const queryRun = async (text, params = []) => pool.query(text, params)

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'student' CHECK(role IN ('student','faculty')))`,
  `CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS password_reset_tokens(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, token_hash TEXT NOT NULL UNIQUE, expires_at INTEGER NOT NULL, created_at TEXT NOT NULL, used_at INTEGER)`,
  `CREATE TABLE IF NOT EXISTS profiles(id TEXT PRIMARY KEY, user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE, data TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, student_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE, data TEXT NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, status TEXT NOT NULL, data TEXT NOT NULL, cancel_requested INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS milestone_progress(project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, week INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('planned','in-progress','half-done','done')), updated_at TEXT NOT NULL, PRIMARY KEY(project_id,week))`,
  `CREATE TABLE IF NOT EXISTS mentor_messages(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, role TEXT NOT NULL CHECK(role IN ('student','mentor')), text TEXT NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS reports(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK(kind IN ('synopsis','methodology','progress','final')), content TEXT NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS mentor_summaries(project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, data TEXT NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS faculty_profiles(user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, specializations TEXT NOT NULL DEFAULT '[]', capacity INTEGER NOT NULL DEFAULT 15, department TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS project_mentors(project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, faculty_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, method TEXT NOT NULL CHECK(method IN ('auto','manual')), assigned_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS faculty_notes(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, faculty_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, text TEXT NOT NULL, created_at TEXT NOT NULL, seq BIGINT GENERATED ALWAYS AS IDENTITY)`,
  `CREATE TABLE IF NOT EXISTS doubt_sessions(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, faculty_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, topic TEXT NOT NULL, scheduled_at TEXT NOT NULL, student_decision TEXT NOT NULL DEFAULT 'pending' CHECK(student_decision IN ('pending','accepted','rejected')), faculty_decision TEXT NOT NULL DEFAULT 'pending' CHECK(faculty_decision IN ('pending','accepted','rejected')), completed_at TEXT, requested_scheduled_at TEXT, change_request_status TEXT NOT NULL DEFAULT 'none' CHECK(change_request_status IN ('none','pending')), created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS doubt_session_notifications(id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES doubt_sessions(id) ON DELETE CASCADE, recipient_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, actor_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, event TEXT NOT NULL CHECK(event IN ('scheduled','accepted','rejected','completed','change_requested','change_accepted','change_rejected')), message TEXT NOT NULL, created_at TEXT NOT NULL, read_at TEXT)`,
  `CREATE INDEX IF NOT EXISTS ix_projects_student ON projects(student_id)`,
  `CREATE INDEX IF NOT EXISTS ix_runs_project ON runs(project_id)`,
  `CREATE INDEX IF NOT EXISTS ix_mentor_messages_project ON mentor_messages(project_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS ix_reports_project ON reports(project_id, created_at)`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'student'`,
  `ALTER TABLE doubt_sessions ADD COLUMN IF NOT EXISTS requested_scheduled_at TEXT`,
  `ALTER TABLE doubt_sessions ADD COLUMN IF NOT EXISTS change_request_status TEXT NOT NULL DEFAULT 'none'`,
  `ALTER TABLE faculty_profiles ADD COLUMN IF NOT EXISTS department TEXT NOT NULL DEFAULT ''`,
  `UPDATE doubt_sessions SET faculty_decision='accepted' WHERE faculty_decision='pending'`,
]

async function initDatabase() {
  for (const statement of SCHEMA_STATEMENTS) await pool.query(statement)
  await migrateLegacySqliteIfNeeded()
}

// ── One-time legacy migration ──
// When PostgreSQL is empty and the old SQLite database (server/data/projectmentor.sqlite)
// still exists, copy its rows over once, in foreign-key order. Skipped when the
// connection targets a non-default schema (e.g. per-test schemas via search_path)
// or when STRATUM_DISABLE_LEGACY_SQLITE_MIGRATION=1. The SQLite file is only read.
const MIGRATION_COLUMNS = {
  users: ['id', 'name', 'email', 'password_hash', 'created_at', 'role'],
  sessions: ['id', 'user_id', 'expires_at'],
  password_reset_tokens: ['id', 'user_id', 'token_hash', 'expires_at', 'created_at', 'used_at'],
  profiles: ['id', 'user_id', 'data'],
  projects: ['id', 'student_id', 'data', 'created_at'],
  runs: ['id', 'project_id', 'status', 'data', 'cancel_requested', 'created_at'],
  milestone_progress: ['project_id', 'week', 'status', 'updated_at'],
  mentor_messages: ['id', 'project_id', 'role', 'text', 'created_at'],
  reports: ['id', 'project_id', 'kind', 'content', 'created_at'],
  mentor_summaries: ['project_id', 'data', 'created_at'],
  faculty_profiles: ['user_id', 'specializations', 'capacity', 'department'],
  project_mentors: ['project_id', 'faculty_id', 'method', 'assigned_at'],
  faculty_notes: ['id', 'project_id', 'faculty_id', 'text', 'created_at'],
  doubt_sessions: ['id', 'project_id', 'faculty_id', 'topic', 'scheduled_at', 'student_decision', 'faculty_decision', 'completed_at', 'requested_scheduled_at', 'change_request_status', 'created_at', 'updated_at'],
  doubt_session_notifications: ['id', 'session_id', 'recipient_id', 'actor_id', 'event', 'message', 'created_at', 'read_at'],
}
const MIGRATION_ORDER = ['users', 'profiles', 'faculty_profiles', 'projects', 'runs', 'milestone_progress', 'mentor_messages', 'reports', 'mentor_summaries', 'project_mentors', 'faculty_notes', 'sessions', 'password_reset_tokens', 'doubt_sessions', 'doubt_session_notifications']

async function migrateLegacySqliteIfNeeded() {
  if (process.env.STRATUM_DISABLE_LEGACY_SQLITE_MIGRATION === '1') return
  try { if (new URL(connectionString).searchParams.get('options')?.includes('search_path')) return } catch {}
  const configured = process.env.LEGACY_SQLITE_PATH
  const legacyPath = configured ? (isAbsolute(configured) ? configured : resolve(projectRoot, configured)) : resolve(projectRoot, 'server/data/projectmentor.sqlite')
  if (!existsSync(legacyPath)) return
  const existing = await pool.query('SELECT COUNT(*)::int AS n FROM users')
  if (Number(existing.rows[0].n) > 0) return
  const { DatabaseSync } = await import('node:sqlite')
  const legacy = new DatabaseSync(legacyPath, { readOnly: true })
  const client = await pool.connect()
  let migrated = 0
  try {
    await client.query('BEGIN')
    const tables = new Set(legacy.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name))
    for (const table of MIGRATION_ORDER) {
      if (!tables.has(table)) continue
      const present = new Set(legacy.prepare(`PRAGMA table_info(${table})`).all().map(column => column.name))
      const columns = MIGRATION_COLUMNS[table].filter(column => present.has(column))
      const rows = legacy.prepare(`SELECT * FROM ${table}`).all()
      const placeholders = columns.map((_, index) => `$${index + 1}`).join(',')
      for (const row of rows) {
        await client.query(`INSERT INTO ${table}(${columns.join(',')}) VALUES(${placeholders}) ON CONFLICT DO NOTHING`, columns.map(column => row[column] ?? null))
        migrated += 1
      }
    }
    await client.query('COMMIT')
    if (migrated) console.log(`Migrated ${migrated} legacy SQLite rows from ${legacyPath} into PostgreSQL.`)
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
    legacy.close()
  }
}

await initDatabase()

const now = () => new Date().toISOString()
const id = (prefix) => `${prefix}_${randomBytes(16).toString('hex')}`
const b64 = (value) => Buffer.from(value).toString('base64url')

async function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  const derived = await scrypt(password, salt, 64)
  return `${salt}:${Buffer.from(derived).toString('hex')}`
}
async function verifyPassword(password, stored) {
  const [salt, digest] = stored.split(':')
  const candidate = Buffer.from((await hashPassword(password, salt)).split(':')[1], 'hex')
  const expected = Buffer.from(digest, 'hex')
  return candidate.length === expected.length && timingSafeEqual(candidate, expected)
}

export async function register({ name, email, password, role = 'student' }) {
  const normalized = email.trim().toLowerCase()
  const user = { id: id('usr'), name: name.trim(), email: normalized, createdAt: now(), role }
  try { await queryRun('INSERT INTO users(id, name, email, password_hash, created_at, role) VALUES ($1, $2, $3, $4, $5, $6)', [user.id, user.name, user.email, await hashPassword(password), user.createdAt, user.role]) }
  catch (error) { if (error.code === '23505' || String(error).includes('UNIQUE')) throw Object.assign(new Error('An account with this email already exists.'), { status: 409 }); throw error }
  return createSession(user)
}

export async function login({ email, password }) {
  const row = await queryOne('SELECT * FROM users WHERE email = $1', [email.trim().toLowerCase()])
  if (!row || !(await verifyPassword(password, row.password_hash))) throw Object.assign(new Error('Email or password is incorrect.'), { status: 401 })
  return createSession({ id: row.id, name: row.name, email: row.email, createdAt: row.created_at, role: row.role })
}

/** Save only a hash of a random, short-lived reset token. expiresAt is epoch seconds; unknown email returns null. */
export async function createPasswordResetToken(email, tokenHash, expiresAt) {
  const normalized = email.trim().toLowerCase()
  const user = await queryOne('SELECT id,name,email FROM users WHERE email=$1', [normalized])
  if (!user) return null
  await queryRun('DELETE FROM password_reset_tokens WHERE user_id=$1', [user.id])
  await queryRun('INSERT INTO password_reset_tokens(id,user_id,token_hash,expires_at,created_at) VALUES($1,$2,$3,$4,$5)',
    [id('prt'), user.id, tokenHash, expiresAt, now()])
  return user
}

export async function discardPasswordResetToken(tokenHash) {
  await queryRun('DELETE FROM password_reset_tokens WHERE token_hash=$1 AND used_at IS NULL', [tokenHash])
}

/** Consume a valid token once, update the scrypt password hash, and revoke sessions and reset links. */
export async function resetPasswordWithToken(tokenHash, password) {
  const candidate = await queryOne('SELECT id,user_id AS "userId" FROM password_reset_tokens WHERE token_hash=$1 AND used_at IS NULL AND expires_at>$2', [tokenHash, Math.floor(Date.now() / 1000)])
  if (!candidate) throw Object.assign(new Error('This reset link is invalid or has expired. Request a new one.'), { status: 400 })
  const passwordHash = await hashPassword(password)
  const usedAt = Math.floor(Date.now() / 1000)
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const consumed = await client.query('UPDATE password_reset_tokens SET used_at=$1 WHERE id=$2 AND used_at IS NULL AND expires_at>$3', [usedAt, candidate.id, usedAt])
    if (consumed.rowCount !== 1) throw Object.assign(new Error('This reset link is invalid or has expired. Request a new one.'), { status: 400 })
    await client.query('UPDATE users SET password_hash=$1 WHERE id=$2', [passwordHash, candidate.userId])
    await client.query('DELETE FROM sessions WHERE user_id=$1', [candidate.userId])
    await client.query('DELETE FROM password_reset_tokens WHERE user_id=$1', [candidate.userId])
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

async function createSession(user) {
  const sessionId = id('ses')
  const exp = Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60
  await queryRun('INSERT INTO sessions(id, user_id, expires_at) VALUES ($1, $2, $3)', [sessionId, user.id, exp])
  const header = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const payload = b64(JSON.stringify({ sub: user.id, sid: sessionId, exp }))
  const unsigned = `${header}.${payload}`
  const signature = createHmac('sha256', secret).update(unsigned).digest('base64url')
  return { user, token: `${unsigned}.${signature}` }
}

export async function authenticate(request) {
  const token = request.headers.authorization?.match(/^Bearer (.+)$/i)?.[1]
  if (!token) throw Object.assign(new Error('Please sign in to continue.'), { status: 401 })
  try {
    const [header, payload, signature] = token.split('.')
    const unsigned = `${header}.${payload}`
    const expected = createHmac('sha256', secret).update(unsigned).digest()
    const actual = Buffer.from(signature, 'base64url')
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new Error('signature')
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString())
    const session = await queryOne('SELECT * FROM sessions WHERE id=$1 AND user_id=$2', [claims.sid, claims.sub])
    const user = await queryOne('SELECT id,name,email,created_at AS "createdAt",role FROM users WHERE id=$1', [claims.sub])
    if (!session || !user || session.expires_at < Date.now() / 1000 || claims.exp < Date.now() / 1000) throw new Error('expired')
    return user
  } catch { throw Object.assign(new Error('Your session is invalid or expired. Please sign in again.'), { status: 401 }) }
}

export async function logout(request) {
  const token = request.headers.authorization?.match(/^Bearer (.+)$/i)?.[1]
  if (token) { try { const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()); await queryRun('DELETE FROM sessions WHERE id=$1', [claims.sid]) } catch {} }
}

export async function saveProfile(user, data) {
  const prior = await queryOne('SELECT id,data FROM profiles WHERE user_id=$1', [user.id])
  const profile = { ...data, id: prior?.id ?? id('stu'), userId: user.id, createdAt: prior ? JSON.parse(prior.data).createdAt : now(), updatedAt: now() }
  await queryRun('INSERT INTO profiles(id,user_id,data) VALUES($1,$2,$3) ON CONFLICT(user_id) DO UPDATE SET data=EXCLUDED.data', [profile.id, user.id, JSON.stringify(profile)])
  return profile
}
export async function getProfile(user) { const row = await queryOne('SELECT data FROM profiles WHERE user_id=$1', [user.id]); return row ? JSON.parse(row.data) : null }
export async function ownsProfile(user, studentId) { return queryOne('SELECT id FROM profiles WHERE id=$1 AND user_id=$2', [studentId, user.id]) }
export async function createProject(data) { const project = { ...data, id: id('prj'), createdAt: now() }; await queryRun('INSERT INTO projects(id,student_id,data,created_at) VALUES($1,$2,$3,$4)', [project.id, project.studentId, JSON.stringify(project), project.createdAt]); return project }
export async function getProject(user, projectId) { const row = await queryOne('SELECT p.data FROM projects p JOIN profiles s ON s.id=p.student_id WHERE p.id=$1 AND s.user_id=$2', [projectId, user.id]); return row ? JSON.parse(row.data) : null }
/** The student's own project with the name of its faculty mentor, for the project page. */
export async function getProjectWithMentor(user, projectId) { const project = await getProject(user, projectId); return project ? { ...project, mentorName: (await getMentor(projectId))?.name ?? null } : null }
export async function getMilestoneProgress(user, projectId) {
  return queryAll('SELECT mp.week,mp.status,mp.updated_at AS "updatedAt" FROM milestone_progress mp JOIN projects p ON p.id=mp.project_id JOIN profiles s ON s.id=p.student_id WHERE mp.project_id=$1 AND s.user_id=$2 ORDER BY mp.week', [projectId, user.id])
}
export async function setMilestoneProgress(user, projectId, week, status) {
  const stamp = now()
  await queryRun(`INSERT INTO milestone_progress(project_id,week,status,updated_at) VALUES($1,$2,$3,$4)
    ON CONFLICT(project_id,week) DO UPDATE SET status=EXCLUDED.status,updated_at=EXCLUDED.updated_at`, [projectId, week, status, stamp])
  return { week, status, updatedAt: stamp }
}
export async function setLatestRun(projectId, runId) { const row = await queryOne('SELECT data FROM projects WHERE id=$1', [projectId]); if (row) { const project = JSON.parse(row.data); project.latestRunId = runId; await queryRun('UPDATE projects SET data=$1 WHERE id=$2', [JSON.stringify(project), projectId]) } }
/** Point at a new blueprint only after it completed, and never let an older concurrent run replace a newer result. */
export async function setLatestRunIfNewest(projectId, runId) {
  const projectRow = await queryOne('SELECT data FROM projects WHERE id=$1', [projectId])
  const candidate = await queryOne('SELECT created_at AS "createdAt",status,data FROM runs WHERE id=$1 AND project_id=$2', [runId, projectId])
  if (!projectRow || !candidate || candidate.status !== 'completed' || !JSON.parse(candidate.data).results) return false
  const project = JSON.parse(projectRow.data)
  const current = project.latestRunId ? await queryOne('SELECT created_at AS "createdAt" FROM runs WHERE id=$1 AND project_id=$2', [project.latestRunId, projectId]) : null
  if (current && current.createdAt > candidate.createdAt) return false
  project.latestRunId = runId
  await queryRun('UPDATE projects SET data=$1 WHERE id=$2', [JSON.stringify(project), projectId])
  return true
}
export async function listProjects(user, studentId) { return (await queryAll('SELECT p.data FROM projects p JOIN profiles s ON s.id=p.student_id WHERE s.user_id=$1 AND s.id=$2 ORDER BY p.created_at DESC', [user.id, studentId])).map(row => JSON.parse(row.data)) }
export async function saveRun(run) { await queryRun('INSERT INTO runs(id,project_id,status,data,created_at) VALUES($1,$2,$3,$4,$5) ON CONFLICT(id) DO UPDATE SET status=EXCLUDED.status,data=EXCLUDED.data', [run.id, run.projectId, run.status, JSON.stringify(run), run.createdAt]) }
export async function getRun(user, runId) { const row = await queryOne('SELECT r.data FROM runs r JOIN projects p ON p.id=r.project_id JOIN profiles s ON s.id=p.student_id WHERE r.id=$1 AND s.user_id=$2', [runId, user.id]); return row ? JSON.parse(row.data) : null }
export async function requestCancel(user, runId) { return (await queryRun("UPDATE runs SET cancel_requested=1 WHERE id=$1 AND project_id IN (SELECT p.id FROM projects p JOIN profiles s ON s.id=p.student_id WHERE s.user_id=$2) AND status IN ('queued','running')", [runId, user.id])).rowCount > 0 }
export async function isCancelled(runId) { return Boolean((await queryOne('SELECT cancel_requested FROM runs WHERE id=$1', [runId]))?.cancel_requested) }
export async function deleteProject(user, projectId) { return (await queryRun('DELETE FROM projects WHERE id=$1 AND student_id IN (SELECT id FROM profiles WHERE user_id=$2)', [projectId, user.id])).rowCount > 0 }

export async function saveMentorMessage(user, projectId, role, text) {
  const project = await getProject(user, projectId)
  if (!project) throw Object.assign(new Error('Project not found.'), { status: 404 })
  const message = { id: id('msg'), projectId, role, text, createdAt: now() }
  await queryRun('INSERT INTO mentor_messages(id, project_id, role, text, created_at) VALUES($1, $2, $3, $4, $5)',
    [message.id, message.projectId, message.role, message.text, message.createdAt])
  return message
}

export async function saveFacultyMentorMessage(projectId, text, facultyId) {
  if (facultyId) await assertFacultyProjectAccess(facultyId, projectId)
  else if (!(await queryOne('SELECT id FROM projects WHERE id=$1', [projectId]))) throw Object.assign(new Error('Project not found.'), { status: 404 })
  const message = { id: id('msg'), projectId, role: 'mentor', text, createdAt: now() }
  await queryRun('INSERT INTO mentor_messages(id, project_id, role, text, created_at) VALUES($1, $2, $3, $4, $5)',
    [message.id, message.projectId, message.role, message.text, message.createdAt])
  return message
}

export async function getMentorMessages(user, projectId) {
  const project = await getProject(user, projectId)
  if (!project) throw Object.assign(new Error('Project not found.'), { status: 404 })
  return queryAll('SELECT id, project_id AS "projectId", role, text, created_at AS "createdAt" FROM mentor_messages WHERE project_id = $1 ORDER BY created_at ASC',
    [projectId])
}

export async function saveReport(user, projectId, kind, content) {
  const project = await getProject(user, projectId)
  if (!project) throw Object.assign(new Error('Project not found.'), { status: 404 })
  const report = { id: id('rep'), projectId, kind, content, createdAt: now() }
  await queryRun('INSERT INTO reports(id, project_id, kind, content, created_at) VALUES($1, $2, $3, $4, $5)',
    [report.id, report.projectId, report.kind, report.content, report.createdAt])
  return report
}

export async function listReports(user, projectId) {
  const project = await getProject(user, projectId)
  if (!project) throw Object.assign(new Error('Project not found.'), { status: 404 })
  return queryAll('SELECT id, project_id AS "projectId", kind, content, created_at AS "createdAt" FROM reports WHERE project_id = $1 ORDER BY created_at DESC',
    [projectId])
}

export async function listFacultyReports(projectId, facultyId) {
  if (facultyId) await assertFacultyProjectAccess(facultyId, projectId)
  else if (!(await queryOne('SELECT id FROM projects WHERE id=$1', [projectId]))) throw Object.assign(new Error('Project not found.'), { status: 404 })
  return queryAll('SELECT id, project_id AS "projectId", kind, content, created_at AS "createdAt" FROM reports WHERE project_id = $1 ORDER BY created_at DESC',
    [projectId])
}

export async function getReport(user, reportId) {
  const row = await queryOne(`SELECT r.id, r.project_id AS "projectId", r.kind, r.content, r.created_at AS "createdAt"
    FROM reports r
    JOIN projects p ON p.id = r.project_id
    JOIN profiles s ON s.id = p.student_id
    WHERE r.id = $1 AND s.user_id = $2`, [reportId, user.id])
  return row ?? null
}

// ── Domain authorization: a faculty member may only access students whose project
// domain matches at least one of their registered specializations. The faculty
// identity and specializations always come from the database (the authenticated
// user id), never from client-supplied values. No specializations means no access. ──
export const PROJECT_DOMAINS = ['ai_ml', 'web', 'mobile', 'iot', 'data', 'other']
export const DOMAIN_ACCESS_MESSAGE = 'This student belongs to a domain outside your registered specialization. You can only conduct sessions for students within your assigned domains.'
const DOMAIN_ALIASES = {
  ai_ml: 'ai_ml', aiml: 'ai_ml', ai: 'ai_ml', ml: 'ai_ml',
  artificial_intelligence: 'ai_ml', machine_learning: 'ai_ml', deep_learning: 'ai_ml',
  web: 'web', web_application: 'web', web_applications: 'web', web_app: 'web', web_apps: 'web',
  full_stack: 'web', fullstack: 'web', frontend: 'web', front_end: 'web', backend: 'web', back_end: 'web',
  mobile: 'mobile', mobile_application: 'mobile', mobile_applications: 'mobile', mobile_app: 'mobile', android: 'mobile', ios: 'mobile',
  iot: 'iot', internet_of_things: 'iot',
  data: 'data', data_science: 'data', datascience: 'data', data_analytics: 'data', analytics: 'data',
  other: 'other',
}
/** Canonical domain code for a stored/free-text domain value; '' for missing or non-text values. */
export function normalizeDomain(value) {
  if (typeof value !== 'string') return ''
  const cleaned = value.trim().toLowerCase().replace(/[\s/-]+/g, '_')
  return DOMAIN_ALIASES[cleaned] ?? cleaned
}
/** Canonical, de-duplicated specializations; invalid entries are dropped, never widened. */
export function normalizeSpecializations(values) {
  if (!Array.isArray(values)) return []
  return [...new Set(values.map(normalizeDomain).filter(domain => PROJECT_DOMAINS.includes(domain)))]
}
function parseSpecializations(raw) {
  try { return normalizeSpecializations(JSON.parse(raw ?? '[]')) }
  catch { return [] }
}
/** The faculty member's currently saved specializations, read fresh from the database. */
export async function facultySpecializationSet(facultyId) {
  const row = await queryOne('SELECT specializations FROM faculty_profiles WHERE user_id=$1', [facultyId])
  return new Set(row ? parseSpecializations(row.specializations) : [])
}
export async function canFacultyAccessDomain(facultyId, domain) {
  const specializations = await facultySpecializationSet(facultyId)
  return specializations.size > 0 && specializations.has(normalizeDomain(domain))
}
export async function assertFacultyDomainAccess(facultyId, domain) {
  if (!(await canFacultyAccessDomain(facultyId, domain))) throw Object.assign(new Error(DOMAIN_ACCESS_MESSAGE), { status: 403 })
}
/** Loads a project detail only when it exists and its domain is within the faculty member's specializations. */
export async function assertFacultyProjectAccess(facultyId, projectId) {
  const detail = await getAnyProject(projectId)
  if (!detail) throw Object.assign(new Error('Project not found.'), { status: 404 })
  await assertFacultyDomainAccess(facultyId, detail.project.domain)
  return detail
}
function domainMatchesSpecs(specializations, domain) {
  return specializations.size > 0 && specializations.has(normalizeDomain(domain))
}

// ── Faculty monitoring: read-only views across every student. Callers must check the faculty role first. ──
const parse = (row) => (row ? JSON.parse(row.data) : null)

async function facultyProjectRow(row) {
  const project = JSON.parse(row.data)
  const [runRow, progress, lastMessage, lastCheckIn, summary, mentor] = await Promise.all([
    project.latestRunId ? queryOne('SELECT data FROM runs WHERE id=$1', [project.latestRunId]) : null,
    queryAll('SELECT week,status,updated_at AS "updatedAt" FROM milestone_progress WHERE project_id=$1 ORDER BY week', [project.id]),
    queryOne("SELECT created_at AS \"createdAt\" FROM mentor_messages WHERE project_id=$1 AND role='student' ORDER BY created_at DESC LIMIT 1", [project.id]),
    queryOne("SELECT created_at AS \"createdAt\" FROM mentor_messages WHERE project_id=$1 AND role='student' AND text LIKE 'Weekly check-in%' ORDER BY created_at DESC LIMIT 1", [project.id]),
    getMentorSummary(project.id),
    getMentor(project.id),
  ])
  const profile = JSON.parse(row.profile)
  return {
    project,
    student: { id: profile.id, name: row.name || profile.name, email: row.email, rollNumber: profile.rollNumber ?? null, course: profile.course, year: profile.year, weeklyHours: profile.weeklyHours },
    run: parse(runRow),
    progress,
    lastMessageAt: lastMessage?.createdAt ?? null,
    lastCheckInAt: lastCheckIn?.createdAt ?? null,
    summary,
    mentor,
  }
}

const FACULTY_PROJECTS = `SELECT p.data, s.data AS profile, u.name, u.email FROM projects p
  JOIN profiles s ON s.id = p.student_id JOIN users u ON u.id = s.user_id`

export async function listAllProjects() {
  const rows = await queryAll(`${FACULTY_PROJECTS} ORDER BY p.created_at DESC`)
  return Promise.all(rows.map(facultyProjectRow))
}

/** Every project whose domain matches one of this faculty member's saved specializations (any one match is enough). */
export async function listProjectsForFaculty(facultyId) {
  const specializations = await facultySpecializationSet(facultyId)
  if (!specializations.size) return []
  const rows = await queryAll(`${FACULTY_PROJECTS} ORDER BY p.created_at DESC`)
  return Promise.all(rows.filter(row => domainMatchesSpecs(specializations, JSON.parse(row.data).domain)).map(facultyProjectRow))
}

export async function getAnyProject(projectId) {
  const row = await queryOne(`${FACULTY_PROJECTS} WHERE p.id = $1`, [projectId])
  if (!row) return null
  const detail = await facultyProjectRow(row)
  const [checkIns, notes, recentMessages] = await Promise.all([
    queryAll("SELECT id, project_id AS \"projectId\", role, text, created_at AS \"createdAt\" FROM mentor_messages WHERE project_id=$1 AND role='student' AND text LIKE 'Weekly check-in%' ORDER BY created_at DESC LIMIT 8", [projectId]),
    listFacultyNotes(projectId),
    queryAll('SELECT id, project_id AS "projectId", role, text, created_at AS "createdAt" FROM mentor_messages WHERE project_id=$1 ORDER BY created_at DESC LIMIT 12', [projectId]),
  ])
  detail.checkIns = checkIns
  detail.notes = notes
  detail.recentMessages = recentMessages.reverse()
  return detail
}

export async function getMentorSummary(projectId) {
  return parse(await queryOne('SELECT data FROM mentor_summaries WHERE project_id=$1', [projectId]))
}

export async function saveMentorSummary(projectId, summary) {
  const stored = { ...summary, projectId, createdAt: now() }
  await queryRun('INSERT INTO mentor_summaries(project_id,data,created_at) VALUES($1,$2,$3) ON CONFLICT(project_id) DO UPDATE SET data=EXCLUDED.data,created_at=EXCLUDED.created_at',
    [projectId, JSON.stringify(stored), stored.createdAt])
  return stored
}

// ── Faculty feedback: short notes a faculty member writes on a project; the student reads them. ──
export async function listFacultyNotes(projectId) {
  return queryAll('SELECT n.id, n.project_id AS "projectId", n.faculty_id AS "authorId", u.name AS "authorName", n.text, n.created_at AS "createdAt" FROM faculty_notes n JOIN users u ON u.id = n.faculty_id WHERE n.project_id=$1 ORDER BY n.created_at DESC, n.seq DESC', [projectId])
}

export async function addFacultyNote(projectId, faculty, text) {
  const note = { id: id('note'), projectId, authorId: faculty.id, authorName: faculty.name, text, createdAt: now() }
  await queryRun('INSERT INTO faculty_notes(id,project_id,faculty_id,text,created_at) VALUES($1,$2,$3,$4,$5)', [note.id, projectId, faculty.id, text, note.createdAt])
  return note
}

/** Only the faculty member who wrote a note can delete it. */
export async function deleteFacultyNote(projectId, noteId, facultyId) {
  return (await queryRun('DELETE FROM faculty_notes WHERE id=$1 AND project_id=$2 AND faculty_id=$3', [noteId, projectId, facultyId])).rowCount > 0
}

// ── Faculty mentors: each project gets one faculty mentor, matched by specialization with an equal load. ──
// The same rules as pickMentor() in src/lib/mentorAssignment.ts.
export const DEFAULT_CAPACITY = 15

export async function facultyMembers() {
  return (await queryAll(`SELECT u.id, u.name, u.created_at AS "createdAt", COALESCE(f.specializations,'[]') AS specializations, COALESCE(f.capacity,${DEFAULT_CAPACITY}) AS capacity, COALESCE(f.department,'') AS department,
    (SELECT COUNT(*) FROM project_mentors m WHERE m.faculty_id=u.id) AS load
    FROM users u LEFT JOIN faculty_profiles f ON f.user_id=u.id WHERE u.role='faculty' ORDER BY u.created_at`))
    .map(row => ({ id: row.id, name: row.name, createdAt: row.createdAt, specializations: parseSpecializations(row.specializations), capacity: Number(row.capacity), department: row.department, load: Number(row.load) }))
}

export async function getFacultyProfile(userId) {
  return (await facultyMembers()).find(member => member.id === userId) ?? null
}

export async function saveFacultyProfile(userId, { specializations, capacity = DEFAULT_CAPACITY, department = '', name }) {
  const saved = normalizeSpecializations(specializations)
  await queryRun('INSERT INTO faculty_profiles(user_id,specializations,capacity,department) VALUES($1,$2,$3,$4) ON CONFLICT(user_id) DO UPDATE SET specializations=EXCLUDED.specializations,capacity=EXCLUDED.capacity,department=EXCLUDED.department',
    [userId, JSON.stringify(saved), capacity, department])
  const cleanName = typeof name === 'string' ? name.trim() : ''
  if (cleanName) await queryRun('UPDATE users SET name=$1 WHERE id=$2', [cleanName, userId])
  return getFacultyProfile(userId)
}

const normalDepartment = (value) => String(value ?? '').trim().toLowerCase()
const sameDepartment = (a, b) => normalDepartment(a) !== '' && normalDepartment(a) === normalDepartment(b)

/** Same rule as pickMentor() in the frontend: same department + area, then same department. Nobody fits: null. */
export function pickMentor(faculty, domain, department) {
  const open = faculty.filter(item => item.load < item.capacity)
  const area = (item) => item.specializations.includes(domain)
  const home = open.filter(item => sameDepartment(item.department, department))
  const pool = [home.filter(area), home].find(group => group.length) ?? []
  if (!pool.length) return null
  return pool.reduce((best, item) => item.load < best.load || (item.load === best.load && item.createdAt < best.createdAt) ? item : best)
}

export async function getMentor(projectId) {
  return queryOne('SELECT u.id, u.name FROM project_mentors m JOIN users u ON u.id=m.faculty_id WHERE m.project_id=$1', [projectId]) ?? null
}

// Shared doubt sessions: each participant can record only their own decision.
const doubtSessionRow = (row) => {
  const project = JSON.parse(row.projectData)
  const student = JSON.parse(row.profileData)
  const status = row.completedAt ? 'completed' : row.studentDecision === 'rejected' || row.facultyDecision === 'rejected' ? 'rejected' : row.studentDecision === 'accepted' && row.facultyDecision === 'accepted' ? 'accepted' : 'pending'
  return { id: row.id, projectId: row.projectId, studentId: row.studentId, studentName: student.name || row.studentName, projectTitle: project.title, topic: row.topic, requestedAt: row.createdAt, scheduledAt: row.scheduledAt, status, studentDecision: row.studentDecision, facultyDecision: row.facultyDecision, facultyId: row.facultyId, facultyName: row.facultyName, updatedAt: row.updatedAt, requestedScheduledAt: row.requestedScheduledAt ?? undefined, changeRequestStatus: row.changeRequestStatus ?? 'none' }
}
const DOUBT_SESSION_QUERY = `SELECT d.id,d.project_id AS "projectId",d.faculty_id AS "facultyId",d.topic,d.scheduled_at AS "scheduledAt",d.student_decision AS "studentDecision",d.faculty_decision AS "facultyDecision",d.completed_at AS "completedAt",d.requested_scheduled_at AS "requestedScheduledAt",d.change_request_status AS "changeRequestStatus",d.created_at AS "createdAt",d.updated_at AS "updatedAt",p.student_id AS "studentId",p.data AS "projectData",s.data AS "profileData",u.name AS "studentName",fu.name AS "facultyName" FROM doubt_sessions d JOIN projects p ON p.id=d.project_id JOIN profiles s ON s.id=p.student_id JOIN users u ON u.id=s.user_id JOIN users fu ON fu.id=d.faculty_id`
export async function listDoubtSessions(user) {
  const where = user.role === 'faculty' ? 'WHERE d.faculty_id=$1' : 'WHERE s.user_id=$1'
  const rows = await queryAll(`${DOUBT_SESSION_QUERY} ${where} ORDER BY d.scheduled_at DESC`, [user.id])
  if (user.role !== 'faculty') return rows.map(doubtSessionRow)
  const specializations = await facultySpecializationSet(user.id)
  return rows.filter(row => domainMatchesSpecs(specializations, JSON.parse(row.projectData).domain)).map(doubtSessionRow)
}
export async function createDoubtSession(faculty, projectId, topic, scheduledAt) {
  const row = await queryOne('SELECT p.id,p.student_id FROM projects p WHERE p.id=$1', [projectId])
  if (!row) throw Object.assign(new Error('Project not found.'), { status: 404 })
  const project = JSON.parse((await queryOne('SELECT data FROM projects WHERE id=$1', [projectId])).data)
  await assertFacultyDomainAccess(faculty.id, project.domain)
  const mentor = await getMentor(projectId)
  if (mentor && mentor.id !== faculty.id) throw Object.assign(new Error('Only the assigned faculty member can schedule a doubt session.'), { status: 403 })
  if (!mentor) await setMentor(projectId, faculty.id, 'manual')
  const stamp = now(), sessionId = id('doubt')
  await queryRun("INSERT INTO doubt_sessions(id,project_id,faculty_id,topic,scheduled_at,faculty_decision,created_at,updated_at) VALUES($1,$2,$3,$4,$5,'accepted',$6,$7)", [sessionId, projectId, faculty.id, topic, scheduledAt, stamp, stamp])
  await addDoubtSessionNotification(sessionId, faculty, 'scheduled', `${faculty.name} scheduled a doubt session for ${project.title}: ${topic}.`, stamp)
  return (await listDoubtSessions(faculty)).find(item => item.id === sessionId)
}

async function addDoubtSessionNotification(sessionId, actor, event, message, createdAt = now()) {
  const row = await queryOne('SELECT d.faculty_id AS "facultyId",p.student_id AS "studentId",s.user_id AS "studentUserId" FROM doubt_sessions d JOIN projects p ON p.id=d.project_id JOIN profiles s ON s.id=p.student_id WHERE d.id=$1', [sessionId])
  if (!row) return
  const recipients = [...new Set([row.facultyId, row.studentUserId])]
  for (const recipientId of recipients) await queryRun('INSERT INTO doubt_session_notifications(id,session_id,recipient_id,actor_id,event,message,created_at) VALUES($1,$2,$3,$4,$5,$6,$7)', [id('dnotice'), sessionId, recipientId, actor.id, event, message, createdAt])
}

const DOUBT_NOTIFICATION_QUERY = `SELECT n.id,n.session_id AS "sessionId",n.actor_id AS "actorId",n.event,n.message,n.created_at AS "createdAt",n.read_at AS "readAt",d.project_id AS "projectId",d.scheduled_at AS "scheduledAt",d.requested_scheduled_at AS "requestedScheduledAt",d.change_request_status AS "changeRequestStatus",d.topic,d.student_decision AS "studentDecision",d.faculty_decision AS "facultyDecision",p.student_id AS "studentId",p.data AS "projectData",s.data AS "profileData",u.name AS "actorName" FROM doubt_session_notifications n JOIN doubt_sessions d ON d.id=n.session_id JOIN projects p ON p.id=d.project_id JOIN profiles s ON s.id=p.student_id JOIN users u ON u.id=n.actor_id`
export async function listDoubtSessionNotifications(user) {
  const rows = await queryAll(`${DOUBT_NOTIFICATION_QUERY} WHERE n.recipient_id=$1 ORDER BY n.created_at DESC`, [user.id])
  const specializations = user.role === 'faculty' ? await facultySpecializationSet(user.id) : null
  const visible = specializations
    ? rows.filter(row => domainMatchesSpecs(specializations, JSON.parse(row.projectData).domain))
    : rows
  return visible.map(row => ({ id: row.id, recipientId: user.id, actorId: row.actorId, sessionId: row.sessionId, projectId: row.projectId, projectTitle: JSON.parse(row.projectData).title, studentId: row.studentId, studentName: JSON.parse(row.profileData).name, scheduledAt: row.scheduledAt, requestedScheduledAt: row.requestedScheduledAt, changeRequestStatus: row.changeRequestStatus, topic: row.topic, studentDecision: row.studentDecision, facultyDecision: row.facultyDecision, actorName: row.actorName, event: row.event, message: row.message, createdAt: row.createdAt, readAt: row.readAt }))
}
export async function markDoubtSessionNotificationRead(user, notificationId) {
  const notice = await queryOne('SELECT n.recipient_id AS "recipientId", p.data AS "projectData" FROM doubt_session_notifications n JOIN doubt_sessions d ON d.id=n.session_id JOIN projects p ON p.id=d.project_id WHERE n.id=$1', [notificationId])
  if (!notice || notice.recipientId !== user.id) return false
  if (user.role === 'faculty' && !(await canFacultyAccessDomain(user.id, JSON.parse(notice.projectData).domain))) return false
  const changed = (await queryRun('UPDATE doubt_session_notifications SET read_at=$1 WHERE id=$2 AND recipient_id=$3 AND read_at IS NULL', [now(), notificationId, user.id])).rowCount
  return changed > 0 || Boolean(await queryOne('SELECT id FROM doubt_session_notifications WHERE id=$1 AND recipient_id=$2', [notificationId, user.id]))
}
export async function markAllDoubtSessionNotificationsRead(user) {
  if (user.role !== 'faculty') return (await queryRun('UPDATE doubt_session_notifications SET read_at=$1 WHERE recipient_id=$2 AND read_at IS NULL', [now(), user.id])).rowCount
  const specializations = await facultySpecializationSet(user.id)
  const ids = (await queryAll(`${DOUBT_NOTIFICATION_QUERY} WHERE n.recipient_id=$1`, [user.id]))
    .filter(row => domainMatchesSpecs(specializations, JSON.parse(row.projectData).domain))
    .map(row => row.id)
  let changed = 0
  for (const noticeId of ids) changed += (await queryRun('UPDATE doubt_session_notifications SET read_at=$1 WHERE id=$2 AND recipient_id=$3 AND read_at IS NULL', [now(), noticeId, user.id])).rowCount
  return changed
}

export async function requestDoubtSessionTimeChange(user, sessionId, requestedScheduledAt) {
  if (!Number.isFinite(Date.parse(requestedScheduledAt)) || Date.parse(requestedScheduledAt) <= Date.now()) throw Object.assign(new Error('Choose a new time in the future.'), { status: 422 })
  const row = await queryOne(`${DOUBT_SESSION_QUERY} WHERE d.id=$1`, [sessionId])
  if (!row) throw Object.assign(new Error('Doubt session not found.'), { status: 404 })
  const owner = (await queryOne('SELECT user_id FROM profiles WHERE id=$1', [row.studentId]))?.user_id
  if (user.role !== 'student' || owner !== user.id) throw Object.assign(new Error('Only the student assigned to this session can request a time change.'), { status: 403 })
  if (row.completedAt || row.studentDecision === 'rejected' || row.facultyDecision === 'rejected') throw Object.assign(new Error('This session is no longer available to change.'), { status: 409 })
  if (row.changeRequestStatus === 'pending') throw Object.assign(new Error('A time change request is already waiting for faculty.'), { status: 409 })
  await queryRun("UPDATE doubt_sessions SET requested_scheduled_at=$1,change_request_status='pending',updated_at=$2 WHERE id=$3", [requestedScheduledAt, now(), sessionId])
  const message = `${row.studentName} requested a new time for the doubt session on ${JSON.parse(row.projectData).title}: ${new Date(requestedScheduledAt).toLocaleString()}.`
  await addDoubtSessionNotification(sessionId, user, 'change_requested', message)
  return (await listDoubtSessions({ id: row.facultyId, role: 'faculty' })).find(item => item.id === sessionId)
}

export async function respondToDoubtSessionTimeChange(user, sessionId, decision) {
  const row = await queryOne(`${DOUBT_SESSION_QUERY} WHERE d.id=$1`, [sessionId])
  if (!row) throw Object.assign(new Error('Doubt session not found.'), { status: 404 })
  if (user.role !== 'faculty' || user.id !== row.facultyId) throw Object.assign(new Error('Only the assigned faculty member can respond to this time change.'), { status: 403 })
  await assertFacultyDomainAccess(user.id, JSON.parse(row.projectData).domain)
  if (row.changeRequestStatus !== 'pending' || !row.requestedScheduledAt) throw Object.assign(new Error('There is no pending time change request.'), { status: 409 })
  const accepted = decision === 'accepted'
  await queryRun("UPDATE doubt_sessions SET scheduled_at=CASE WHEN $1 THEN requested_scheduled_at ELSE scheduled_at END,requested_scheduled_at=NULL,change_request_status='none',updated_at=$2 WHERE id=$3", [accepted, now(), sessionId])
  const projectTitle = JSON.parse(row.projectData).title
  const message = accepted
    ? `${user.name} accepted the requested doubt-session time for ${projectTitle}.`
    : `${user.name} declined the requested time change for ${projectTitle}; the original slot remains scheduled.`
  await addDoubtSessionNotification(sessionId, user, accepted ? 'change_accepted' : 'change_rejected', message)
  return (await listDoubtSessions(user)).find(item => item.id === sessionId)
}

export async function decideDoubtSession(user, sessionId, decision) {
  const row = await queryOne(`${DOUBT_SESSION_QUERY} WHERE d.id=$1`, [sessionId])
  if (!row) throw Object.assign(new Error('Doubt session not found.'), { status: 404 })
  const ownerId = row.studentId ? (await queryOne('SELECT user_id FROM profiles WHERE id=$1', [row.studentId]))?.user_id : null
  const actor = user.role === 'faculty' ? row.facultyId === user.id ? 'faculty' : null : row.studentId && ownerId === user.id ? 'student' : null
  if (!actor) throw Object.assign(new Error('You cannot respond to this doubt session.'), { status: 403 })
  if (actor === 'faculty') await assertFacultyDomainAccess(user.id, JSON.parse(row.projectData).domain)
  const column = actor === 'faculty' ? 'faculty_decision' : 'student_decision'
  if (row[actor === 'faculty' ? 'facultyDecision' : 'studentDecision'] !== 'pending') throw Object.assign(new Error('Your response has already been recorded.'), { status: 409 })
  await queryRun(`UPDATE doubt_sessions SET ${column}=$1,updated_at=$2,requested_scheduled_at=CASE WHEN $3='rejected' THEN NULL ELSE requested_scheduled_at END,change_request_status=CASE WHEN $4='rejected' THEN 'none' ELSE change_request_status END WHERE id=$5`, [decision, now(), decision, decision, sessionId])
  const actorName = actor === 'faculty' ? row.facultyName : row.studentName
  const projectTitle = JSON.parse(row.projectData).title
  await addDoubtSessionNotification(sessionId, user, decision, `${actorName} ${decision} the doubt session for ${projectTitle}: ${row.topic}.`)
  const latest = await queryOne(`${DOUBT_SESSION_QUERY} WHERE d.id=$1`, [sessionId])
  const owner = actor === 'faculty' ? { id: user.id, role: 'faculty' } : { id: row.facultyId, role: 'faculty' }
  return (await listDoubtSessions(owner)).find(item => item.id === sessionId) ?? doubtSessionRow(latest)
}
export async function completeDoubtSession(user, sessionId) {
  const row = await queryOne(`${DOUBT_SESSION_QUERY} WHERE d.id=$1`, [sessionId])
  if (!row) throw Object.assign(new Error('Doubt session not found.'), { status: 404 })
  if (user.role !== 'faculty' || row.facultyId !== user.id) throw Object.assign(new Error('Only the assigned faculty member can complete this session.'), { status: 403 })
  await assertFacultyDomainAccess(user.id, JSON.parse(row.projectData).domain)
  if (row.studentDecision !== 'accepted' || row.facultyDecision !== 'accepted') throw Object.assign(new Error('Both participants must accept before completing the session.'), { status: 409 })
  if (row.changeRequestStatus === 'pending') throw Object.assign(new Error('Resolve the pending time change request before completing this session.'), { status: 409 })
  await queryRun('UPDATE doubt_sessions SET completed_at=$1,updated_at=$2 WHERE id=$3', [now(), now(), sessionId])
  await addDoubtSessionNotification(sessionId, user, 'completed', `${user.name} marked the doubt session for ${JSON.parse(row.projectData).title} as completed: ${row.topic}.`)
  return (await listDoubtSessions(user)).find(item => item.id === sessionId)
}

export async function setMentor(projectId, facultyId, method = 'manual') {
  await queryRun('INSERT INTO project_mentors(project_id,faculty_id,method,assigned_at) VALUES($1,$2,$3,$4) ON CONFLICT(project_id) DO UPDATE SET faculty_id=EXCLUDED.faculty_id,method=EXCLUDED.method,assigned_at=EXCLUDED.assigned_at',
    [projectId, facultyId, method, now()])
  return getMentor(projectId)
}

/** Gives a project without a mentor to the best faculty member. Returns the mentor, or null when there is no faculty. */
export async function assignMentor(project) {
  const current = await getMentor(project.id)
  if (current) return current
  const row = await queryOne('SELECT data FROM profiles WHERE id=$1', [project.studentId])
  const profile = row ? JSON.parse(row.data) : null
  const mentor = pickMentor(await facultyMembers(), project.domain, profile?.branch || profile?.course)
  return mentor ? setMentor(project.id, mentor.id, 'auto') : null
}

/** Assigns every project that has no mentor yet, oldest first (for example after a faculty member signs up). */
export async function assignUnassigned() {
  const rows = await queryAll('SELECT p.data FROM projects p LEFT JOIN project_mentors m ON m.project_id=p.id WHERE m.project_id IS NULL ORDER BY p.created_at')
  let assigned = 0
  for (const row of rows) if (await assignMentor(JSON.parse(row.data))) assigned += 1
  return assigned
}

export async function close() {
  await pool.end()
}

