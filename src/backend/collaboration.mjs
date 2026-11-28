const hash=async(s)=>Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))).toString('hex');
const bounded=(s,max)=>{if(typeof s!=='string'||s.length>max)throw new Error('This content is too large.');return s;};
function content(kind,value) {
  if(kind==='draft') return Object.fromEntries(['to','cc','bcc','subject','body','html'].map(k=>[k,bounded(String(value[k]||''),k==='html'?150000:k==='body'?100000:k==='subject'?1000:20000)]));
  if(kind!=='conversation'||!Array.isArray(value.messages)||value.messages.length>100)throw new Error('Invalid conversation.');
  return {id:String(value.id||''),subject:String(value.subject||''),messages:value.messages.map(m=>({id:String(m.id),from:m.from,to:String(m.to||''),cc:String(m.cc||''),date:m.date,text:String(m.text||''),html:String(m.html||''),attachments:[],labels:[]}))};
}
export async function teamAction(data,user,method,x) {
  if(method==='__PURGE_CONNECTION'){for(const t of data.teams)for(const s of t.shares)if(s.createdBy===user.id&&s.connectionId===x.accountId){s.revoked=true;s.content={};s.comments=[];}return {};}
  const member=(id)=>{const t=data.teams.find(t=>t.id===id),m=t?.members.find(m=>m.user===user.id);if(!t||!m)throw new Error('This team is not available.');return {t,m};};
  const admin=(id)=>{const r=member(id);if(r.m.role!=='owner')throw new Error('Only the team owner can do this.');return r.t;};
  if(method==='TEAM_OVERVIEW')return {user:user.id,teams:data.teams.filter(t=>t.members.some(m=>m.user===user.id)).map(t=>({id:t.id,name:t.name,role:t.owner===user.id?'owner':'member',members:t.members,shares:t.shares.filter(s=>!s.revoked).map(({content,comments,...s})=>({...s,canRevoke:t.owner===user.id||s.createdBy===user.id}))}))};
  if(method==='TEAM_CREATE') {
    const name=bounded(String(x.name||'').trim(),80);if(!name)throw new Error('Name your team.');
    if(data.teams.filter(t=>t.members.some(m=>m.user===user.id)).length>=30)throw new Error('You have reached the team limit.');
    const id=crypto.randomUUID();data.teams.push({id,owner:user.id,name,members:[{id:crypto.randomUUID(),user:user.id,name:user.name,role:'owner'}],shares:[]});return id;
  }
  if(method==='TEAM_INVITE') {
    admin(x.teamId);const code=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
    data.invites.push({hash:await hash(code),teamId:x.teamId,expires:Date.now()+7*86400000});return {code};
  }
  if(method==='TEAM_JOIN') {
    const invite=data.invites.find(i=>i.hash===x.hash);
    if(!invite||invite.revoked||invite.expires<Date.now()||(invite.usedBy&&invite.usedBy!==user.id))throw new Error('This invitation is no longer available.');
    const t=data.teams.find(t=>t.id===invite.teamId);if(!t)throw new Error('This team is not available.');
    if(!t.members.some(m=>m.user===user.id)){if(t.members.length>=100)throw new Error('This team is full.');t.members.push({id:crypto.randomUUID(),user:user.id,name:user.name,role:'member'});}
    invite.usedBy=user.id;return t.id;
  }
  if(method==='TEAM_REMOVE_MEMBER') {const t=admin(x.teamId),m=t.members.find(m=>m.id===x.memberId);if(!m||m.role==='owner')throw new Error('This member cannot be removed.');t.members=t.members.filter(m=>m.id!==x.memberId);return {};}
  if(method==='TEAM_REVOKE_INVITES'){admin(x.teamId);data.invites.filter(i=>i.teamId===x.teamId).forEach(i=>i.revoked=true);return {};}
  if(method==='TEAM_SHARE') {
    const {t}=member(x.teamId);bounded(JSON.stringify(x.content),500000);
    const share={id:crypto.randomUUID(),teamId:t.id,createdBy:user.id,authorName:user.name,kind:x.kind,sourceId:bounded(x.sourceId,160),title:bounded(x.title,1000),content:content(x.kind,x.content),revision:1,comments:[],updatedAt:Date.now(),connectionId:x.accountId};
    t.shares.unshift(share);return share.id;
  }
  const team=data.teams.find(t=>t.shares.some(s=>s.id===x.shareId));
  if(!team)throw new Error('This shared item is not available.');
  const {m}=member(team.id),share=team.shares.find(s=>s.id===x.shareId);
  if(share.revoked)throw new Error('This shared item is not available.');
  const canRevoke=m.role==='owner'||share.createdBy===user.id;
  if(method==='TEAM_READ')return {...share,canRevoke,sourceId:share.createdBy===user.id?share.sourceId:undefined};
  if(method==='TEAM_REVOKE'){if(!canRevoke)throw new Error('Only the author or team owner can do this.');share.revoked=true;share.content={};share.comments=[];return {};}
  if(method==='TEAM_COMMENT'){const body=bounded(String(x.body||'').trim(),10000);if(!body)throw new Error('Add a comment.');share.comments.push({id:crypto.randomUUID(),authorName:user.name,body,createdAt:Date.now()});return {};}
  if(method==='TEAM_UPDATE_DRAFT') {
    if(share.kind!=='draft'||share.revision!==x.revision)throw new Error('This shared draft changed. Reload it before saving.');
    share.content=content('draft',x.content);share.revision++;share.updatedAt=Date.now();return {...share,canRevoke};
  }
  throw new Error('Unknown team action.');
}
