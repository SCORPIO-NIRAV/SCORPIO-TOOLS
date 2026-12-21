const cors = (origin, env) => ({
  "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || origin || "*",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Vary": "Origin"
});
const json = (data, status=200, headers={}) => new Response(JSON.stringify(data), {
  status, headers: {"Content-Type":"application/json; charset=utf-8", ...headers}
});
async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), {name:"HMAC",hash:"SHA-256"}, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map(b=>b.toString(16).padStart(2,"0")).join("");
}
function safeEqual(a,b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let out=0; for(let i=0;i<a.length;i++) out |= a.charCodeAt(i)^b.charCodeAt(i); return out===0;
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
export default {
 async fetch(request, env) {
  const origin=request.headers.get("Origin") || "";
  const headers=cors(origin,env);
  if(request.method==="OPTIONS") return new Response(null,{status:204,headers});
  const url=new URL(request.url);
  if(env.ALLOWED_ORIGIN && origin && origin !== env.ALLOWED_ORIGIN) return json({error:"Origin not allowed"},403,headers);
  if(url.pathname==="/api/health" && request.method==="GET") return json({ok:true,service:"SCORPIO TOOLS billing API"},200,headers);
  if(url.pathname==="/api/plans" && request.method==="GET") return json({
    plans:[
      {id:"monthly",name:"SCORPIO PRO Monthly",amount:99,currency:"INR",interval:"month"},
      {id:"yearly",name:"SCORPIO PRO Yearly",amount:799,currency:"INR",interval:"year"}
    ]
  },200,headers);
  if(url.pathname==="/api/subscribe" && request.method==="POST") {
    try {
      if(!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET || !env.MONTHLY_PLAN_ID || !env.YEARLY_PLAN_ID) return json({error:"Billing is not configured yet"},503,headers);
      const body=await request.json();
      const plan=body.plan;
      const email=String(body.email||"").trim().toLowerCase();
      if(!["monthly","yearly"].includes(plan)) return json({error:"Choose a valid plan"},400,headers);
      if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({error:"Enter a valid email address"},400,headers);
      const planId=plan==="monthly"?env.MONTHLY_PLAN_ID:env.YEARLY_PLAN_ID;
      const subscription=await razorpay(env,"/subscriptions",{
        plan_id:planId,total_count:plan==="monthly"?120:10,quantity:1,customer_notify:true,
        notes:{product:"SCORPIO_TOOLS_PRO",plan,email}
      });
      await env.DB.prepare("INSERT INTO subscriptions (subscription_id,email,plan,status,created_at) VALUES (?,?,?,?,?)")
        .bind(subscription.id,email,plan,subscription.status,Date.now()).run();
      return json({subscription_id:subscription.id,checkout_url:subscription.short_url,status:subscription.status},200,headers);
    } catch(e) { return json({error:e.message||"Could not start subscription"},500,headers); }
  }
  if(url.pathname==="/api/webhook" && request.method==="POST") {
    try {
      if(!env.RAZORPAY_WEBHOOK_SECRET) return json({error:"Webhook secret is not configured"},503,headers);
      const raw=await request.text();
      const received=request.headers.get("X-Razorpay-Signature")||"";
      const expected=await hmacHex(env.RAZORPAY_WEBHOOK_SECRET,raw);
      if(!safeEqual(received,expected)) return json({error:"Invalid webhook signature"},401,headers);
      const event=JSON.parse(raw);
      const entity=event.payload?.subscription?.entity;
      if(entity?.id) {
        const status=entity.status || "unknown";
        await env.DB.prepare("UPDATE subscriptions SET status=?,updated_at=? WHERE subscription_id=?")
          .bind(status,Date.now(),entity.id).run();
      }
      return json({received:true},200,headers);
    } catch(e) { return json({error:"Webhook processing failed"},400,headers); }
  }
  if(url.pathname==="/api/access" && request.method==="GET") {
    const email=String(url.searchParams.get("email")||"").trim().toLowerCase();
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({error:"Valid email required"},400,headers);
    const row=await env.DB.prepare("SELECT plan,status FROM subscriptions WHERE email=? ORDER BY updated_at DESC,created_at DESC LIMIT 1").bind(email).first();
    return json({pro:!!row && ["active","authenticated"].includes(row.status),subscription:row||null},200,headers);
  }
  return json({error:"Not found"},404,headers);
 }
};