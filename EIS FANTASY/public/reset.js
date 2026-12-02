document.querySelector("#resetForm").onsubmit=async e=>{
 e.preventDefault();const f=new FormData(e.target);
 if(f.get("password")!==f.get("confirm")){document.querySelector("#message").textContent="Passwords do not match.";return}
 try{
  const r=await fetch("/api/reset-password",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({token:new URLSearchParams(location.search).get("token"),password:f.get("password")})});
  const d=await r.json();if(!r.ok)throw Error(d.error);
  document.querySelector("#message").textContent=d.message;e.target.reset();
 }catch(err){document.querySelector("#message").textContent=err.message}
};