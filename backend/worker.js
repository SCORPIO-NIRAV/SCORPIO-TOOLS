const cors = (origin, env) => ({
  "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || origin || "*",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type,Authorization",
  "Vary": "Origin"
});
const json = (data, status=200, headers={}) => new Response(JSON.stringify(data), {
  status, headers: {"Content-Type":"application/json; charset=utf-8", ...headers}
});
const emailOK = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const hex = bytes => [...new Uint8Array(bytes)].map(b=>b.toString(16).padStart(2,"0")).join("");
async function sha256(value) {
  return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}
async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), {name:"HMAC",hash:"SHA-256"}, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)));
}
function safeEqual(a,b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let out=0; for(let i=0;i<a.length;i++) out |= a.charCodeAt(i)^b.charCodeAt(i); return out===0;
}
function randomHex(length=32) {
  const bytes=new Uint8Array(length); crypto.getRandomValues(bytes); return hex(bytes);
}
async function razorpay(env, path, body) {
  const auth = btoa(env.RAZORPAY_KEY_ID + ":" + env.RAZORPAY_KEY_SECRET);
  const res = await fetch("https://api.razorpay.com/v1"+path, {
    method:"POST", headers:{"Authorization":"Basic "+auth,"Content-Type":"application/json"},
    body:JSON.stringify(body)
  });
  const data=await res.json();
  if(!res.ok) throw new Error(data.error?.description || "Razorpay request failed");
  return data;
}
async function sendEmail(env, to, subject, html) {
  if(!env.RESEND_API_KEY || !env.RESEND_FROM_EMAIL) throw new Error("Email service is not configured. Add RESEND_FROM_EMAIL in Cloudflare.");
  const res=await fetch("https://api.resend.com/emails",{
    method:"POST",
    headers:{"Authorization":"Bearer "+env.RESEND_API_KEY,"Content-Type":"application/json"},
    body:JSON.stringify({from:env.RESEND_FROM_EMAIL,to:[to],subject,html})
  });
  const data=await res.json();
  if(!res.ok) throw new Error(data.message || data.name || "Could not send email");
  return data;
}
export default {
 async fetch(request, env) {
  const origin=request.headers.get("Origin") || "";
  const headers=cors(origin,env);
  if(request.method==="OPTIONS") return new Response(null,{status:204,headers});
  const url=new URL(request.url);
  if(env.ALLOWED_ORIGIN && origin && origin !== env.ALLOWED_ORIGIN) return json({error:"Origin not allowed"},403,headers);
  if(url.pathname==="/api/health" && request.method==="GET") return json({ok:true,service:"SCORPIO TOOLS billing API"},200,headers);
  if(url.pathname==="/api/plans" && request.method==="GET") return json({plans:[
    {id:"monthly",name:"SCORPIO PRO Monthly",amount:99,currency:"INR",interval:"month"},
    {id:"yearly",name:"SCORPIO PRO Yearly",amount:799,currency:"INR",interval:"year"}
  ]},200,headers);
  if(url.pathname==="/api/subscribe" && request.method==="POST") {
    try {
      if(!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET || !env.MONTHLY_PLAN_ID || !env.YEARLY_PLAN_ID) return json({error:"Billing is not configured yet"},503,headers);
      const body=await request.json(), plan=body.plan, email=String(body.email||"").trim().toLowerCase();
      if(!["monthly","yearly"].includes(plan)) return json({error:"Choose a valid plan"},400,headers);
      if(!emailOK(email)) return json({error:"Enter a valid email address"},400,headers);
      const planId=plan==="monthly"?env.MONTHLY_PLAN_ID:env.YEARLY_PLAN_ID;
      const subscription=await razorpay(env,"/subscriptions",{plan_id:planId,total_count:plan==="monthly"?120:10,quantity:1,customer_notify:true,notes:{product:"SCORPIO_TOOLS_PRO",plan,email}});
      await env.DB.prepare("INSERT INTO subscriptions (subscription_id,email,plan,status,created_at) VALUES (?,?,?,?,?)").bind(subscription.id,email,plan,subscription.status,Date.now()).run();
      return json({subscription_id:subscription.id,checkout_url:subscription.short_url,status:subscription.status},200,headers);
    } catch(e) { return json({error:e.message||"Could not start subscription"},500,headers); }
  }
  if(url.pathname==="/api/send-otp" && request.method==="POST") {
    try {
      if(!env.RESEND_API_KEY || !env.RESEND_FROM_EMAIL) return json({error:"Email service is not configured. Add RESEND_FROM_EMAIL in Cloudflare."},503,headers);
      const body=await request.json(), email=String(body.email||"").trim().toLowerCase();
      if(!emailOK(email)) return json({error:"Enter a valid email address"},400,headers);
      const sub=await env.DB.prepare("SELECT subscription_id FROM subscriptions WHERE email=? AND status IN ('active','authenticated') ORDER BY COALESCE(updated_at,created_at) DESC LIMIT 1").bind(email).first();
      if(!sub) return json({error:"No active SCORPIO PRO subscription found for this email."},403,headers);
      const now=Date.now(), recent=await env.DB.prepare("SELECT created_at FROM email_otps WHERE email=? ORDER BY created_at DESC LIMIT 1").bind(email).first();
      if(recent && now-recent.created_at<60000) return json({error:"Please wait 60 seconds before requesting another OTP."},429,headers);
      const otp=String(crypto.getRandomValues(new Uint32Array(1))[0]%1000000).padStart(6,"0");
      const otpHash=await sha256(email+":"+otp+":"+env.OTP_PEPPER);
      await env.DB.prepare("DELETE FROM email_otps WHERE email=?").bind(email).run();
      await env.DB.prepare("INSERT INTO email_otps (email,otp_hash,expires_at,attempts,created_at) VALUES (?,?,?,0,?)").bind(email,otpHash,now+5*60*1000,now).run();
      try {
        await sendEmail(env,email,"Your SCORPIO TOOLS login code",'<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px;color:#111"><h2>SCORPIO TOOLS</h2><p>Your one-time login code is:</p><div style="font-size:32px;font-weight:bold;letter-spacing:8px;padding:16px;background:#f3f3f3;border-radius:10px;text-align:center">'+otp+'</div><p>This code expires in 5 minutes. Do not share it with anyone.</p><p style="color:#777;font-size:12px">If you did not request this code, you can ignore this email.</p></div>');
      } catch(e) {
        await env.DB.prepare("DELETE FROM email_otps WHERE email=?").bind(email).run();
        return json({error:e.message||"Email delivery failed"},502,headers);
      }
      return json({sent:true,message:"OTP sent. Check your inbox and spam folder."},200,headers);
    } catch(e) { return json({error:e.message||"Could not send OTP"},500,headers); }
  }
  if(url.pathname==="/api/verify-otp" && request.method==="POST") {
    try {
      const body=await request.json(), email=String(body.email||"").trim().toLowerCase(), otp=String(body.otp||"").trim();
      if(!emailOK(email) || !/^\d{6}$/.test(otp)) return json({error:"Enter a valid email and 6-digit OTP."},400,headers);
      const row=await env.DB.prepare("SELECT otp_hash,expires_at,attempts FROM email_otps WHERE email=?").bind(email).first();
      if(!row || row.expires_at<Date.now()) return json({error:"OTP expired. Request a new code."},400,headers);
      if(row.attempts>=5) return json({error:"Too many attempts. Request a new OTP."},429,headers);
      const expected=await sha256(email+":"+otp+":"+env.OTP_PEPPER);
      if(!safeEqual(expected,row.otp_hash)) {
        await env.DB.prepare("UPDATE email_otps SET attempts=attempts+1 WHERE email=?").bind(email).run();
        return json({error:"Incorrect OTP."},400,headers);
      }
      const sub=await env.DB.prepare("SELECT plan,status FROM subscriptions WHERE email=? AND status IN ('active','authenticated') ORDER BY COALESCE(updated_at,created_at) DESC LIMIT 1").bind(email).first();
      if(!sub) return json({error:"No active SCORPIO PRO subscription found."},403,headers);
      const token=randomHex(32), tokenHash=await sha256(token), now=Date.now();
      await env.DB.prepare("DELETE FROM login_sessions WHERE email=? OR expires_at<?").bind(email,now).run();
      await env.DB.prepare("INSERT INTO login_sessions (token_hash,email,expires_at,created_at) VALUES (?,?,?,?)").bind(tokenHash,email,now+30*24*60*60*1000,now).run();
      await env.DB.prepare("DELETE FROM email_otps WHERE email=?").bind(email).run();
      return json({verified:true,token,expires_at:now+30*24*60*60*1000,plan:sub.plan},200,headers);
    } catch(e) { return json({error:e.message||"OTP verification failed"},500,headers); }
  }
  if(url.pathname==="/api/access" && request.method==="GET") {
    const token=(request.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"");
    if(!/^[a-f0-9]{64}$/.test(token)) return json({pro:false},200,headers);
    const tokenHash=await sha256(token);
    const session=await env.DB.prepare("SELECT email FROM login_sessions WHERE token_hash=? AND expires_at>?").bind(tokenHash,Date.now()).first();
    if(!session) return json({pro:false},200,headers);
    const sub=await env.DB.prepare("SELECT plan,status FROM subscriptions WHERE email=? AND status IN ('active','authenticated') ORDER BY COALESCE(updated_at,created_at) DESC LIMIT 1").bind(session.email).first();
    return json({pro:!!sub,plan:sub?.plan||null},200,headers);
  }
  if(url.pathname==="/api/logout" && request.method==="POST") {
    const token=(request.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"");
    if(/^[a-f0-9]{64}$/.test(token)) await env.DB.prepare("DELETE FROM login_sessions WHERE token_hash=?").bind(await sha256(token)).run();
    return json({logged_out:true},200,headers);
  }
  if(url.pathname==="/api/webhook" && request.method==="POST") {
    try {
      if(!env.RAZORPAY_WEBHOOK_SECRET) return json({error:"Webhook secret is not configured"},503,headers);
      const raw=await request.text(), received=request.headers.get("X-Razorpay-Signature")||"", expected=await hmacHex(env.RAZORPAY_WEBHOOK_SECRET,raw);
      if(!safeEqual(received,expected)) return json({error:"Invalid webhook signature"},401,headers);
      const event=JSON.parse(raw), entity=event.payload?.subscription?.entity;
      if(entity?.id) await env.DB.prepare("UPDATE subscriptions SET status=?,updated_at=? WHERE subscription_id=?").bind(entity.status||"unknown",Date.now(),entity.id).run();
      return json({received:true},200,headers);
    } catch(e) { return json({error:"Webhook processing failed"},400,headers); }
  }
  return json({error:"Not found"},404,headers);
 }
};