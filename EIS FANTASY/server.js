process.chdir(__dirname);
require("dotenv").config();
const express = require("express");
const session = require("express-session");
const { createClient } = require("@libsql/client");
const bcrypt = require("bcryptjs");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const multer = require("multer");
const path = require("path");
const crypto = require("crypto");
const fs = require("fs");
const nodemailer = require("nodemailer");

const app = express();
const PORT = process.env.PORT || 3000;
const production = process.env.NODE_ENV === "production";
const dataDir = path.join(__dirname, "data");
fs.mkdirSync(dataDir, { recursive: true });

// Render (and most hosts) put a proxy in front of the app. This lets secure
// cookies and rate limiting work correctly behind it.
app.set("trust proxy", 1);

// ---------------------------------------------------------------------------
// Database: Turso (hosted SQLite) in production, a local file when the Turso
// variables are not set (handy for testing on your own computer).
// ---------------------------------------------------------------------------
if (production && !process.env.TURSO_DATABASE_URL) {
  console.warn("WARNING: TURSO_DATABASE_URL is not set. Data will be stored on a temporary disk and may be lost.");
}
const db = createClient({
  url: process.env.TURSO_DATABASE_URL || "file:data/league.sqlite",
  authToken: process.env.TURSO_AUTH_TOKEN
});
const all = async (sql, args = []) => (await db.execute({ sql, args })).rows.map(r => ({ ...r }));
const get = async (sql, args = []) => (await all(sql, args))[0];
const run = (sql, args = []) => db.execute({ sql, args });
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
 id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
 password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'user',
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS players (
 id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, position TEXT NOT NULL,
 school_team TEXT NOT NULL DEFAULT '', price REAL NOT NULL DEFAULT 5,
 rarity TEXT NOT NULL DEFAULT 'gold', image TEXT NOT NULL DEFAULT '',
 goals INTEGER NOT NULL DEFAULT 0, assists INTEGER NOT NULL DEFAULT 0,
 appearances INTEGER NOT NULL DEFAULT 0, clean_sheets INTEGER NOT NULL DEFAULT 0,
 saves INTEGER NOT NULL DEFAULT 0, yellow_cards INTEGER NOT NULL DEFAULT 0,
 red_cards INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS fantasy_squads (
 user_id INTEGER NOT NULL, player_id INTEGER NOT NULL, is_starting INTEGER NOT NULL DEFAULT 1,
 PRIMARY KEY(user_id, player_id), FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
 FOREIGN KEY(player_id) REFERENCES players(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS fantasy_settings (
 user_id INTEGER PRIMARY KEY, team_name TEXT NOT NULL DEFAULT 'My XI',
 captain_id INTEGER, vice_captain_id INTEGER, FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS fixtures (
 id INTEGER PRIMARY KEY AUTOINCREMENT, home_team TEXT NOT NULL, away_team TEXT NOT NULL,
 kickoff TEXT NOT NULL, home_score INTEGER, away_score INTEGER, status TEXT NOT NULL DEFAULT 'upcoming'
);
CREATE TABLE IF NOT EXISTS match_stats (
 id INTEGER PRIMARY KEY AUTOINCREMENT, fixture_id INTEGER NOT NULL, player_id INTEGER NOT NULL,
 goals INTEGER NOT NULL DEFAULT 0, assists INTEGER NOT NULL DEFAULT 0,
 clean_sheet INTEGER NOT NULL DEFAULT 0, saves INTEGER NOT NULL DEFAULT 0,
 yellow_cards INTEGER NOT NULL DEFAULT 0, red_cards INTEGER NOT NULL DEFAULT 0,
 UNIQUE(fixture_id, player_id), FOREIGN KEY(fixture_id) REFERENCES fixtures(id) ON DELETE CASCADE,
 FOREIGN KEY(player_id) REFERENCES players(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS password_resets (
 user_id INTEGER PRIMARY KEY, token_hash TEXT NOT NULL, expires_at INTEGER NOT NULL,
 FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS sessions (
 sid TEXT PRIMARY KEY, sess TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS images (
 name TEXT PRIMARY KEY, mime TEXT NOT NULL, data BLOB NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
`;

async function init() {
  await db.executeMultiple(SCHEMA);

  const count = (await get("SELECT COUNT(*) n FROM players")).n;
  if (!count) {
    const seed = [
      ["Adam Hassan","FWD","Falcons",12,"legendary",8,3,7],
      ["Omar Khaled","MID","Falcons",9.5,"icon",4,6,8],
      ["Youssef Ali","DEF","Tigers",7,"gold",1,2,8],
      ["Ziad Mostafa","GK","Tigers",6,"gold",0,0,8],
      ["Karim Samir","MID","Eagles",8,"icon",3,4,7],
      ["Ali Mahmoud","FWD","Eagles",10,"gold",6,1,7]
    ];
    await db.batch(seed.map(p => ({
      sql: "INSERT INTO players(name,position,school_team,price,rarity,goals,assists,appearances) VALUES(?,?,?,?,?,?,?,?)",
      args: p
    })), "write");
  }

  if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) {
    const email = process.env.ADMIN_EMAIL.trim().toLowerCase();
    const existing = await get("SELECT id FROM users WHERE email=?", [email]);
    if (!existing) {
      const hash = bcrypt.hashSync(process.env.ADMIN_PASSWORD, 12);
      await run("INSERT INTO users(name,email,password_hash,role) VALUES(?,?,?,'admin')", ["League Admin", email, hash]);
      console.log("Initial admin account created for", email);
    }
  }

  // Remove expired login sessions now and then.
  const cleanup = () => run("DELETE FROM sessions WHERE expires<?", [Date.now()]).catch(() => {});
  cleanup();
  setInterval(cleanup, 60 * 60 * 1000).unref();
}

// ---------------------------------------------------------------------------
// Login sessions are stored in the database too, so people stay logged in
// even when the free host restarts or goes to sleep.
// ---------------------------------------------------------------------------
class TursoStore extends session.Store {
  constructor(client) { super(); this.db = client; }
  expiryOf(sess) {
    const e = sess && sess.cookie && sess.cookie.expires;
    return e ? new Date(e).getTime() : Date.now() + 24 * 60 * 60 * 1000;
  }
  get(sid, cb) {
    run("SELECT sess FROM sessions WHERE sid=? AND expires>?", [sid, Date.now()])
      .then(r => cb(null, r.rows[0] ? JSON.parse(r.rows[0].sess) : null))
      .catch(cb);
  }
  set(sid, sess, cb) {
    run(`INSERT INTO sessions(sid,sess,expires) VALUES(?,?,?)
         ON CONFLICT(sid) DO UPDATE SET sess=excluded.sess, expires=excluded.expires`,
      [sid, JSON.stringify(sess), this.expiryOf(sess)])
      .then(() => cb && cb(null)).catch(e => cb && cb(e));
  }
  touch(sid, sess, cb) {
    run("UPDATE sessions SET expires=? WHERE sid=?", [this.expiryOf(sess), sid])
      .then(() => cb && cb(null)).catch(e => cb && cb(e));
  }
  destroy(sid, cb) {
    run("DELETE FROM sessions WHERE sid=?", [sid])
      .then(() => cb && cb(null)).catch(e => cb && cb(e));
  }
}

app.disable("x-powered-by");
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"], scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com"],
      imgSrc: ["'self'", "data:"], mediaSrc: ["'self'"],
      connectSrc: ["'self'"], objectSrc: ["'none'"],
      frameAncestors: ["'none'"], upgradeInsecureRequests: production ? [] : null
    }
  }
}));
app.use(express.json({ limit: "200kb" }));
app.use(express.urlencoded({ extended: false, limit: "50kb" }));
app.use(session({
  store: new TursoStore(db),
  name: "school_league_session",
  secret: process.env.SESSION_SECRET || "development-only-change-this-secret",
  resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, secure: production, sameSite: "lax", maxAge: 1000*60*60*8 }
}));

// Reject cross-origin writes. Same-origin browser requests include the expected Origin.
app.use("/api", (req, res, next) => {
  if (["POST","PUT","PATCH","DELETE"].includes(req.method)) {
    const origin = req.get("origin");
    const host = req.get("host");
    if (origin) {
      try { if (new URL(origin).host !== host) return res.status(403).json({error:"Request blocked."}); }
      catch { return res.status(403).json({error:"Request blocked."}); }
    }
  }
  next();
});

const authLimiter = rateLimit({ windowMs: 15*60*1000, limit: 10, standardHeaders: true, legacyHeaders: false,
  message: {error:"Too many attempts. Try again in 15 minutes."} });

// Uploaded images are kept in the database (not on the host's temporary disk).
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3*1024*1024 },
  fileFilter: (req, file, cb) => {
    const allowed = { "image/jpeg":".jpg", "image/png":".png", "image/webp":".webp" };
    if (!allowed[file.mimetype] || path.extname(file.originalname).toLowerCase() !== allowed[file.mimetype])
      return cb(new Error("Only JPG, PNG and WEBP images are allowed."));
    cb(null, true);
  }
});
async function saveImage(file) {
  const name = crypto.randomUUID() + path.extname(file.originalname).toLowerCase();
  await run("INSERT INTO images(name,mime,data) VALUES(?,?,?)", [name, file.mimetype, file.buffer]);
  return "/uploads/" + name;
}
app.get("/uploads/:name", wrap(async (req, res, next) => {
  const row = await get("SELECT mime,data FROM images WHERE name=?", [req.params.name]);
  if (!row) return next();
  res.set("Content-Type", row.mime);
  res.set("Cache-Control", "public, max-age=31536000, immutable");
  res.send(Buffer.from(row.data));
}));

function requireAuth(req,res,next) {
  if (!req.session.user) return res.status(401).json({error:"Please log in first."});
  next();
}
function requireAdmin(req,res,next) {
  if (!req.session.user || req.session.user.role !== "admin") return res.status(403).json({error:"Administrator access required."});
  next();
}
function publicUser(user) { return {id:user.id,name:user.name,email:user.email,role:user.role}; }
function getPoints(p) {
  // School-league scoring: appearance 2, goal 5, assist 3, clean sheet 4,
  // goalkeeper save 1, yellow -1, red -3.
  return (p.appearances ? 2 : 0) + p.goals*5 + p.assists*3 +
    (p.clean_sheets||0)*4 + (p.position==="GK" ? (p.saves||0) : 0) -
    p.yellow_cards - p.red_cards*3;
}
function transporter() {
  if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) return null;
  return nodemailer.createTransport({
    host:process.env.SMTP_HOST, port:Number(process.env.SMTP_PORT||587),
    secure:String(process.env.SMTP_SECURE)==="true",
    auth:{user:process.env.SMTP_USER,pass:process.env.SMTP_PASS}
  });
}

app.post("/api/register", authLimiter, wrap(async (req,res) => {
  const name = String(req.body.name||"").trim().slice(0,50);
  const email = String(req.body.email||"").trim().toLowerCase();
  const password = String(req.body.password||"");
  if (name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 10)
    return res.status(400).json({error:"Enter a name, valid email, and password with at least 10 characters."});
  try {
    const hash = await bcrypt.hash(password,12);
    const info = await run("INSERT INTO users(name,email,password_hash) VALUES(?,?,?)", [name,email,hash]);
    const id = Number(info.lastInsertRowid);
    await run("INSERT INTO fantasy_settings(user_id) VALUES(?)", [id]);
    req.session.user = {id,name,email,role:"user"};
    res.json({user:req.session.user});
  } catch { res.status(409).json({error:"That email may already be registered."}); }
}));
app.post("/api/login", authLimiter, wrap(async (req,res) => {
  const email = String(req.body.email||"").trim().toLowerCase();
  const password = String(req.body.password||"");
  const user = await get("SELECT * FROM users WHERE email=?", [email]);
  if (!user || !(await bcrypt.compare(password,user.password_hash)))
    return res.status(401).json({error:"Email or password is incorrect."});
  req.session.regenerate(err => {
    if (err) return res.status(500).json({error:"Could not start a secure session."});
    req.session.user = publicUser(user);
    res.json({user:req.session.user});
  });
}));
app.post("/api/logout", requireAuth, (req,res) => req.session.destroy(() => {
  res.clearCookie("school_league_session"); res.json({ok:true});
}));
app.get("/api/me", (req,res) => res.json({user:req.session.user||null}));

app.post("/api/forgot-password", authLimiter, wrap(async (req,res) => {
  const email = String(req.body.email||"").trim().toLowerCase();
  const user = await get("SELECT * FROM users WHERE email=?", [email]);
  // Always return the same response to avoid revealing registered emails.
  const message = "If that email is registered, password-reset instructions will be sent.";
  if (!user) return res.json({message});
  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  await run("INSERT OR REPLACE INTO password_resets(user_id,token_hash,expires_at) VALUES(?,?,?)",
    [user.id,tokenHash,Date.now()+30*60*1000]);
  const link = `${process.env.BASE_URL||`http://localhost:${PORT}`}/reset.html?token=${token}`;
  const mailer = transporter();
  if (!mailer) {
    if (!production) console.log("DEV PASSWORD RESET LINK:", link);
    else console.error("Password reset requested but SMTP is not configured.");
    return res.json({message});
  }
  try {
    await mailer.sendMail({from:process.env.MAIL_FROM||process.env.SMTP_USER,to:user.email,
      subject:"Reset your School Fantasy League password",
      text:`Use this link within 30 minutes to reset your password: ${link}\nIf you did not request this, ignore this email.`});
  } catch (e) { console.error("Reset email failed:",e.message); }
  res.json({message});
}));
app.post("/api/reset-password", authLimiter, wrap(async (req,res) => {
  const token = String(req.body.token||"");
  const password = String(req.body.password||"");
  if (password.length < 10) return res.status(400).json({error:"Use at least 10 characters."});
  const hash = crypto.createHash("sha256").update(token).digest("hex");
  const reset = await get("SELECT * FROM password_resets WHERE token_hash=? AND expires_at>?", [hash,Date.now()]);
  if (!reset) return res.status(400).json({error:"This reset link is invalid or expired. Request a new one."});
  const pwHash = await bcrypt.hash(password,12);
  await db.batch([
    {sql:"UPDATE users SET password_hash=? WHERE id=?", args:[pwHash,reset.user_id]},
    {sql:"DELETE FROM password_resets WHERE user_id=?", args:[reset.user_id]}
  ], "write");
  res.json({message:"Password updated. You can now log in."});
}));

app.get("/api/players", wrap(async (req,res) => {
  const players = await all("SELECT * FROM players WHERE active=1 ORDER BY CASE rarity WHEN 'legendary' THEN 1 WHEN 'icon' THEN 2 ELSE 3 END, name");
  res.json(players.map(p=>({...p,points:getPoints(p)})));
}));
app.get("/api/fixtures", wrap(async (req,res) => res.json(await all("SELECT * FROM fixtures ORDER BY kickoff DESC"))));
app.get("/api/leaderboard", wrap(async (req,res) => {
  const users = await all(`SELECT u.id,u.name,COALESCE(s.team_name,'My XI') team_name,
    COALESCE(SUM(CASE WHEN fs.is_starting=1 THEN
      (CASE WHEN p.appearances>0 THEN 2 ELSE 0 END)+p.goals*5+p.assists*3+p.clean_sheets*4+
      (CASE WHEN p.position='GK' THEN p.saves ELSE 0 END)-p.yellow_cards-p.red_cards*3
      ELSE 0 END),0) points
    FROM users u LEFT JOIN fantasy_settings s ON s.user_id=u.id
    LEFT JOIN fantasy_squads fs ON fs.user_id=u.id LEFT JOIN players p ON p.id=fs.player_id
    WHERE u.role='user' GROUP BY u.id ORDER BY points DESC,u.name`);
  res.json(users);
}));
app.get("/api/squad", requireAuth, wrap(async (req,res) => {
  const settings = (await get("SELECT * FROM fantasy_settings WHERE user_id=?", [req.session.user.id])) || {team_name:"My XI"};
  const players = await all(`SELECT p.*,fs.is_starting FROM fantasy_squads fs JOIN players p ON p.id=fs.player_id
    WHERE fs.user_id=? ORDER BY fs.is_starting DESC,p.position`, [req.session.user.id]);
  res.json({settings,players:players.map(p=>({...p,points:getPoints(p)}))});
}));
app.put("/api/squad", requireAuth, wrap(async (req,res) => {
  const ids = Array.isArray(req.body.playerIds) ? [...new Set(req.body.playerIds.map(Number))] : [];
  if (ids.length > 15 || ids.some(id=>!Number.isInteger(id))) return res.status(400).json({error:"A squad can contain up to 15 players."});
  const players = ids.length ? await all(`SELECT * FROM players WHERE active=1 AND id IN (${ids.map(()=>"?").join(",")})`, ids) : [];
  if (players.length !== ids.length) return res.status(400).json({error:"One or more players are unavailable."});
  const cost = players.reduce((s,p)=>s+p.price,0);
  if (cost > 100) return res.status(400).json({error:`Your squad costs ${cost.toFixed(1)} credits. Budget is 100.`});
  const counts = {GK:0,DEF:0,MID:0,FWD:0}; players.forEach(p=>counts[p.position]=(counts[p.position]||0)+1);
  if (counts.GK>2||counts.DEF>5||counts.MID>5||counts.FWD>3) return res.status(400).json({error:"Squad limits: 2 goalkeepers, 5 defenders, 5 midfielders, 3 forwards."});
  const uid = req.session.user.id;
  await db.batch([
    {sql:"DELETE FROM fantasy_squads WHERE user_id=?", args:[uid]},
    ...ids.map((id,i)=>({sql:"INSERT INTO fantasy_squads(user_id,player_id,is_starting) VALUES(?,?,?)", args:[uid,id,i<11?1:0]})),
    {sql:"UPDATE fantasy_settings SET captain_id=?,vice_captain_id=? WHERE user_id=?",
     args:[Number(req.body.captainId)||null,Number(req.body.viceCaptainId)||null,uid]}
  ], "write");
  res.json({ok:true,cost});
}));
app.put("/api/team-name", requireAuth, wrap(async (req,res) => {
  const name=String(req.body.teamName||"").trim().slice(0,30);
  if (!name) return res.status(400).json({error:"Enter a team name."});
  await run("UPDATE fantasy_settings SET team_name=? WHERE user_id=?", [name,req.session.user.id]);
  res.json({ok:true});
}));

app.get("/api/admin/players", requireAdmin, wrap(async (req,res) => res.json(await all("SELECT * FROM players ORDER BY id DESC"))));
app.post("/api/admin/players", requireAdmin, upload.single("image"), wrap(async (req,res) => {
  const b=req.body;
  const name=String(b.name||"").trim().slice(0,60), position=String(b.position||"");
  const rarity=String(b.rarity||"gold").toLowerCase();
  const price=Number(b.price);
  if (!name || !["GK","DEF","MID","FWD"].includes(position) || !["gold","icon","legendary"].includes(rarity) || !Number.isFinite(price)||price<0||price>30)
    return res.status(400).json({error:"Check player name, position, rarity and price."});
  const image = req.file ? await saveImage(req.file) : "";
  const info = await run(`INSERT INTO players(name,position,school_team,price,rarity,image,goals,assists,appearances,clean_sheets,saves,yellow_cards,red_cards)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [name,position,String(b.school_team||"").slice(0,50),price,rarity,image,Number(b.goals)||0,Number(b.assists)||0,Number(b.appearances)||0,
    Number(b.clean_sheets)||0,Number(b.saves)||0,Number(b.yellow_cards)||0,Number(b.red_cards)||0]);
  res.json({id:Number(info.lastInsertRowid)});
}));
app.patch("/api/admin/players/:id", requireAdmin, upload.single("image"), wrap(async (req,res) => {
  const id=Number(req.params.id), old=await get("SELECT * FROM players WHERE id=?", [id]);
  if (!old) return res.status(404).json({error:"Player not found."});
  const b=req.body, rarity=String(b.rarity||old.rarity).toLowerCase();
  if (!["gold","icon","legendary"].includes(rarity)) return res.status(400).json({error:"Invalid card type."});
  const fields=["goals","assists","appearances","clean_sheets","saves","yellow_cards","red_cards"];
  const vals=fields.map(k=>b[k]===undefined?old[k]:Math.max(0,Number(b[k])||0));
  const image = req.file ? await saveImage(req.file) : (b.image||old.image);
  await run(`UPDATE players SET name=?,position=?,school_team=?,price=?,rarity=?,image=?,goals=?,assists=?,appearances=?,clean_sheets=?,saves=?,yellow_cards=?,red_cards=?,active=? WHERE id=?`,
    [String(b.name||old.name).slice(0,60),["GK","DEF","MID","FWD"].includes(b.position)?b.position:old.position,
    String(b.school_team??old.school_team).slice(0,50),Math.max(0,Math.min(30,Number(b.price??old.price)||0)),
    rarity,image,...vals,b.active==="0"?0:1,id]);
  res.json({ok:true});
}));
app.delete("/api/admin/players/:id", requireAdmin, wrap(async (req,res) => {
  await run("UPDATE players SET active=0 WHERE id=?", [Number(req.params.id)]); res.json({ok:true});
}));
app.post("/api/admin/fixtures", requireAdmin, wrap(async (req,res) => {
  const {home_team,away_team,kickoff}=req.body;
  if (!home_team||!away_team||!kickoff) return res.status(400).json({error:"Complete all fixture fields."});
  const info = await run("INSERT INTO fixtures(home_team,away_team,kickoff) VALUES(?,?,?)",
    [String(home_team).slice(0,50),String(away_team).slice(0,50),String(kickoff).slice(0,30)]);
  res.json({id:Number(info.lastInsertRowid)});
}));
app.post("/api/admin/fixtures/:id/result", requireAdmin, wrap(async (req,res) => {
  const id=Number(req.params.id), home=Number(req.body.home_score), away=Number(req.body.away_score);
  if (!Number.isInteger(home)||!Number.isInteger(away)||home<0||away<0||home>30||away>30)
    return res.status(400).json({error:"Enter valid scores."});
  const stats=Array.isArray(req.body.stats)?req.body.stats:[];
  const validIds = new Set((await all("SELECT id FROM players")).map(p=>p.id));
  const statements = [
    {sql:"UPDATE fixtures SET home_score=?,away_score=?,status='played' WHERE id=?", args:[home,away,id]}
  ];
  for (const s of stats) {
    const pid=Number(s.player_id);
    if (!validIds.has(pid)) continue;
    statements.push({
      sql:`INSERT INTO match_stats(fixture_id,player_id,goals,assists,clean_sheet,saves,yellow_cards,red_cards)
       VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(fixture_id,player_id) DO UPDATE SET
       goals=excluded.goals,assists=excluded.assists,clean_sheet=excluded.clean_sheet,saves=excluded.saves,
       yellow_cards=excluded.yellow_cards,red_cards=excluded.red_cards`,
      args:[id,pid,Number(s.goals)||0,Number(s.assists)||0,Number(s.clean_sheet)||0,Number(s.saves)||0,Number(s.yellow_cards)||0,Number(s.red_cards)||0]
    });
  }
  statements.push({
    sql:`UPDATE players SET
      goals=(SELECT COALESCE(SUM(goals),0) FROM match_stats WHERE player_id=players.id),
      assists=(SELECT COALESCE(SUM(assists),0) FROM match_stats WHERE player_id=players.id),
      clean_sheets=(SELECT COALESCE(SUM(clean_sheet),0) FROM match_stats WHERE player_id=players.id),
      saves=(SELECT COALESCE(SUM(saves),0) FROM match_stats WHERE player_id=players.id),
      yellow_cards=(SELECT COALESCE(SUM(yellow_cards),0) FROM match_stats WHERE player_id=players.id),
      red_cards=(SELECT COALESCE(SUM(red_cards),0) FROM match_stats WHERE player_id=players.id)
      WHERE id IN (SELECT player_id FROM match_stats WHERE fixture_id=?)`,
    args:[id]
  });
  await db.batch(statements, "write");
  res.json({ok:true});
}));

app.use(express.static(path.join(__dirname,"public"), { etag:true, maxAge: production ? "1h" : 0 }));
app.get("*",(req,res)=>res.sendFile(path.join(__dirname,"public","index.html")));
app.use((err,req,res,next)=>{
  console.error(err.message);
  res.status(400).json({error:err.message.includes("image")||err.message.includes("Only")?err.message:"Something went wrong."});
});

init()
  .then(() => app.listen(PORT,()=>console.log(`School Fantasy League running on port ${PORT}`)))
  .catch(err => { console.error("Startup failed:", err); process.exit(1); });