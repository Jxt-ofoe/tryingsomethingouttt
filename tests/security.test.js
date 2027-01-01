import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const TEST_DB_PATH = path.resolve(PROJECT_ROOT, 'tmp-security-test.db');

// Isolate test environment BEFORE importing server modules
process.env.NODE_ENV = 'test';
process.env.TURSO_DATABASE_URL = `file:${TEST_DB_PATH}`;
process.env.SESSION_SECRET = crypto.randomBytes(32).toString('hex');
process.env.APP_URL = 'http://127.0.0.1';

// Clean any leftover test DB
for (const suffix of ['', '-wal', '-shm', '-journal']) {
  if (fs.existsSync(TEST_DB_PATH + suffix)) fs.unlinkSync(TEST_DB_PATH + suffix);
}

const { getDb, resetDbClient, runMigrations, ensurePracticalsSeeded, newId, PRACTICALS_DIR } = await import('../server/db.js');
const { hashPassword } = await import('../server/security/password.js');
const { createApp, resetReadyState } = await import('../server/app.js');

const EXPECTED_CHAPTER_SHA256 = {
  'chapter1.html': 'a3a920807c5c90feca66aa0d803f65392e0e561ed1b48e5eeb48ac0ed6fb95c2',
  'chapter2.html': 'f0ce01586746a4d57d5ddbe0690508451b01a6e88a9d86056a4cf36f5a23d44d',
  'chapter3.html': 'ce3bd33d93778759da2e729eda38042a0bc9d7d1fc2e0a112a10a34a1a9e4ed0',
  'chapter4.html': 'c6c72736f1ae4bc3682b277e817559e39a956be90b9a80ea4f302004bd5ed961',
  'chapter5.html': '3f9f20e4e81e1ac95fd4672cd6262dbee3dd091be7d0a143e60117598e9db275',
  'chapter6.html': 'd650782ceabf5d69fd53df9593c1061ec54277aae4644a0dd21204d3d6928d85',
  'chapter7.html': '5a8fef13f4cef2eec1fd422ca750c9f61b292b70891e66dbdae793096f4653a6',
};

class Client {
  constructor(baseUrl, ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0', ip = '203.0.113.10') {
    this.baseUrl = baseUrl;
    this.ua = ua;
    this.ip = ip;
    this.cookies = new Map();
  }

  storeCookies(res) {
    const setCookies = typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : [];
    for (const sc of setCookies) {
      const [pair] = sc.split(';');
      const idx = pair.indexOf('=');
      if (idx === -1) continue;
      const name = pair.slice(0, idx).trim();
      const val = pair.slice(idx + 1).trim();
      if (!val || /max-age=0/i.test(sc)) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, val);
      }
    }
  }

  cookieHeader() {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }

  async ensureCsrf() {
    if (!this.cookies.has('vl_csrf')) {
      const r = await this.raw('GET', '/api/auth/csrf');
      assert.equal(r.status, 200);
    }
    return this.cookies.get('vl_csrf');
  }

  async raw(method, urlPath, body, extraHeaders = {}) {
    const headers = {
      'User-Agent': this.ua,
      'X-Forwarded-For': this.ip,
      ...extraHeaders,
    };
    const ch = this.cookieHeader();
    if (ch) headers.Cookie = ch;
    let payload;
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const res = await fetch(`${this.baseUrl}${urlPath}`, {
      method,
      headers,
      body: payload,
      redirect: 'manual',
    });
    this.storeCookies(res);
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* HTML or empty */ }
    return { status: res.status, headers: res.headers, text, json };
  }

  async request(method, urlPath, body, extraHeaders = {}) {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase())) {
      const csrf = await this.ensureCsrf();
      extraHeaders = { 'X-CSRF-Token': csrf, ...extraHeaders };
    }
    return this.raw(method, urlPath, body, extraHeaders);
  }
}

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

const results = [];
async function runTest(name, fn) {
  try {
    await fn();
    results.push({ name, passed: true });
    console.log(`PASS  ${name}`);
  } catch (err) {
    results.push({ name, passed: false, error: err.message });
    console.error(`FAIL  ${name}\n      ${err.stack || err.message}`);
  }
}

async function main() {
  resetDbClient();
  resetReadyState();
  const db = getDb();
  await runMigrations(db);
  await ensurePracticalsSeeded(db);

  // Seed admin user & pre-approved pending student IDs
  const adminPassword = 'AdminStrongPassword2027!';
  await db.execute({
    sql: `
      INSERT INTO admin_users (id, email, full_name, password_hash, role, status)
      VALUES (?, 'admin@university.edu', 'Lab Admin', ?, 'super_admin', 'active')
    `,
    args: [newId(), await hashPassword(adminPassword)],
  });

  const pendingIds = ['UG2027001', 'UG2027002', 'UG2027003', 'UG2027004', 'UG2027005', 'UG2027006'];
  for (const sid of pendingIds) {
    await db.execute({
      sql: "INSERT INTO students (id, student_id, full_name, status) VALUES (?, ?, ?, 'pending')",
      args: [newId(), sid, `Student ${sid}`],
    });
  }

  const app = createApp();
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const admin = new Client(baseUrl, 'AdminBrowser/1.0', '198.51.100.1');
    const adminLoginRes = await admin.request('POST', '/api/admin/login', {
      email: 'admin@university.edu',
      password: adminPassword,
    });
    assert.equal(adminLoginRes.status, 200, 'Admin login must succeed');

    // -----------------------------------------------------------------------
    // 1. Accessing practicals without logging in
    // -----------------------------------------------------------------------
    await runTest('1. Unauthenticated practical access blocked', async () => {
      const anon = new Client(baseUrl);
      for (const pathCheck of ['/api/practicals', '/api/practicals/chapter1/content', '/chapter1.html', '/practicals/chapter1']) {
        const r = await anon.raw('GET', pathCheck, undefined, { Accept: 'application/json' });
        assert.equal(r.status, 401, `${pathCheck} should return 401, got ${r.status}`);
        assert.ok(!r.text.includes('Freezing Point Lab'), `${pathCheck} leaked simulation HTML!`);
      }
      // Browser HTML navigation to /chapter1.html redirects to /login
      const nav = await anon.raw('GET', '/chapter1.html', undefined, { Accept: 'text/html' });
      assert.equal(nav.status, 302);
      assert.ok(nav.headers.get('location').startsWith('/login?next='));
    });

    // -----------------------------------------------------------------------
    // 3. Duplicate student registration & unapproved student ID rejection
    // -----------------------------------------------------------------------
    const studentPass = 'ChemLabPass2027!';
    await runTest('3. Pre-approved registration enforced & duplicates blocked', async () => {
      const c = new Client(baseUrl, 'RegClient/1.0', '203.0.113.20');
      const unapproved = await c.request('POST', '/api/auth/register', {
        student_id: 'NOTAPPROVED999',
        full_name: 'Fake Student',
        email: 'fake@st.ug.edu.gh',
        password: studentPass,
      });
      assert.equal(unapproved.status, 403);
      assert.equal(unapproved.json.code, 'STUDENT_ID_NOT_APPROVED');

      const regOk = await c.request('POST', '/api/auth/register', {
        student_id: 'UG2027001',
        full_name: 'Ama Mensah',
        email: 'ama@st.ug.edu.gh',
        password: studentPass,
      });
      assert.equal(regOk.status, 201);
      assert.ok(!regOk.text.includes('password_hash'), 'Never leak password_hash');

      const dup = await c.request('POST', '/api/auth/register', {
        student_id: 'UG2027001',
        full_name: 'Ama Duplicate',
        email: 'ama2@st.ug.edu.gh',
        password: studentPass,
      });
      assert.equal(dup.status, 409);
      assert.equal(dup.json.code, 'DUPLICATE_ACCOUNT');
    });

    // Also register UG2027002..UG2027006 for isolated tests
    for (const sid of ['UG2027002', 'UG2027003', 'UG2027004', 'UG2027005', 'UG2027006']) {
      const c = new Client(baseUrl, 'Setup/1.0', `203.0.113.${30 + Number(sid.slice(-1))}`);
      const r = await c.request('POST', '/api/auth/register', {
        student_id: sid,
        full_name: `Student ${sid}`,
        email: `${sid.toLowerCase()}@st.ug.edu.gh`,
        password: studentPass,
      });
      assert.equal(r.status, 201, `Setup registration failed for ${sid}`);
    }

    // -----------------------------------------------------------------------
    // 2. Invalid login credentials + rate limiting
    // -----------------------------------------------------------------------
    await runTest('2. Invalid credentials rejected & rate limit triggers 429', async () => {
      const attacker = new Client(baseUrl, 'Attacker/1.0', '198.51.100.77');
      for (let i = 0; i < 5; i += 1) {
        const r = await attacker.request('POST', '/api/auth/login', {
          student_id: 'UG2027002',
          password: 'WrongPassword123!',
        });
        assert.equal(r.status, 401);
        assert.ok(!r.text.includes('$argon2id'));
      }
      const blocked = await attacker.request('POST', '/api/auth/login', {
        student_id: 'UG2027002',
        password: studentPass,
      });
      assert.equal(blocked.status, 429);
      assert.equal(blocked.json.code, 'RATE_LIMITED');
      assert.ok(blocked.headers.get('retry-after'));
    });

    // -----------------------------------------------------------------------
    // 4. Attempting to register a third device
    // -----------------------------------------------------------------------
    const dev1 = new Client(baseUrl, 'Mozilla/5.0 (Windows NT 10.0) Chrome/130.0', '203.0.113.41');
    const dev2 = new Client(baseUrl, 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604.1', '203.0.113.41');
    const dev3 = new Client(baseUrl, 'Mozilla/5.0 (Macintosh; Intel Mac OS X) Firefox/131.0', '203.0.113.43');
    let dev1Id;
    let dev2Id;
    let replacementTokenFromBlocked;

    await runTest('4. Two devices allowed; 3rd device strictly blocked', async () => {
      const r1 = await dev1.request('POST', '/api/auth/login', { student_id: 'UG2027001', password: studentPass, device_label: 'Ama Laptop' });
      assert.equal(r1.status, 200);
      dev1Id = r1.json.device.id;
      assert.equal(r1.json.active_device_count, 1);

      const r2 = await dev2.request('POST', '/api/auth/login', { student_id: 'UG2027001', password: studentPass, device_label: 'Ama Phone' });
      assert.equal(r2.status, 200);
      dev2Id = r2.json.device.id;
      assert.equal(r2.json.active_device_count, 2);

      const r3 = await dev3.request('POST', '/api/auth/login', { student_id: 'UG2027001', password: studentPass, device_label: 'Third Laptop' });
      assert.equal(r3.status, 403);
      assert.equal(r3.json.code, 'DEVICE_LIMIT_REACHED');
      assert.ok(!dev3.cookies.has('vl_session'), 'Blocked 3rd device must NOT receive session cookie');
      assert.ok(r3.json.replacement_token, 'Should provide short-lived replacement token');
      replacementTokenFromBlocked = r3.json.replacement_token;

      const list = await dev1.raw('GET', '/api/student/devices');
      assert.equal(list.status, 200);
      assert.equal(list.json.active_count, 2);
      assert.ok(!list.text.includes('token_hash'), 'Never expose hashed device tokens');
    });

    // -----------------------------------------------------------------------
    // 5. Accessing an account from an unregistered device (stolen session cookie)
    // -----------------------------------------------------------------------
    await runTest('5. Stolen session cookie fails without matching registered device cookie', async () => {
      const thiefNoDevice = new Client(baseUrl, 'Thief/1.0', '198.51.100.88');
      thiefNoDevice.cookies.set('vl_session', dev1.cookies.get('vl_session'));
      const rMissing = await thiefNoDevice.raw('GET', '/api/practicals');
      assert.equal(rMissing.status, 403);
      assert.equal(rMissing.json.code, 'DEVICE_VERIFICATION_FAILED');

      const thiefWrongDevice = new Client(baseUrl, 'Thief/1.0', '198.51.100.89');
      thiefWrongDevice.cookies.set('vl_session', dev1.cookies.get('vl_session'));
      thiefWrongDevice.cookies.set('vl_device', dev2.cookies.get('vl_device'));
      const rWrong = await thiefWrongDevice.raw('GET', '/api/auth/me');
      assert.equal(rWrong.status, 403);
      assert.equal(rWrong.json.code, 'DEVICE_VERIFICATION_FAILED');

      // Confirm critical suspicious alert logged
      const logCheck = await db.execute("SELECT COUNT(*) AS cnt FROM activity_logs WHERE event_type = 'unregistered_device_session_attempt' AND suspicious = 1");
      assert.ok(Number(logCheck.rows[0].cnt) >= 2);
    });

    // -----------------------------------------------------------------------
    // 6. Unauthorized device replacement & self-removal blocked + admin approval flow
    // -----------------------------------------------------------------------
    await runTest('6. Self-removal blocked; blocked-login request + admin approval frees slot', async () => {
      const selfDel = await dev1.request('DELETE', `/api/student/devices/${dev1Id}`);
      assert.equal(selfDel.status, 403);
      assert.equal(selfDel.json.code, 'SELF_REMOVAL_FORBIDDEN');

      // Submit replacement request using scoped token from blocked 3rd device login
      const reqRes = await dev3.request('POST', '/api/student/device-requests/from-blocked-login', {
        replacement_token: replacementTokenFromBlocked,
        old_device_id: dev2Id,
        reason: 'Replaced damaged phone with new university laptop.',
      });
      assert.equal(reqRes.status, 201);
      const requestId = reqRes.json.request.id;

      // Student cannot approve own replacement request
      const selfApprove = await dev1.request('POST', `/api/admin/device-requests/${requestId}/approve`, {});
      assert.equal(selfApprove.status, 401);

      // Admin approves replacement request
      const approveRes = await admin.request('POST', `/api/admin/device-requests/${requestId}/approve`, {
        admin_note: 'Verified with lab office',
      });
      assert.equal(approveRes.status, 200);

      // Old dev2 session must immediately be invalidated
      const dev2After = await dev2.raw('GET', '/api/auth/me');
      assert.equal(dev2After.status, 401);

      // Now dev3 can log in and take the freed slot!
      const dev3Login = await dev3.request('POST', '/api/auth/login', {
        student_id: 'UG2027001',
        password: studentPass,
        device_label: 'Third Laptop Approved',
      });
      assert.equal(dev3Login.status, 200);
      assert.equal(dev3Login.json.active_device_count, 2);
    });

    // -----------------------------------------------------------------------
    // 7. Student attempting to access administrator routes
    // -----------------------------------------------------------------------
    await runTest('7. Student denied from all administrator endpoints & logged', async () => {
      const r1 = await dev1.raw('GET', '/api/admin/overview');
      const r2 = await dev1.raw('GET', '/api/admin/students');
      const r3 = await dev1.request('PATCH', '/api/admin/practicals/1', { is_enabled: false });
      assert.equal(r1.status, 401);
      assert.equal(r2.status, 401);
      assert.equal(r3.status, 401);

      const alertRes = await db.execute("SELECT COUNT(*) AS cnt FROM activity_logs WHERE event_type = 'unauthorized_admin_access' AND suspicious = 1");
      assert.ok(Number(alertRes.rows[0].cnt) >= 1);
    });

    // -----------------------------------------------------------------------
    // 8. Student attempting to modify another student's account / device (IDOR)
    // -----------------------------------------------------------------------
    await runTest('8. Cross-student IDOR blocked', async () => {
      const studentB = new Client(baseUrl, 'StudentB/1.0', '203.0.113.55');
      const loginB = await studentB.request('POST', '/api/auth/login', { student_id: 'UG2027003', password: studentPass });
      assert.equal(loginB.status, 200);
      const studentBDeviceId = loginB.json.device.id;

      // Student A (dev1) tries to request replacement for Student B's device
      const idorReq = await dev1.request('POST', '/api/student/device-requests', {
        old_device_id: studentBDeviceId,
        reason: 'Trying to mess with another student device.',
      });
      assert.equal(idorReq.status, 403);
      assert.equal(idorReq.json.code, 'DEVICE_ACCESS_DENIED');

      // Student A tries to modify Student B's profile via body spoofing
      const spoof = await dev1.request('PATCH', '/api/student/profile', {
        id: loginB.json.student.id,
        student_id: 'UG2027003',
        full_name: 'Hacked Name',
      });
      assert.equal(spoof.status, 403);

      const checkB = await db.execute({ sql: 'SELECT full_name FROM students WHERE student_id = ?', args: ['UG2027003'] });
      assert.equal(String(checkB.rows[0].full_name), 'Student UG2027003');
    });

    // -----------------------------------------------------------------------
    // 9. Session revocation & single active session per device
    // -----------------------------------------------------------------------
    await runTest('9. Session revocation & single-session-per-device enforced', async () => {
      const sClient = new Client(baseUrl, 'RevokeTest/1.0', '203.0.113.60');
      const firstLogin = await sClient.request('POST', '/api/auth/login', { student_id: 'UG2027004', password: studentPass });
      assert.equal(firstLogin.status, 200);
      const firstSessionCookie = sClient.cookies.get('vl_session');
      const devCookie = sClient.cookies.get('vl_device');

      // Re-login on same device replaces first session
      const secondLogin = await sClient.request('POST', '/api/auth/login', { student_id: 'UG2027004', password: studentPass });
      assert.equal(secondLogin.status, 200);
      const oldClone = new Client(baseUrl, 'RevokeTest/1.0', '203.0.113.60');
      oldClone.cookies.set('vl_session', firstSessionCookie);
      oldClone.cookies.set('vl_device', devCookie);
      const replacedRes = await oldClone.raw('GET', '/api/auth/me');
      assert.equal(replacedRes.status, 401);

      // Admin revokes all sessions for UG2027004
      const revokeRes = await admin.request('POST', `/api/admin/students/${firstLogin.json.student.id}/revoke-sessions`, {});
      assert.equal(revokeRes.status, 200);
      assert.ok(revokeRes.json.revoked_count >= 1);
      const afterRevoke = await sClient.raw('GET', '/api/auth/me');
      assert.equal(afterRevoke.status, 401);
    });

    // -----------------------------------------------------------------------
    // 10. Expired session reuse
    // -----------------------------------------------------------------------
    await runTest('10. Expired session reuse rejected', async () => {
      const eClient = new Client(baseUrl, 'ExpireTest/1.0', '203.0.113.61');
      const login = await eClient.request('POST', '/api/auth/login', { student_id: 'UG2027004', password: studentPass });
      assert.equal(login.status, 200);

      // Backdate session expiration in DB
      await db.execute({
        sql: "UPDATE sessions SET expires_at = '2020-01-01T00:00:00.000Z' WHERE student_id = ?",
        args: [login.json.student.id],
      });
      const resAfter = await eClient.raw('GET', '/api/practicals');
      assert.equal(resAfter.status, 401);
    });

    // -----------------------------------------------------------------------
    // 11. Multiple simultaneous device registration attempts (race condition test)
    // -----------------------------------------------------------------------
    await runTest('11. Concurrent device registrations enforce strict 2-device cap', async () => {
      // 5 simultaneous fresh clients attempting to register devices for UG2027005 (0 devices)
      const clients = Array.from({ length: 5 }, (_, i) => new Client(baseUrl, `RaceBrowser/${i}`, `203.0.113.${80 + i}`));
      // Pre-fetch CSRF cookies in parallel first so logins fire simultaneously
      await Promise.all(clients.map((c) => c.ensureCsrf()));

      const responses = await Promise.all(
        clients.map((c, i) =>
          c.request('POST', '/api/auth/login', {
            student_id: 'UG2027005',
            password: studentPass,
            device_label: `Race Device ${i + 1}`,
          }),
        ),
      );
      const okCount = responses.filter((r) => r.status === 200).length;
      const blockedCount = responses.filter((r) => r.status === 403 && r.json?.code === 'DEVICE_LIMIT_REACHED').length;
      assert.equal(okCount, 2, `Expected exactly 2 concurrent logins to succeed, got ${okCount}`);
      assert.equal(blockedCount, 3, `Expected exactly 3 concurrent logins blocked, got ${blockedCount}`);

      const sRow = await db.execute({ sql: 'SELECT id FROM students WHERE student_id = ?', args: ['UG2027005'] });
      const activeCount = await db.execute({
        sql: "SELECT COUNT(*) AS cnt FROM devices WHERE student_id = ? AND status = 'active'",
        args: [String(sRow.rows[0].id)],
      });
      assert.equal(Number(activeCount.rows[0].cnt), 2);
    });

    // -----------------------------------------------------------------------
    // 12. Suspended student attempting to log in (+ active session invalidated)
    // -----------------------------------------------------------------------
    await runTest('12. Suspended student blocked & active session invalidated', async () => {
      const s6 = new Client(baseUrl, 'SuspendTest/1.0', '203.0.113.90');
      const login = await s6.request('POST', '/api/auth/login', { student_id: 'UG2027006', password: studentPass });
      assert.equal(login.status, 200);
      const sid = login.json.student.id;

      const susp = await admin.request('PATCH', `/api/admin/students/${sid}/status`, { status: 'suspended' });
      assert.equal(susp.status, 200);

      const activeCheck = await s6.raw('GET', '/api/practicals');
      assert.equal(activeCheck.status, 401);

      const freshLogin = await s6.request('POST', '/api/auth/login', { student_id: 'UG2027006', password: studentPass });
      assert.equal(freshLogin.status, 403);
      assert.equal(freshLogin.json.code, 'ACCOUNT_SUSPENDED');
    });

    // -----------------------------------------------------------------------
    // Bonus Regression Checks
    // -----------------------------------------------------------------------
    await runTest('13. Practical toggle enforcement + byte-for-byte SHA-256 integrity', async () => {
      // Verify all 7 files on disk match original pre-migration SHA-256 checksums
      for (const [fname, expectedHash] of Object.entries(EXPECTED_CHAPTER_SHA256)) {
        const buf = fs.readFileSync(path.join(PRACTICALS_DIR, fname));
        assert.equal(sha256Buffer(buf), expectedHash, `${fname} hash mismatch!`);
      }

      // Verify dist/ never leaks chapter*.html
      const distDir = path.resolve(PROJECT_ROOT, 'dist');
      if (fs.existsSync(distDir)) {
        const distChapters = fs.readdirSync(distDir).filter((f) => /^chapter\d+\.html$/i.test(f));
        assert.deepEqual(distChapters, [], 'dist/ must not contain practical HTML files');
      }

      // Admin disables chapter1 -> student blocked
      const pList = await admin.raw('GET', '/api/admin/practicals');
      const ch1 = pList.json.practicals.find((p) => p.slug === 'chapter1');
      assert.ok(ch1);

      const disableRes = await admin.request('PATCH', `/api/admin/practicals/${ch1.id}`, { is_enabled: false });
      assert.equal(disableRes.status, 200);

      const blocked = await dev1.raw('GET', '/api/practicals/chapter1/content');
      assert.equal(blocked.status, 403);
      assert.equal(blocked.json.code, 'PRACTICAL_UNAVAILABLE');

      // Re-enable chapter1 -> exact bytes served
      const enableRes = await admin.request('PATCH', `/api/admin/practicals/${ch1.id}`, { is_enabled: true });
      assert.equal(enableRes.status, 200);

      const ch1Res = await fetch(`${baseUrl}/api/practicals/chapter1/content`, {
        headers: { Cookie: dev1.cookieHeader(), 'User-Agent': dev1.ua, 'X-Forwarded-For': dev1.ip },
      });
      assert.equal(ch1Res.status, 200);
      const servedBuf = Buffer.from(await ch1Res.arrayBuffer());
      assert.equal(sha256Buffer(servedBuf), EXPECTED_CHAPTER_SHA256['chapter1.html']);
    });

    await runTest('14. Admin password reset link rotates password, revokes sessions, single-use', async () => {
      const sRow = await db.execute({ sql: 'SELECT id FROM students WHERE student_id = ?', args: ['UG2027003'] });
      const sid = String(sRow.rows[0].id);
      const resetIssue = await admin.request('POST', `/api/admin/students/${sid}/reset-password`, {});
      assert.equal(resetIssue.status, 200);
      const token = resetIssue.json.resetToken;

      const confirm = await new Client(baseUrl).request('POST', '/api/auth/password-reset/confirm', {
        token,
        new_password: 'NewStrongPassword2028!',
      });
      assert.equal(confirm.status, 200);

      // Reusing same token fails
      const reuse = await new Client(baseUrl).request('POST', '/api/auth/password-reset/confirm', {
        token,
        new_password: 'AnotherPassword2029!',
      });
      assert.equal(reuse.status, 400);

      // Old password fails, new password works
      const oldPwLogin = await new Client(baseUrl, 'ResetVerify/1.0', '203.0.113.95').request('POST', '/api/auth/login', {
        student_id: 'UG2027003',
        password: studentPass,
      });
      assert.equal(oldPwLogin.status, 401);

      const newPwLogin = await new Client(baseUrl, 'ResetVerify/1.0', '203.0.113.95').request('POST', '/api/auth/login', {
        student_id: 'UG2027003',
        password: 'NewStrongPassword2028!',
      });
      assert.equal(newPwLogin.status, 200);
    });

    await runTest('15. Simultaneous activity across different IPs triggers anomaly alert', async () => {
      const dA = new Client(baseUrl, 'SimultA/1.0', '203.0.113.101');
      const dB = new Client(baseUrl, 'SimultB/1.0', '198.51.100.202');
      // Use UG2027001's dev1 and dev3 which are already active with different IPs
      const rA = await dev1.raw('GET', '/api/auth/me', undefined, { 'X-Forwarded-For': '203.0.113.101' });
      const rB = await dev3.raw('GET', '/api/auth/me', undefined, { 'X-Forwarded-For': '198.51.100.202' });
      assert.equal(rA.status, 200);
      assert.equal(rB.status, 200);
      assert.ok(dA && dB);

      const alertRes = await db.execute(
        "SELECT COUNT(*) AS cnt FROM activity_logs WHERE event_type = 'suspicious_simultaneous_activity' AND suspicious = 1",
      );
      assert.ok(Number(alertRes.rows[0].cnt) >= 1, 'Expected simultaneous activity alert');
    });

    await runTest('16. Admin bulk CSV student import handles valid, duplicate, and invalid rows', async () => {
      const csv = [
        'student_id,full_name,email,department',
        'UG2027901,"Mensah, Efua",efua@st.ug.edu.gh,Chemistry',
        'UG2027001,Duplicate Student,dup@st.ug.edu.gh,Chemistry',
        'X,Bad ID,bad-email,Physics',
        'UG2027902,Kojo Darko,kojo@st.ug.edu.gh,Biochemistry',
      ].join('\n');
      const res = await admin.request('POST', '/api/admin/students/import-csv', { csvText: csv });
      assert.equal(res.status, 200);
      assert.equal(res.json.imported, 2);
      assert.equal(res.json.skipped, 1);
      assert.equal(res.json.errors.length, 1);
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    resetDbClient();
    for (const suffix of ['', '-wal', '-shm', '-journal']) {
      if (fs.existsSync(TEST_DB_PATH + suffix)) fs.unlinkSync(TEST_DB_PATH + suffix);
    }
  }

  const failed = results.filter((r) => !r.passed);
  console.log(`\n=== SECURITY TEST SUMMARY: ${results.length - failed.length}/${results.length} PASSED ===`);
  if (failed.length > 0) process.exit(1);
}

main().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
