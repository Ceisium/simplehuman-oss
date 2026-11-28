import { DurableObject } from 'cloudflare:workers';
import { Workspace, emptyWorkspace } from './workspace.mjs';

export class Mailbox extends DurableObject<any> {
  private queue: Promise<unknown> = Promise.resolve();
  private async serial<T>(operation: () => Promise<T>): Promise<T> {
    const result=this.queue.then(operation); this.queue=result.catch(()=>{}); return result;
  }
  async call(owner: string, method: string, args: Record<string, unknown> = {}) {
    return this.serial(async()=>{
      const bound=await this.ctx.storage.get<string>('owner');
      if(bound && bound!==owner) throw new Error('Workspace identity mismatch.');
      if(!bound) await this.ctx.storage.put('owner',owner);
      const row=await this.env.DB.prepare('SELECT value FROM fresh_workspaces WHERE owner = ?').bind(owner).first();
      const record=row ? JSON.parse(row.value) : emptyWorkspace();
      const save=async()=>{
        const snapshot=structuredClone(record);
        // Mail bodies are fetched from Gmail. Only bounded recent metadata,
        // drafts, and pending job content are stored in the app database.
        for(const mail of Object.values(snapshot.db.mail) as any[]) {
          mail.threads=mail.threads.slice(-15).map((t:any)=>({...t,messages:[],snippet:''}));
        }
        for(const cache of Object.values(snapshot.listCache || {}) as any[])for(const entry of Object.values(cache) as any[])for(const thread of entry.value.threads)for(const message of thread.messages){delete message.text;delete message.html;delete message.visibleText;message.attachments=[];}
        snapshot.db.jobs=snapshot.db.jobs.filter((j:any)=>!['done','cancelled'].includes(j.status) || j.when>Date.now()-7*86400000);
        const value=JSON.stringify(snapshot);
        if(new TextEncoder().encode(value).length>1500000) throw new Error('Remove an unused draft before saving more content.');
        await this.env.DB.prepare('INSERT INTO fresh_workspaces(owner,value) VALUES (?,?) ON CONFLICT(owner) DO UPDATE SET value=excluded.value').bind(owner,value).run();
        const due=[...record.db.jobs.filter((j:any)=>j.status==='pending').map((j:any)=>j.when),
          ...record.actions.filter((a:any)=>a.status==='queued').map((a:any)=>a.nextAt)];
        if(due.length && this.env.SIMPLEHUMAN_RECOVERY_MODE==='0') await this.ctx.storage.setAlarm(Math.max(Date.now()+100,Math.min(...due)));
      };
      if(method==='__connect') {
        const {account,connection}=args as any;
        if(!account?.id || account.demo || !connection?.cipher) throw new Error('Invalid Gmail connection.');
        record.connections[account.id]=connection;
        const old=record.db.accounts.findIndex((a:any)=>a.id===account.id);
        if(old<0) {if(record.db.accounts.length>=10) throw new Error('You can connect up to 10 accounts.');record.db.accounts.push(account);} else record.db.accounts[old]=account;
        record.db.activeAccountId=account.id; record.db.mail[account.id] ||= {threads:[],labels:[]};
        await save();return {};
      }
      for(const job of record.db.jobs) if(job.status==='sending'){job.status='needs_review';job.error='Delivery was interrupted. Check Sent before taking further action.';}
      const service=new Workspace(record,save,this.env,owner);
      if(method==='__alarm') {await service.runJobs(record.db);return {};}
      return service.call(method,args);
    });
  }
  // AI work reads the saved workspace and never changes it, so it runs
  // outside the queue and cannot delay Done, Send or other mail actions.
  async assist(owner: string, method: string, args: Record<string, unknown> = {}) {
    if(!['INSIGHTS','AI_SUGGEST','AI_SUMMARY','AI_DRAFT','AI_POLISH','AI_LABEL_PREVIEW','AI_FACTS'].includes(method)) throw new Error('Unknown operation.');
    const bound=await this.ctx.storage.get<string>('owner');
    if(bound && bound!==owner) throw new Error('Workspace identity mismatch.');
    const row=await this.env.DB.prepare('SELECT value FROM fresh_workspaces WHERE owner = ?').bind(owner).first();
    const record=row ? JSON.parse(row.value) : emptyWorkspace();
    const service=new Workspace(record,async()=>{throw new Error('This request cannot change the workspace.');},this.env,owner);
    return method==='INSIGHTS' ? service.insights(record.db,args) : service.assist(record.db,method,args);
  }
  async alarm() {
    const owner=await this.ctx.storage.get<string>('owner');
    if(owner) try {await this.call(owner,'__alarm');} catch {await this.ctx.storage.setAlarm(Date.now()+60000);}
  }
}

const budget:any={gmail:{burst:1800,perSecond:65,slots:5},calendar:{burst:5,perSecond:1,slots:2},oauth:{burst:3,perSecond:0.2,slots:1}};
export class ProviderGate extends DurableObject<any> {
  async acquire({provider,scope,lease,cost}:any) {
    if(!budget[provider] || !Number.isFinite(cost) || cost<=0) throw new Error('Invalid provider request.');
    return this.ctx.storage.transactionSync(()=>{
      const now=Date.now();
      const entries=[{key:`account:${provider}:${scope}`,limits:budget[provider]},
        {key:`project:${provider}`,limits:provider==='gmail'?{burst:10000,perSecond:10000,slots:100}:{burst:20,perSecond:10,slots:20}}];
      let retryAt=0;
      const next=entries.map(({key,limits})=>{
        const raw=this.ctx.storage.sql.exec<any>('SELECT value FROM budgets WHERE key = ?',key).toArray()[0];
        const row=raw?JSON.parse(raw.value):{tokens:limits.burst,updated:now,leases:[]};
        row.leases=row.leases.filter((l:any)=>l.until>now);
        row.tokens=Math.min(limits.burst,row.tokens+(now-row.updated)*limits.perSecond/1000);
        if(row.pausedUntil>now) retryAt=Math.max(retryAt,row.pausedUntil);
        if(row.tokens<cost || row.leases.length>=limits.slots) retryAt=Math.max(retryAt,now+Math.max(250,Math.ceil((cost-row.tokens)*1000/limits.perSecond)));
        row.tokens-=cost; row.updated=now; row.leases.push({id:lease,until:now+45000});return {key,row};
      });
      if(!retryAt) for(const {key,row} of next) this.ctx.storage.sql.exec('INSERT INTO budgets(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',key,JSON.stringify(row));
      return {retryAt};
    });
  }
  constructor(ctx:DurableObjectState,env:any) {super(ctx,env);ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS budgets(key TEXT PRIMARY KEY,value TEXT NOT NULL)');}
  async release({provider,scope,lease,rate}:any) {
    this.ctx.storage.transactionSync(()=>{
      for(const key of [`account:${provider}:${scope}`,`project:${provider}`]) {
        const raw=this.ctx.storage.sql.exec<any>('SELECT value FROM budgets WHERE key = ?',key).toArray()[0];if(!raw) continue;
        const row=JSON.parse(raw.value);row.leases=row.leases.filter((l:any)=>l.id!==lease);
        if(rate && (!key.startsWith('project:') || rate.project)) {
          row.failures=(row.failures||0)+1;
          row.pausedUntil=Math.max(row.pausedUntil||0,rate.retryAt||0,Date.now()+(rate.daily?3600000:Math.min(900000,30000*2**Math.min(row.failures-1,5))));
        }
        this.ctx.storage.sql.exec('UPDATE budgets SET value = ? WHERE key = ?',JSON.stringify(row),key);
      }
    });
  }
}

export class Collaboration extends DurableObject<any> {
  private queue:Promise<unknown>=Promise.resolve();
  async call(user:any,method:string,args:any) {
    const result=this.queue.then(async()=>{
      const {teamAction}=await import('./collaboration.mjs');
      const row=await this.env.DB.prepare('SELECT value FROM fresh_collaboration WHERE id = 1').first();
      const data=row?JSON.parse(row.value):{teams:[],invites:[]};
      const result=await teamAction(data,user,method,args);
      if(method!=='TEAM_OVERVIEW'&&method!=='TEAM_READ') await this.env.DB.prepare('INSERT INTO fresh_collaboration(id,value) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value').bind(JSON.stringify(data)).run();
      return result;
    });this.queue=result.catch(()=>{});return result;
  }
}
