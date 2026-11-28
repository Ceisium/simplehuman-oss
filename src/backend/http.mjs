import { createAuth, verifiedSession } from '../auth.mjs';
import { encryptTokens } from '../token-crypto.mjs';
import { withSite } from '../site.mjs';
import { accessMode } from '../access.mjs';
import { latestRelease } from '../release.mjs';
const json=(data,status=200,headers={})=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer',...headers}});
const redirect=(url,cookie)=>new Response(null,{status:302,headers:{Location:url,'Cache-Control':'no-store',...(cookie?{'Set-Cookie':cookie}:{})}});
const random=()=>Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
const digest=async(value)=>Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))).toString('hex');
const flowCookie=(state,secure)=>`${secure?'__Host-':''}sh_flow_${state.slice(0,12)}`;
const cookie=(name,value,secure,age)=>`${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure?'; Secure':''}`;
export const workspace=(env,owner)=>env.MAILBOX.getByName(owner);
export async function sessionFor(env,request) {return verifiedSession(createAuth(withSite(env,request)),request);}
async function body(request) {
  const reader=request.body?.getReader();if(!reader) throw new Error('Empty request.');
  const chunks=[];let length=0;
  for(;;) {const {done,value}=await reader.read();if(done) break;length+=value.byteLength;if(length>28*1024*1024){await reader.cancel();throw new Error('This message is too large.');}chunks.push(value);}
  return JSON.parse(Buffer.concat(chunks).toString());
}
export async function handleAPI(request,env,transport=globalThis.fetch.bind(globalThis)) {
  env=withSite(env,request);
  const url=new URL(request.url), origin=env.SITE_URL, secure=origin.startsWith('https:');
  if(url.origin!==origin) return json({ok:false,error:'Invalid origin.'},403);
  try {
    if(url.pathname==='/api/health') return json({status:'ok',service:'simplehuman',version:env.APP_VERSION || 'local',release:env.APP_RELEASE || 'local',backend:'cloudflare',access:accessMode(env)});
    const auth=createAuth(env);
    if(url.pathname.startsWith('/api/auth/')) return auth.handler(request);
    const session=await verifiedSession(auth,request);
    if(!session) return json({ok:false,error:'Sign in to continue.'},401);
    const owner=session.user.id, mailbox=workspace(env,owner);
    if(url.pathname==='/api/version' && request.method==='GET') return json({version:env.APP_VERSION || 'local',latest:await latestRelease(env,transport)});
    if(url.pathname==='/api/gmail/connect' && request.method==='GET') {
      if(request.headers.get('sec-fetch-site')==='cross-site') return json({ok:false,error:'Start sign-in from Simplehuman.'},403);
      const state=random(),nonce=random(),verifier=random(),boot=await mailbox.call(owner,'BOOT',{});
      const calendar=url.searchParams.get('intent')==='calendar', primary=url.searchParams.get('intent')==='primary';
      const account=calendar?boot.accounts.find(a=>a.id===url.searchParams.get('account')):null;
      if(calendar && !account) throw new Error('This account is not available.');
      const expected=calendar?account.email:primary?session.user.email:null;
      await env.DB.prepare('DELETE FROM fresh_oauth WHERE expires < ?').bind(Date.now()).run();
      const pending=await env.DB.prepare('SELECT count(*) AS count FROM fresh_oauth WHERE owner = ?').bind(owner).first();
      if(pending.count>=5) throw new Error('Finish the open Gmail connection first.');
      await env.DB.prepare('INSERT INTO fresh_oauth(hash,owner,nonce,verifier,expectedEmail,calendarAccount,expires) VALUES (?,?,?,?,?,?,?)')
        .bind(await digest(state),owner,await digest(nonce),verifier,expected,account?.id || null,Date.now()+600000).run();
      const target=new URL('https://accounts.google.com/o/oauth2/v2/auth');
      target.search=new URLSearchParams({client_id:env.GOOGLE_CLIENT_ID,redirect_uri:origin+'/api/gmail/callback',response_type:'code',
        scope:'openid email profile https://www.googleapis.com/auth/gmail.modify'+(calendar?' https://www.googleapis.com/auth/calendar.events.owned':''),
        access_type:'offline',prompt:'consent select_account',include_granted_scopes:'true',state,
        code_challenge:Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))).toString('base64url'),code_challenge_method:'S256',
        ...(expected?{login_hint:expected}:{})});
      return redirect(target.href,cookie(flowCookie(state,secure),nonce,secure,600));
    }
    if(url.pathname==='/api/gmail/callback' && request.method==='GET') {
      const state=url.searchParams.get('state')||'';
      if(!/^[\w-]{43}$/.test(state)) throw new Error('Invalid sign-in state.');
      const flow=await env.DB.prepare('DELETE FROM fresh_oauth WHERE hash = ? RETURNING *').bind(await digest(state)).first();
      const name=flowCookie(state,secure),nonce=(request.headers.get('cookie')||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(name+'='))?.slice(name.length+1)||'';
      const clear=cookie(name,'',secure,0);
      if(!flow || flow.owner!==owner || flow.expires<Date.now() || flow.nonce!==await digest(nonce) || url.searchParams.has('error')) return redirect('/connect?error=cancelled',clear);
      const response=await transport('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},
        body:new URLSearchParams({client_id:env.GOOGLE_CLIENT_ID,client_secret:env.GOOGLE_CLIENT_SECRET,code:url.searchParams.get('code')||'',code_verifier:flow.verifier,
          grant_type:'authorization_code',redirect_uri:origin+'/api/gmail/callback'}),signal:AbortSignal.timeout(20000)});
      const token=await response.json();
      if(!response.ok || !token.access_token || !token.scope?.split(' ').includes('https://www.googleapis.com/auth/gmail.modify')) return redirect('/connect?error=permissions',clear);
      const profileResponse=await transport('https://gmail.googleapis.com/gmail/v1/users/me/profile',{headers:{Authorization:'Bearer '+token.access_token},signal:AbortSignal.timeout(20000)});
      const profile=await profileResponse.json(),email=String(profile.emailAddress||'').toLowerCase();
      if(!profileResponse.ok || !email.includes('@') || (flow.expectedEmail && flow.expectedEmail.toLowerCase()!==email)) return redirect('/connect?error=wrong-account',clear);
      const boot=await mailbox.call(owner,'BOOT',{}), old=boot.accounts.find(a=>a.email.toLowerCase()===email);
      if(!token.refresh_token) return redirect('/connect?error=permissions',clear);
      const account={id:old?.id || crypto.randomUUID(),email,name:email.split('@')[0],demo:false,authMode:'web',status:'active',calendarConnected:token.scope.split(' ').includes('https://www.googleapis.com/auth/calendar.events.owned')};
      if(flow.calendarAccount && account.id!==flow.calendarAccount) return redirect('/connect?error=wrong-account',clear);
      const cipher=await encryptTokens({accessToken:token.access_token,refreshToken:token.refresh_token,expiresAt:Date.now()+token.expires_in*1000},owner,env.MAIL_TOKEN_KEY);
      await mailbox.call(owner,'__connect',{account,connection:{cipher,scopes:token.scope,googleId:email}});
      return redirect('/mail',clear);
    }
    if(url.pathname.startsWith('/api/booking/')) {
      const code=url.pathname.split('/').at(-1);
      if(!/^[A-Za-z0-9_-]{43}$/.test(code))throw new Error('This booking link is no longer available.');
      const hash=await digest(code),link=await env.DB.prepare('SELECT owner FROM fresh_links WHERE hash = ? AND active = 1').bind(hash).first();
      if(!link)throw new Error('This booking link is no longer available.');
      let args={hash,action:url.searchParams.has('date')?'slots':'info',date:url.searchParams.get('date')};
      if(request.method==='POST') {
        if(request.headers.get('origin')!==origin||!request.headers.get('content-type')?.startsWith('application/json'))return json({error:'Invalid request.'},403);
        args={...await body(request),hash,action:'book'};
      } else if(request.method!=='GET')return json({error:'Not found.'},404);
      return json(await workspace(env,link.owner).call(link.owner,'__publicBooking',args));
    }
    if(url.pathname==='/api/rpc' && request.method==='POST') {
      if(request.headers.get('origin')!==origin || request.headers.get('x-simplehuman-request')!=='1' || !request.headers.get('content-type')?.startsWith('application/json')) return json({ok:false,error:'Invalid request.'},403);
      const {method,args={}}=await body(request);
      if(typeof method!=='string' || method.startsWith('__') || !args || typeof args!=='object' || Array.isArray(args)) throw new Error('Invalid request.');
      if(method.startsWith('TEAM_')) {
        if(method==='TEAM_SHARE') {const state=await mailbox.call(owner,'BOOT',{});if(!state.accounts.some(a=>a.id===args.accountId))throw new Error('This Gmail account is not available.');}
        if(method==='TEAM_JOIN') {if(typeof args.code!=='string'||args.code.length>100)throw new Error('Invalid invitation.');args.hash=await digest(args.code);}
        return json({ok:true,data:await env.COLLABORATION.getByName('simplehuman-teams').call({id:owner,name:session.user.name},method,args)});
      }
      if(method==='BOOKING_CREATE') args.origin=origin;
      if(method==='INSIGHTS' || method.startsWith('AI_')) return json({ok:true,data:await mailbox.assist(owner,method,args)});
      return json({ok:true,data:await mailbox.call(owner,method,args)});
    }
    return json({ok:false,error:'Not found.'},404);
  } catch(error) {
    return json({ok:false,error:error.message?.length<250 && !error.message.includes('\n')?error.message:'The request could not complete. Try again.',
      ...(error.retryAt?{retryAt:error.retryAt,provider:error.provider,code:'PROVIDER_RATE_LIMIT'}:{})},error.status || 400);
  }
}
