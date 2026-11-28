import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdirSync,readFileSync} from 'node:fs';
import {build} from 'esbuild';
import {workerCompatibleSource} from '../build/worker-compat.mjs';
const require=createRequire(new URL('../package.json',import.meta.url));
const {Miniflare,convertV4MiniflareOptions}=require('miniflare');
const origin='https://simplehuman.test';

async function setup(t) {
 mkdirSync('.local/cloudflare-tests',{recursive:true});
 const path='.local/cloudflare-tests/worker.mjs';
 await build({stdin:{contents:`
 import {Mailbox,ProviderGate,Collaboration} from './src/backend/objects.ts';
 import {handleAPI} from './src/backend/http.mjs';
 import {encryptTokens} from './src/token-crypto.mjs';
 export {Mailbox,ProviderGate,Collaboration};
 export default {async fetch(request,env){
  const url=new URL(request.url);
  if(url.pathname==='/__seed') {
   const {email='owner@example.test',id='owner',mailbox='mailbox-a'}=await request.json();
   const now=Date.now();
   await env.DB.prepare('INSERT OR IGNORE INTO user(id,name,email,emailVerified,createdAt,updatedAt) VALUES (?,?,?,1,?,?)').bind(id,'Synthetic Owner',email,now,now).run();
   await env.DB.prepare('INSERT OR REPLACE INTO session(id,token,userId,expiresAt,createdAt,updatedAt) VALUES (?,?,?,?,?,?)').bind(id,id+'-token',id,now+3600000,now,now).run();
   const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(env.BETTER_AUTH_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign']);
   const sig=Buffer.from(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(id+'-token'))).toString('base64');
   if(mailbox) await env.MAILBOX.getByName(id).call(id,'__connect',{account:{id:mailbox,email,name:'Fixture',demo:false,authMode:'web',calendarConnected:true},connection:{scopes:'https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/calendar.events.owned',cipher:await encryptTokens({accessToken:email,refreshToken:'refresh:'+email,expiresAt:now+3600000},id,env.MAIL_TOKEN_KEY)}});
   return Response.json({cookie:'__Secure-better-auth.session_token='+encodeURIComponent(id+'-token.'+sig)});
  }
  if(url.pathname==='/__alarm'){await env.MAILBOX.getByName('owner').call('owner','__alarm',{});return Response.json({ok:true});}
  return handleAPI(request,env);
 }};`,resolveDir:process.cwd(),sourcefile:'test-worker.ts'},outfile:path,bundle:true,format:'esm',platform:'node',external:['cloudflare:workers'],plugins:[{name:'worker-compat',setup(build){build.onLoad({filter:/email-reply-parser[\\/]dist[\\/]regex\.js$/},async({path})=>({contents:workerCompatibleSource(path,readFileSync(path,'utf8')),loader:'js'}));}}],logLevel:'silent'});
 const calls=[],events=new Map();let ambiguous=false;
 const outbound=async(request)=>{
  const url=new URL(request.url),method=request.method,auth=request.headers.get('authorization');calls.push({url:url.href,method,auth});
  if(url.hostname==='oauth2.googleapis.com')return Response.json({access_token:'owner@example.test',refresh_token:'synthetic-refresh',expires_in:3600,scope:'openid email https://www.googleapis.com/auth/gmail.modify'});
  if(url.hostname==='gmail.googleapis.com') {
   const p=url.pathname;
   if(p.endsWith('/profile'))return Response.json({emailAddress:'owner@example.test'});
   if(p.endsWith('/labels'))return Response.json({labels:[{id:'INBOX',name:'Inbox'}]});
   if(p.endsWith('/threads'))return Response.json({threads:[{id:'fixture-thread'}],resultSizeEstimate:1});
   if(p.endsWith('/threads/fixture-thread'))return Response.json({id:'fixture-thread',snippet:'Fixture',messages:[{id:'fixture-message',internalDate:String(Date.now()),labelIds:['INBOX'],payload:{mimeType:'text/plain',headers:[{name:'From',value:'Fixture <fixture@example.test>'},{name:'Subject',value:'Synthetic subject'}],body:{data:Buffer.from('Synthetic body').toString('base64url')}}}]});
   if(p.endsWith('/messages/send')){if(ambiguous) return new Response('Uncertain',{status:500});return Response.json({id:'sent-fixture',threadId:'sent-thread'});}
   if(p.endsWith('/drafts'))return Response.json(method==='GET'?{drafts:[]}:{id:'fixture-draft'});
   return Response.json({id:'fixture-thread'});
  }
  if(url.hostname==='www.googleapis.com') {
   const id=url.pathname.split('/').at(-1),data=method==='POST'||method==='PATCH'?await request.json():null;
   if(method==='GET' && id==='events')return Response.json({items:[...events.values()]});
   if(method==='GET')return events.has(id)?Response.json(events.get(id)):Response.json({error:{message:'Not found'}},{status:404});
   if(method==='POST'){const event={...data,etag:'"v1"',organizer:{self:true}};events.set(data.id,event);return Response.json(event);}
   if(method==='PATCH'){const event={...events.get(id),...data,etag:'"v2"'};events.set(id,event);return Response.json(event);}
   if(method==='DELETE'){events.delete(id);return new Response(null,{status:204});}
  }
  throw new Error('Unexpected test network request to '+url.hostname);
 };
 const mf=new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',modules:true,scriptPath:path,compatibilityDate:'2026-10-23',compatibilityFlags:['nodejs_compat'],
  d1Databases:['DB'],r2Buckets:['ATTACHMENTS'],durableObjects:{MAILBOX:{className:'Mailbox',useSQLite:true},PROVIDER:{className:'ProviderGate',useSQLite:true},COLLABORATION:{className:'Collaboration',useSQLite:true}},
  bindings:{SITE_URL:origin,ALLOWED_EMAILS:'owner@example.test',BETTER_AUTH_SECRET:'synthetic-local-session-secret-at-least-32-characters',MAIL_TOKEN_KEY:'ab'.repeat(32),SIMPLEHUMAN_RECOVERY_MODE:'0',GOOGLE_CLIENT_ID:'synthetic',GOOGLE_CLIENT_SECRET:'synthetic'},outboundService:outbound}));
 t.after(()=>mf.dispose());
 const db=await mf.getD1Database('DB');
 for(const file of ['0001_application.sql','0002_auth.sql','0003_fresh.sql'])for(const statement of readFileSync('migrations/'+file,'utf8').replace(/^--.*$/gm,'').split(';').map(s=>s.trim()).filter(Boolean))await db.prepare(statement).run();
 const seed=await mf.dispatchFetch(origin+'/__seed',{method:'POST',body:'{}'});const {cookie}=await seed.json();
 const rpc=async(method,args={},cookieValue=cookie)=>{const r=await mf.dispatchFetch(origin+'/api/rpc',{method:'POST',headers:{cookie:cookieValue,origin,'content-type':'application/json','x-simplehuman-request':'1'},body:JSON.stringify({method,args})});return {status:r.status,...await r.json()};};
 const dispatch=mf.dispatchFetch.bind(mf);
 return {mf:{dispatchFetch:(url,init)=>dispatch(url,{...init,redirect:'manual'})},db,cookie,rpc,calls,events,setAmbiguous:(value)=>ambiguous=value};
}
const draft=(extra={})=>({id:'draft-a',accountId:'mailbox-a',to:'recipient@example.test',cc:'',bcc:'',subject:'Synthetic draft',body:'Synthetic body.',attachments:[],...extra});

test('fresh owner-only app: sessions, real RPC, Gmail reads, drafts, private R2, and durable send', {timeout:60000},async(t)=>{
 const {mf,db,cookie,rpc,calls}=await setup(t);
 assert.equal((await rpc('BOOT')).data.accounts.length,1);
 assert.equal((await rpc('BOOT',{},'')).status,401);
 const denied=await mf.dispatchFetch(origin+'/__seed',{method:'POST',body:JSON.stringify({id:'outsider',email:'outsider@example.test',mailbox:null})});
 assert.equal((await rpc('BOOT',{},(await denied.json()).cookie)).status,401);
 assert.equal((await rpc('__alarm')).ok,false);
 const csrf=await mf.dispatchFetch(origin+'/api/rpc',{method:'POST',headers:{cookie,origin:'https://other.test','content-type':'application/json','x-simplehuman-request':'1'},body:JSON.stringify({method:'BOOT'})});assert.equal(csrf.status,403);
 const list=await rpc('LIST',{accountId:'mailbox-a',view:'Inbox'});assert.equal(list.ok,true,JSON.stringify(list));assert.equal(list.data.threads[0].subject,'Synthetic subject');
 const thread=await rpc('THREAD',{accountId:'mailbox-a',threadId:'fixture-thread'});assert.equal(thread.data.messages[0].text,'Synthetic body');
 assert.equal((await rpc('THREAD',{accountId:'foreign-mailbox',threadId:'fixture-thread'})).ok,false);
 const attachment={filename:'fixture.txt',mimeType:'text/plain',size:3,data:Buffer.from('abc').toString('base64')};
 const saved=await rpc('SAVE_DRAFT',{accountId:'mailbox-a',draft:draft({attachments:[attachment]})});assert.equal(saved.ok,true,JSON.stringify(saved));assert.equal(saved.data.version,1);assert.ok(saved.data.attachments[0].storageId);
 const download=await rpc('ATTACHMENT',{accountId:'mailbox-a',storageId:saved.data.attachments[0].storageId});assert.equal(download.data.data,attachment.data);
 assert.equal((await rpc('SAVE_DRAFT',{accountId:'mailbox-a',draft:draft({body:'Stale edit'})})).ok,false);
 const queued=await rpc('QUEUE_SEND',{accountId:'mailbox-a',draft:saved.data,instant:true});assert.equal(queued.ok,true,JSON.stringify(queued));
 await mf.dispatchFetch(origin+'/__alarm');
 const sent=calls.filter(c=>c.url.endsWith('/messages/send'));assert.equal(sent.length,1);
 await mf.dispatchFetch(origin+'/__alarm');assert.equal(calls.filter(c=>c.url.endsWith('/messages/send')).length,1);
 assert.equal((await rpc('QUEUE_SEND',{accountId:'mailbox-a',draft:saved.data,instant:true})).ok,false);
 const stored=await db.prepare('SELECT value FROM fresh_workspaces WHERE owner = ?').bind('owner').first();
 assert.ok(!stored.value.includes('"accessToken"'));assert.ok(!stored.value.includes('Synthetic body returned'));
});

test('fresh Calendar, shared-draft revision checks, membership, and revoked booking links', {timeout:60000},async(t)=>{
 const {rpc,events}=await setup(t);
 const create=await rpc('CALENDAR_CREATE',{accountId:'mailbox-a',event:{id:'a'.repeat(32),summary:'Synthetic event',start:'2026-11-15T09:00:00Z',end:'2026-11-15T09:30:00Z'}});
 assert.equal(create.ok,true,JSON.stringify(create));assert.equal(events.size,1);
 const update=await rpc('CALENDAR_UPDATE',{accountId:'mailbox-a',etag:'"old"',event:{id:'a'.repeat(32),summary:'Bad edit',start:'2026-11-15T09:00:00Z',end:'2026-11-15T09:30:00Z'}});assert.equal(update.ok,false);
 const team=await rpc('TEAM_CREATE',{name:'Synthetic team'});assert.equal(team.ok,true,JSON.stringify(team));
 const share=await rpc('TEAM_SHARE',{accountId:'mailbox-a',teamId:team.data,kind:'draft',sourceId:'draft-a',title:'Shared draft',content:draft()});assert.equal(share.ok,true,JSON.stringify(share));
 assert.equal((await rpc('TEAM_READ',{shareId:share.data})).data.revision,1);
 assert.equal((await rpc('TEAM_UPDATE_DRAFT',{shareId:share.data,revision:0,content:draft()})).ok,false);
 assert.equal((await rpc('TEAM_REVOKE',{shareId:share.data})).ok,true);
 assert.equal((await rpc('TEAM_READ',{shareId:share.data})).ok,false);
 const link=await rpc('BOOKING_CREATE',{accountId:'mailbox-a',title:'Fixture booking',host:'Owner',rules:{timeZone:'UTC',duration:30,days:[1,2,3,4,5],start:540,end:1020,notice:60,buffer:0}});
 assert.equal(link.ok,true,JSON.stringify(link));
 assert.equal((await rpc('BOOKING_REVOKE',{accountId:'mailbox-a',id:link.data.id})).ok,true);
 assert.equal((await rpc('BOOKING_LIST',{accountId:'mailbox-a'})).data[0].active,false);
});

test('an uncertain send is never retried by an alarm or client request', {timeout:60000},async(t)=>{
 const {mf,rpc,calls,setAmbiguous}=await setup(t);setAmbiguous(true);
 const queued=await rpc('QUEUE_SEND',{accountId:'mailbox-a',draft:draft(),instant:true});assert.equal(queued.ok,true,JSON.stringify(queued));
 await mf.dispatchFetch(origin+'/__alarm');await mf.dispatchFetch(origin+'/__alarm');
 const state=await rpc('BOOT');assert.equal(state.data.jobs[0].status,'needs_review');
 assert.equal(calls.filter(c=>c.url.endsWith('/messages/send')).length,1);
 assert.equal((await rpc('CANCEL_JOB',{accountId:'mailbox-a',jobId:queued.data.job.id})).ok,false);
});


test('Gmail connection uses one-use state, PKCE, an owner session, and a matching browser nonce', {timeout:60000},async(t)=>{
 const {mf,cookie,rpc,calls}=await setup(t);
 const denied=await mf.dispatchFetch(origin+'/api/gmail/connect?intent=primary',{headers:{cookie,'sec-fetch-site':'cross-site'}});
 assert.equal(denied.status,403);
 const start=await mf.dispatchFetch(origin+'/api/gmail/connect?intent=primary',{headers:{cookie}});
 assert.equal(start.status,302);
 const target=new URL(start.headers.get('location'));assert.equal(target.hostname,'accounts.google.com');
 assert.equal(target.searchParams.get('code_challenge_method'),'S256');assert.equal(target.searchParams.get('login_hint'),'owner@example.test');
 const flow=start.headers.get('set-cookie').split(';')[0],state=target.searchParams.get('state');
 const callback=origin+'/api/gmail/callback?state='+state+'&code=synthetic';
 const complete=await mf.dispatchFetch(callback,{headers:{cookie:cookie+'; '+flow,'sec-fetch-site':'cross-site'}});
 assert.equal(complete.headers.get('location'),'/mail');
 assert.equal((await rpc('BOOT')).data.accounts.length,1);
 const before=calls.filter(c=>c.url.includes('oauth2.googleapis.com')).length;
 const replay=await mf.dispatchFetch(callback,{headers:{cookie:cookie+'; '+flow}});
 assert.match(replay.headers.get('location'),/error/);assert.equal(calls.filter(c=>c.url.includes('oauth2.googleapis.com')).length,before);
 const second=await mf.dispatchFetch(origin+'/api/gmail/connect?intent=primary',{headers:{cookie}});
 const wrong=await mf.dispatchFetch(origin+'/api/gmail/callback?state='+new URL(second.headers.get('location')).searchParams.get('state')+'&code=synthetic',{headers:{cookie}});
 assert.match(wrong.headers.get('location'),/error/);assert.equal(calls.filter(c=>c.url.includes('oauth2.googleapis.com')).length,before);
});
