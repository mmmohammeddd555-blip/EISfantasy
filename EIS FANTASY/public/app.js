const $=s=>document.querySelector(s);
let me=null, players=[], squad=[];
const api=async(url,opts={})=>{
  const res=await fetch(url,{credentials:"same-origin",...opts,headers:{...(opts.body instanceof FormData?{}:{"Content-Type":"application/json"}),...(opts.headers||{})}});
  const data=await res.json().catch(()=>({}));
  if(!res.ok) throw new Error(data.error||"Something went wrong.");
  return data;
};
const toast=msg=>{const t=$("#toast");t.textContent=msg;t.classList.add("show");setTimeout(()=>t.classList.remove("show"),2800)};
const modal=html=>{$("#modalContent").innerHTML=html;$("#modal").classList.remove("hidden")};
const closeModal=()=>$("#modal").classList.add("hidden");
document.addEventListener("click",e=>{if(e.target.classList.contains("close-modal")||e.target.classList.contains("modal-backdrop"))closeModal()});
function authForm(mode="login"){
 const signup=mode==="signup";
 modal(`<div class="eyebrow">RIVALS ACCOUNT ACCESS</div><h2 class="modal-title">${signup?"JOIN THE LEAGUE":"WELCOME BACK"}</h2><p class="modal-desc">${signup?"Create your manager account and build your fantasy squad.":"Log in to manage your squad and follow the league."}</p>
 <form id="authForm" class="form-stack">${signup?'<label class="form-label">Display name</label><input class="form-input" name="name" maxlength="50" required placeholder="Your name">':''}
 <label class="form-label">Email</label><input class="form-input" name="email" type="email" required autocomplete="email" placeholder="you@example.com">
 <label class="form-label">Password</label><input class="form-input" name="password" type="password" required minlength="10" autocomplete="${signup?"new-password":"current-password"}" placeholder="At least 10 characters">
 <button class="btn btn-primary form-submit">${signup?"Create account":"Log in"} ↗</button></form>
 <div class="form-switch">${signup?'Already registered? <a href="#" id="switchAuth">Log in</a>':'New manager? <a href="#" id="switchAuth">Create account</a> · <a href="#" id="forgotLink">Forgot password?</a>'}</div>`);
 $("#authForm").onsubmit=async e=>{e.preventDefault();const body=Object.fromEntries(new FormData(e.target));try{const d=await api(signup?"/api/register":"/api/login",{method:"POST",body:JSON.stringify(body)});me=d.user;closeModal();await refresh();toast("Welcome to the league, "+me.name+".")}catch(err){toast(err.message)}};
 $("#switchAuth").onclick=e=>{e.preventDefault();authForm(signup?"login":"signup")};
 const forgot=$("#forgotLink");if(forgot)forgot.onclick=e=>{e.preventDefault();forgotForm()};
}
function forgotForm(){modal(`<div class="eyebrow">ACCOUNT RECOVERY</div><h2 class="modal-title">RESET PASSWORD</h2><p class="modal-desc">Enter your account email. If it is registered, we will send a secure reset link.</p><form id="forgotForm" class="form-stack"><label class="form-label">Email address</label><input class="form-input" type="email" name="email" required><button class="btn btn-primary form-submit">Send reset link</button></form><p class="form-switch"><a href="#" id="backLogin">Back to login</a></p>`);$("#forgotForm").onsubmit=async e=>{e.preventDefault();try{const d=await api("/api/forgot-password",{method:"POST",body:JSON.stringify(Object.fromEntries(new FormData(e.target)))});modal(`<h2 class="modal-title">CHECK YOUR EMAIL</h2><p class="modal-desc">${d.message}</p><button class="btn btn-primary" id="doneReset">Done</button>`);$("#doneReset").onclick=closeModal}catch(err){toast(err.message)}};$("#backLogin").onclick=e=>{e.preventDefault();authForm("login")}}
async function refresh(){
 try{me=(await api("/api/me")).user}catch{}
 $("#loginBtn").classList.toggle("hidden",!!me);$("#signupBtn").classList.toggle("hidden",!!me);
 $("#userChip").classList.toggle("hidden",!me);if(me)$("#userChip").innerHTML=`${escapeHtml(me.name)} · <a href="#" id="logout">LOG OUT</a> ${me.role==="admin"?'· <a href="#" id="adminOpen">ADMIN</a>':''}`;
 $("#playerCount").textContent=players.length;const fixtures=await api("/api/fixtures");$("#fixtureCount").textContent=fixtures.length;
 const leaders=await api("/api/leaderboard");$("#managerCount").textContent=leaders.length;
 renderFixtures(fixtures);renderLeaders(leaders);renderPlayers();
 if(me){$("#logout").onclick=async e=>{e.preventDefault();await api("/api/logout",{method:"POST"});me=null;await refresh();toast("Logged out.")};if(me.role==="admin")$("#adminOpen").onclick=e=>{e.preventDefault();adminPanel()};await loadSquad()}else $("#squadPanel").innerHTML="<p>Log in to build and manage your fantasy squad.</p>";
}
function escapeHtml(s){return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function renderPlayers(){
 const q=$("#playerSearch").value.toLowerCase(),pos=$("#positionFilter").value;
 const shown=players.filter(p=>(p.name+" "+p.school_team).toLowerCase().includes(q)&&(!pos||p.position===pos));
 $("#playerGrid").innerHTML=shown.length?shown.map(p=>`<article class="player-card ${p.rarity}"><img class="card-skin" src="/assets/${p.rarity}-card.webp" alt=""><span class="card-ribbon">${p.rarity.toUpperCase()}</span><span class="card-price">${p.price.toFixed(1)} CR</span><div class="card-art">${p.image?`<img src="${escapeHtml(p.image)}" alt="${escapeHtml(p.name)}">`:'<span class="silhouette">♟</span>'}</div><div class="card-bottom"><div class="card-pos">${p.position} · ${escapeHtml(p.school_team||"SCHOOL LEAGUE")}</div><div class="card-name">${escapeHtml(p.name)}</div><div class="card-team">FANTASY PLAYER</div><div class="card-metrics"><span><b>${p.goals}</b>GOALS</span><span><b>${p.assists}</b>ASSISTS</span><span><b>${p.points}</b>PTS</span></div></div></article>`).join(""):'<p class="muted">No players match your search.</p>';
}
function renderFixtures(list){$("#fixtureList").innerHTML=list.length?list.map(f=>`<div class="fixture"><div><div class="fixture-teams">${escapeHtml(f.home_team)} <span style="color:#6f849d">VS</span> ${escapeHtml(f.away_team)}</div><div class="fixture-date">${escapeHtml(f.kickoff)}</div></div><div style="text-align:right"><div class="fixture-score">${f.status==="played"?`${f.home_score} — ${f.away_score}`:"VS"}</div><div class="status">${f.status.toUpperCase()}</div></div></div>`).join(""):'<p class="muted">No fixtures published yet.</p>'}
function renderLeaders(list){$("#leaderList").innerHTML=list.length?list.map((u,i)=>`<div class="leader"><span class="rank">${String(i+1).padStart(2,"0")}</span><div><div class="leader-name">${escapeHtml(u.name)}</div><div class="leader-team">${escapeHtml(u.team_name)}</div></div><div class="leader-points">${u.points} PTS</div></div>`).join(""):'<p class="muted">No managers yet. Be the first.</p>'}
async function loadSquad(){
 const d=await api("/api/squad");squad=d.players;
 const cost=squad.reduce((s,p)=>s+p.price,0);
 $("#squadPanel").innerHTML=`<div class="squad-summary"><span>TEAM <b>${escapeHtml(d.settings.team_name)}</b></span><span>SQUAD <b>${squad.length}/15</b></span><span>BUDGET USED <b>${cost.toFixed(1)}/100 CR</b></span></div><div class="squad-mini">${squad.length?squad.map(p=>`<span class="mini-player">${escapeHtml(p.name)}${p.is_starting?' · XI':' · SUB'}<small>${p.position} · ${p.points} PTS</small></span>`).join(""):'Your squad is empty. Select Manage squad to start building.'}</div>`;
}
function squadBuilder(){
 const selected=new Set(squad.map(p=>p.id));
 modal(`<div class="eyebrow">TRANSFER MARKET</div><h2 class="modal-title">BUILD YOUR SQUAD</h2><p class="modal-desc">Choose up to 15 players. Budget: 100 credits. Limits: 2 GK, 5 DEF, 5 MID, 3 FWD. First 11 selected become your starting XI.</p>
 <label class="form-label">Team name</label><input id="teamName" class="form-input" maxlength="30" value="My XI"><div class="squad-summary" id="builderSummary"></div>
 <div class="builder-list" id="builderList">${players.map(p=>`<div class="builder-player"><span><b>${escapeHtml(p.name)}</b><br><small>${p.position} · ${p.price} CR · ${p.rarity}</small></span><small>${p.goals} G · ${p.assists} A</small><button class="btn ${selected.has(p.id)?"btn-ghost":"btn-primary"} small-btn" data-player="${p.id}">${selected.has(p.id)?"Remove":"Add"}</button></div>`).join("")}</div>
 <button class="btn btn-primary form-submit" id="saveSquad">Save squad</button>`);
 const update=()=>{const chosen=players.filter(p=>selected.has(p.id));$("#builderSummary").innerHTML=`<span>${chosen.length}/15 players</span><span>${chosen.reduce((s,p)=>s+p.price,0).toFixed(1)}/100 credits</span>`;$("#builderList").querySelectorAll("[data-player]").forEach(b=>{const yes=selected.has(Number(b.dataset.player));b.textContent=yes?"Remove":"Add";b.className=`btn ${yes?"btn-ghost":"btn-primary"} small-btn`})};
 update();$("#builderList").onclick=e=>{const b=e.target.closest("[data-player]");if(!b)return;const id=Number(b.dataset.player);if(selected.has(id))selected.delete(id);else if(selected.size<15)selected.add(id);else return toast("Squad limit is 15 players.");update()};
 $("#saveSquad").onclick=async()=>{try{const ids=[...selected];const captainId=ids[0]||null,viceCaptainId=ids[1]||null;await api("/api/squad",{method:"PUT",body:JSON.stringify({playerIds:ids,captainId,viceCaptainId})});await api("/api/team-name",{method:"PUT",body:JSON.stringify({teamName:$("#teamName").value})});closeModal();await loadSquad();toast("Squad saved.")}catch(err){toast(err.message)}};
}
async function adminPanel(){
 const list=await api("/api/admin/players");
 modal(`<div class="eyebrow">CONTROL ROOM · ADMIN ONLY</div><h2 class="modal-title">LEAGUE MANAGEMENT</h2><p class="modal-desc">Add players, upload their pictures, edit stats and switch card rarity. Publish fixtures and match results.</p>
 <div class="admin-panel"><h3>PLAYER EDITOR</h3><form id="playerForm" class="form-stack" enctype="multipart/form-data">
 <div class="admin-grid"><input class="form-input" name="name" placeholder="Player full name" required><select class="form-input" name="position"><option>GK</option><option>DEF</option><option>MID</option><option>FWD</option></select><input class="form-input" name="school_team" placeholder="School team"><input class="form-input" name="price" type="number" min="0" max="30" step=".5" placeholder="Price (credits)" required><select class="form-input" name="rarity"><option value="gold">Gold</option><option value="icon">Icon</option><option value="legendary">Legendary</option></select><input class="form-input" name="image" type="file" accept="image/png,image/jpeg,image/webp"></div>
 <div class="admin-grid">${["goals","assists","appearances","clean_sheets","saves","yellow_cards","red_cards"].map(x=>`<input class="form-input" name="${x}" type="number" min="0" placeholder="${x.replace("_"," ")}">`).join("")}</div><button class="btn btn-primary">Add player</button></form><div class="admin-list">${list.map(p=>`<div class="admin-item"><span>${escapeHtml(p.name)} · ${p.rarity} · ${p.position}</span><span><button class="btn btn-ghost small-btn" data-edit="${p.id}">Edit</button><button class="btn btn-ghost small-btn" data-delete="${p.id}">Hide</button></span></div>`).join("")}</div></div>
 <div class="admin-panel"><h3>FIXTURE CREATOR</h3><form id="fixtureForm" class="form-stack"><div class="admin-grid"><input class="form-input" name="home_team" placeholder="Home team" required><input class="form-input" name="away_team" placeholder="Away team" required></div><input class="form-input" name="kickoff" placeholder="Date & time (e.g. 12 Dec · 2:30 PM)" required><button class="btn btn-primary">Publish fixture</button></form></div>
 <div class="admin-panel"><h3>RECORD MATCH RESULT</h3><form id="resultForm" class="form-stack"><select class="form-input" name="fixture_id" required><option value="">Choose fixture</option>${(await api("/api/fixtures")).map(f=>`<option value="${f.id}">${escapeHtml(f.home_team)} vs ${escapeHtml(f.away_team)} · ${escapeHtml(f.kickoff)}</option>`).join("")}</select><div class="admin-grid"><input class="form-input" name="home_score" type="number" min="0" placeholder="Home score" required><input class="form-input" name="away_score" type="number" min="0" placeholder="Away score" required></div><p class="muted">Player stats are edited from each player's Edit button. Match result updates the fixture score.</p><button class="btn btn-primary">Save result</button></form></div>`);
 $("#playerForm").onsubmit=async e=>{e.preventDefault();try{await api("/api/admin/players",{method:"POST",body:new FormData(e.target)});toast("Player added.");await refresh();adminPanel()}catch(err){toast(err.message)}};
 $("#fixtureForm").onsubmit=async e=>{e.preventDefault();try{await api("/api/admin/fixtures",{method:"POST",body:JSON.stringify(Object.fromEntries(new FormData(e.target)))});toast("Fixture published.");await refresh();adminPanel()}catch(err){toast(err.message)}};
 $("#resultForm").onsubmit=async e=>{e.preventDefault();const b=Object.fromEntries(new FormData(e.target));try{await api(`/api/admin/fixtures/${b.fixture_id}/result`,{method:"POST",body:JSON.stringify({home_score:b.home_score,away_score:b.away_score})});toast("Result saved.");await refresh();adminPanel()}catch(err){toast(err.message)}};
 $("#modalContent").querySelectorAll("[data-delete]").forEach(b=>b.onclick=async()=>{if(!confirm("Hide this player from the market?"))return;try{await api(`/api/admin/players/${b.dataset.delete}`,{method:"DELETE"});await refresh();adminPanel()}catch(e){toast(e.message)}});
 $("#modalContent").querySelectorAll("[data-edit]").forEach(b=>b.onclick=()=>editPlayer(list.find(p=>p.id===Number(b.dataset.edit))));
}
function editPlayer(p){
 modal(`<div class="eyebrow">PLAYER CARD CUSTOMISATION</div><h2 class="modal-title">EDIT PLAYER</h2><p class="modal-desc">Update stats and change the card design whenever you want.</p><form id="editPlayerForm" class="form-stack"><input class="form-input" name="name" value="${escapeHtml(p.name)}" required><div class="admin-grid"><select class="form-input" name="position">${["GK","DEF","MID","FWD"].map(x=>`<option ${p.position===x?"selected":""}>${x}</option>`)}</select><select class="form-input" name="rarity">${["gold","icon","legendary"].map(x=>`<option ${p.rarity===x?"selected":""} value="${x}">${x.toUpperCase()}</option>`)}</select><input class="form-input" name="school_team" value="${escapeHtml(p.school_team)}" placeholder="Team"><input class="form-input" name="price" type="number" step=".5" value="${p.price}"></div><label class="form-label">Replace player image (optional)</label><input class="form-input" name="image" type="file" accept="image/png,image/jpeg,image/webp">${["goals","assists","appearances","clean_sheets","saves","yellow_cards","red_cards"].map(x=>`<input class="form-input" name="${x}" type="number" min="0" value="${p[x]}" placeholder="${x}">`).join("")}<button class="btn btn-primary">Save player changes</button></form>`);
 $("#editPlayerForm").onsubmit=async e=>{e.preventDefault();try{await api(`/api/admin/players/${p.id}`,{method:"PATCH",body:new FormData(e.target)});toast("Player updated.");await refresh();adminPanel()}catch(err){toast(err.message)}};
}
$("#loginBtn").onclick=()=>authForm("login");$("#signupBtn").onclick=()=>authForm("signup");$("#heroJoin").onclick=()=>me?($("#myteam").scrollIntoView(),squadBuilder()):authForm("signup");$("#editSquadBtn").onclick=()=>me?squadBuilder():authForm("login");
$("#playerSearch").oninput=renderPlayers;$("#positionFilter").onchange=renderPlayers;
(async()=>{try{players=await api("/api/players");await refresh()}catch(e){toast(e.message)}})();

// Original, lightweight Web Audio loop. Starts only after the user taps Music.
let audioCtx=null,musicTimer=null,musicOn=false;
function playMusic(){if(!audioCtx)audioCtx=new (window.AudioContext||window.webkitAudioContext)();audioCtx.resume();const notes=[110,146.83,164.81,220,164.81,146.83];let i=0;musicTimer=setInterval(()=>{const osc=audioCtx.createOscillator(),gain=audioCtx.createGain();osc.type="triangle";osc.frequency.value=notes[i++%notes.length];gain.gain.setValueAtTime(.0001,audioCtx.currentTime);gain.gain.exponentialRampToValueAtTime(.035,audioCtx.currentTime+.04);gain.gain.exponentialRampToValueAtTime(.0001,audioCtx.currentTime+.65);osc.connect(gain);gain.connect(audioCtx.destination);osc.start();osc.stop(audioCtx.currentTime+.7)},420)}
$("#musicBtn").onclick=()=>{musicOn=!musicOn;if(musicOn)playMusic();else clearInterval(musicTimer);$("#musicBtn").innerHTML=musicOn?'♫ <span>Music on</span>':'♫ <span>Music off</span>'};
