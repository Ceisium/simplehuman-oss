import { MailService } from '../core/service.js';
import { parseGmailThread } from '../core/mail.js';
import { GmailClient } from '../core/gmail.js';
import { createDatabase, demoList } from '../core/demo.js';
import { viewQuery } from '../core/mail.js';
import { decorateThread } from '../core/message.ts';
import { encryptTokens, decryptTokens } from '../token-crypto.mjs';
import { assertProviderRequest } from '../provider-guard.mjs';
import { calendarEvent, eventInput, CALENDAR_SCOPE } from '../core/calendar.ts';
import { calendarEvents, calendarFetch } from '../core/google-calendar.ts';
import { availabilityRules, availableSlots, zonedTime, zonedDay } from '../core/availability.ts';
import { requestCost, rateDetails } from '../core/provider-policy.ts';
import { analyzeThread, insightKey } from '../core/insights.js';
import { withRules, cleanViews } from '../core/service.js';
import { cleanThread, aiConfigured, previewLabel, extractFacts, decideInsight, suggestReplies, draftEmail, polishEmail, summarizeThread, POLISH_STYLES } from './ai.mjs';

async function pool(items, size, run) {
  const out = []; let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => { while (next < items.length) { const i = next++; out[i] = await run(items[i]).catch(() => null); } }));
  return out;
}

export function emptyWorkspace() {
  const db = createDatabase();
  Object.assign(db, { accounts: [], activeAccountId: null, drafts: [], jobs: [], recent: {}, mail: {}, primaryDisconnected: false });
  db.settings.authMode = 'broker';
  return { db, connections: {}, receipts: {}, actions: [] };
}
export class Workspace extends MailService {
  constructor(record, save, env, owner, transport = fetch) {
    super({ storage: { get: async () => record.db, set: async (db) => { record.db = db; await save(); } },
      auth: { token: async (account) => this.token(account), disconnect: async (account) => { delete record.connections[account.id]; } },
      gmailFactory: (token) => new GmailClient(token, (...args) => this.google('gmail', ...args)),
    });
    Object.assign(this, { record, save, env, owner, transport: transport.bind(globalThis) });
  }
  public(db) {
    const value = super.public(db);
    value.ownerId = this.owner;
    value.primaryDisconnected = !!db.primaryDisconnected;
    value.platform = { mode: 'web', backgroundMode: 'persistent', oauthReady: true, aiEnabled: aiConfigured(this.env) };
    return value;
  }
  async google(provider, input, init, scopeId) {
    assertProviderRequest(this.env, provider, input, init);
    // Admission is coordinated by one project object, covering account and
    // project budgets together. It contains no mail, OAuth tokens, or bodies.
    // Calls for several accounts can run at once, so each passes its own scope.
    const lease = crypto.randomUUID();
    const scope = scopeId || this.activeGoogleId || this.owner;
    const request={ provider,scope,lease,cost:provider==='gmail'?requestCost(String(input),init?.method||'GET'):1 };
    let permit=await this.env.PROVIDER.getByName('simplehuman-google').acquire(request);
    const started=Date.now();
    while(permit.retryAt && permit.retryAt<Date.now()+2000 && Date.now()-started<20000) {
      await new Promise(resolve=>setTimeout(resolve,Math.max(100,permit.retryAt-Date.now())));
      permit=await this.env.PROVIDER.getByName('simplehuman-google').acquire(request);
    }
    if (permit.retryAt) throw Object.assign(new Error('Google is busy. Your saved work is safe. Try again shortly.'),
      { status: 429, retryAt: permit.retryAt, provider, beforeRequest: true });
    let rate;
    try {
      const response = await this.transport(input, init);
      rate = await rateDetails(response);
      if (rate) throw Object.assign(new Error('Google is busy. Please wait before trying again.'),
        { status: 429, retryAt: rate.retryAt || Date.now() + 30000, provider, beforeRequest: false });
      return response;
    } finally { await this.env.PROVIDER.getByName('simplehuman-google').release({ provider, scope, lease, rate }); }
  }
  async token(account) {
    const connection = this.record.connections[account.id];
    if (!connection) throw new Error('Reconnect this Gmail account.');
    const scope = connection.googleId || account.email;
    this.activeGoogleId = scope;
    let tokens = await decryptTokens(connection.cipher, this.owner, this.env.MAIL_TOKEN_KEY);
    if (tokens.expiresAt <= Date.now() + 60000) {
      const response = await this.google('oauth', 'https://oauth2.googleapis.com/token', {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: this.env.GOOGLE_CLIENT_ID, client_secret: this.env.GOOGLE_CLIENT_SECRET,
          refresh_token: tokens.refreshToken, grant_type: 'refresh_token' }), signal: AbortSignal.timeout(20000),
      }, scope);
      const value = await response.json();
      if (!response.ok || !value.access_token) throw new Error('Reconnect this Gmail account.');
      tokens = { accessToken: value.access_token, refreshToken: value.refresh_token || tokens.refreshToken,
        expiresAt: Date.now() + value.expires_in * 1000 };
      connection.cipher = await encryptTokens(tokens, this.owner, this.env.MAIL_TOKEN_KEY);
      await this.save();
    }
    return tokens.accessToken;
  }
  async api(db, id) {
    const account = this.account(db, id), token = await this.token(account);
    const scope = this.record.connections[account.id]?.googleId || account.email;
    const api = new GmailClient(token, (input, init) => this.google('gmail', input, init, scope));
    api.list=async(query,pageToken)=>{
      const profile=await api.profile(), caches=this.record.listCache ||= {}, cache=caches[account.id] ||= {};
      const key=JSON.stringify([query,pageToken||'',api.pageSize||40]);
      if(cache[key]?.until>Date.now() && cache[key].historyId===profile.historyId)return cache[key].value;
      const params=new URLSearchParams({q:query,maxResults:String(api.pageSize||40),includeSpamTrash:'true',...(pageToken?{pageToken}:{})});
      const result=await api.request('threads?'+params),threads=[];
      for(let i=0;i<(result.threads||[]).length;i+=6) threads.push(...await Promise.all(result.threads.slice(i,i+6).map(async t=>parseGmailThread(await api.request('threads/'+encodeURIComponent(t.id)+'?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Subject&metadataHeaders=Date&metadataHeaders=Message-ID&metadataHeaders=List-Unsubscribe&metadataHeaders=List-Id&metadataHeaders=Precedence&metadataHeaders=Auto-Submitted')))));
      const value={threads,nextPageToken:result.nextPageToken||'',estimate:result.resultSizeEstimate||threads.length};
      cache[key]={value,historyId:profile.historyId,until:Date.now()+900000};
      for(const k of Object.keys(cache).sort((a,b)=>cache[b].until-cache[a].until).slice(5))delete cache[k];
      return value;
    };
    const send = api.send.bind(api), save = api.saveDraft.bind(api);
    api.send = async (draft, from) => send(await this.hydrate(account.id, draft), from);
    api.saveDraft = async (draft, from) => save(await this.hydrate(account.id, draft), from);
    return api;
  }
  async hydrate(accountId, draft) {
    const value = structuredClone(draft);
    for (const file of value.attachments) if (file.storageId) {
      const meta = await this.env.DB.prepare('SELECT * FROM attachments WHERE _id = ? AND owner = ? AND connectionId = ? AND ready = 1')
        .bind(file.storageId, this.owner, accountId).first();
      if (!meta) throw new Error('Attachment not found.');
      const object = await this.env.ATTACHMENTS.get(meta.key);
      if (!object || object.size !== meta.size) throw new Error('Attachment not found.');
      file.data = Buffer.from(await object.arrayBuffer()).toString('base64');
    }
    return value;
  }
  async files(accountId, draft) {
    this.account(this.record.db, accountId);
    if (!Array.isArray(draft.attachments) || draft.attachments.length > 30) throw new Error('Invalid attachments.');
    let total = 0;
    const value = structuredClone(draft);
    for (const file of value.attachments) {
      if (!Number.isSafeInteger(file.size) || file.size < 0 || (total += file.size) > 18 * 1024 * 1024)
        throw new Error('Attachments must total less than 18 MB.');
      if (file.data) {
        if (typeof file.data !== 'string' || !/^[A-Za-z0-9+/_=-]*$/.test(file.data)) throw new Error('Invalid attachment.');
        const data = Buffer.from(file.data, 'base64');
        if (data.length !== file.size) throw new Error('Invalid attachment size.');
        const id = crypto.randomUUID(), key = `${this.owner}/${accountId}/${id}`;
        const hash = Buffer.from(await crypto.subtle.digest('SHA-256', data)).toString('hex');
        await this.env.DB.prepare(`INSERT INTO attachments (_id,_creationTime,owner,connectionId,key,filename,mimeType,size,hash,ready,createdAt,gcAfter)
          VALUES (?,?,?,?,?,?,?,?,?,0,?,?)`).bind(id, Date.now(), this.owner, accountId, key,
            String(file.filename).slice(0,255), String(file.mimeType || 'application/octet-stream').slice(0,150), data.length, hash, Date.now(), Date.now()+86400000).run();
        await this.env.ATTACHMENTS.put(key, data, { httpMetadata: { contentType: file.mimeType || 'application/octet-stream' } });
        await this.env.DB.prepare('UPDATE attachments SET ready = 1 WHERE _id = ? AND owner = ?').bind(id, this.owner).run();
        file.storageId = id; delete file.data;
      } else if (file.storageId) {
        const stored = await this.env.DB.prepare('SELECT size,filename,mimeType FROM attachments WHERE _id = ? AND owner = ? AND connectionId = ? AND ready = 1')
          .bind(file.storageId, this.owner, accountId).first();
        if (!stored || stored.size !== file.size || stored.filename !== file.filename || stored.mimeType !== file.mimeType)
          throw new Error('Attachment not found.');
      } else if (!file.id || !draft.sourceMessageId) throw new Error('Add the attachment again.');
    }
    return value;
  }
  async handle(method, args) {
    const db = this.record.db, id = args.accountId || db.activeAccountId;
    if (method === 'AI') throw new Error('AI is not enabled.');
    if (method === 'BOOT' || method === 'JOBS_RUN') return this.public(db);
    if (method === 'INSIGHTS') return this.insights(db, args);
    if (method === 'LIST_ALL') return this.listAll(db, args);
    if (method.startsWith('AI_')) return this.assist(db, method, args);
    if (method === 'SETTINGS') {
      const settings = { ...db.settings };
      for (const key of ['theme','recent','signature','autoAdvance','undoSeconds']) if (key in (args.settings || {})) settings[key] = args.settings[key];
      if ('ai' in (args.settings || {})) settings.ai = { enabled: args.settings.ai?.enabled === true && aiConfigured(this.env) };
      if ('views' in (args.settings || {})) settings.views = cleanViews(args.settings.views);
      if (!['light','dark'].includes(settings.theme) || typeof settings.signature !== 'string' || settings.signature.length > 10000 ||
        typeof settings.recent !== 'boolean' || typeof settings.autoAdvance !== 'boolean' || !Number.isFinite(settings.undoSeconds) || settings.undoSeconds < 0 || settings.undoSeconds > 30)
        throw new Error('Check the settings.');
      db.settings = settings; await this.save(); return this.public(db);
    }
    if (method === 'DISCONNECT') {
      this.account(db, id);
      await this.env.COLLABORATION.getByName('simplehuman-teams').call({id:this.owner},'__PURGE_CONNECTION',{accountId:id});
      await this.env.DB.prepare("UPDATE fresh_links SET active = 0 WHERE owner = ? AND json_extract(value, '$.connectionId') = ?").bind(this.owner,id).run();
      delete this.record.connections[id]; if(this.record.listCache)delete this.record.listCache[id]; delete db.mail[id]; delete db.recent[id];
      db.accounts = db.accounts.filter(a => a.id !== id); db.drafts = db.drafts.filter(d => d.accountId !== id);
      db.jobs = db.jobs.filter(j => j.accountId !== id); this.record.actions = this.record.actions.filter(a => a.accountId !== id);
      db.activeAccountId = db.accounts[0]?.id || null; db.primaryDisconnected = true;
      await this.save();
      const {results} = await this.env.DB.prepare('SELECT _id,key FROM attachments WHERE owner = ? AND connectionId = ?').bind(this.owner,id).all();
      for (const f of results) { await this.env.ATTACHMENTS.delete(f.key); await this.env.DB.prepare('DELETE FROM attachments WHERE _id = ? AND owner = ?').bind(f._id,this.owner).run(); }
      return this.public(db);
    }
    if (method === 'SAVE_DRAFT' || method === 'QUEUE_SEND') {
      if (!args.draft || args.draft.accountId !== id) throw new Error('Invalid draft account.');
      const previous = db.drafts.find(d => d.id === args.draft.id && d.accountId === id);
      if (previous && args.draft.version !== previous.version && JSON.stringify({...previous,version:0,updated:0}) !== JSON.stringify({...args.draft,version:0,updated:0}))
        throw new Error('This draft changed in another window. Keep this text and reopen the saved draft.');
      if (String(args.draft.body).length > 300000 || String(args.draft.html || '').length > 400000 || String(args.draft.subject).length > 1000)
        throw new Error('This draft is too large.');
      if (method === 'QUEUE_SEND') {
        const key = `${id}:${args.draft.id}`;
        if (this.record.receipts[key] || db.jobs.some(j=>j.accountId===id && j.draft?.id===args.draft.id && !['cancelled','failed'].includes(j.status))) throw new Error('This draft already has a delivery record. Check Scheduled and Sent.');
      }
      args = { ...args, draft: await this.files(id, args.draft) };
      args.draft.version = (previous?.version || 0) + 1;
      if (args.instant) args.when = Date.now() + 1;
    }
    if (method.startsWith('BOOKING_')) {
      this.account(db,id);
      if(method==='BOOKING_CREATE') {
        const code=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
        const hash=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(code))).toString('hex');
        const rules=availabilityRules(args.rules), days=Number(args.days||30);
        if(!Number.isFinite(days)||days<1||days>60)throw new Error('Choose a booking window of up to 60 days.');
        const value={id:hash,connectionId:id,title:String(args.title||'Meeting').slice(0,100),host:String(args.host||'').slice(0,100),location:String(args.location||'').slice(0,300),rules,active:true,createdAt:Date.now(),expiresAt:Date.now()+days*86400000};
        await this.env.DB.prepare('INSERT INTO fresh_links(hash,owner,value) VALUES (?,?,?)').bind(hash,this.owner,JSON.stringify(value)).run();
        return {id:hash,url:(this.env.SITE_URL||args.origin||'')+'/book/'+code};
      }
      if(method==='BOOKING_LIST') {const {results}=await this.env.DB.prepare('SELECT value,active FROM fresh_links WHERE owner = ?').bind(this.owner).all();return results.map(r=>({...JSON.parse(r.value),active:!!r.active})).filter(r=>r.connectionId===id);}
      if(method==='BOOKING_REVOKE') {await this.env.DB.prepare('UPDATE fresh_links SET active = 0 WHERE hash = ? AND owner = ?').bind(args.id,this.owner).run();return {};}
      throw new Error('Unknown booking action.');
    }
    if (method === '__publicBooking') return this.publicBooking(args);
    if (method.startsWith('CALENDAR_')) return this.calendar(id, method, args);
    if (method === 'THREAD_PEEK') return decorateThread(await (await this.api(db,id)).thread(args.threadId));
    if (method === 'THREAD') return decorateThread(await super.handle(method,args));
    if (method === 'ATTACHMENT' && args.storageId) {
      this.account(db,id);
      const file = await this.env.DB.prepare('SELECT key FROM attachments WHERE _id = ? AND owner = ? AND connectionId = ? AND ready = 1')
        .bind(args.storageId,this.owner,id).first();
      if (!file) throw new Error('Attachment not found.');
      const object = await this.env.ATTACHMENTS.get(file.key); if (!object) throw new Error('Attachment not found.');
      return {data:Buffer.from(await object.arrayBuffer()).toString('base64')};
    }
    if (method === 'QUEUE_MODIFY') {
      this.account(db,id);
      if (typeof args.operationId !== 'string' || args.operationId.length > 150 || !Array.isArray(args.plans) || args.plans.length > 5000) throw new Error('Invalid mail action.');
      let op = this.record.actions.find(a => a.accountId === id && a.operationId === args.operationId);
      if (!op) {
        op = {id:crypto.randomUUID(),operationId:args.operationId,accountId:id,plans:args.plans,cursor:0,total:args.plans.length,status:'queued',nextAt:Date.now(),created:Date.now()};
        this.record.actions.push(op); await this.save();
      }
      return {queued:true,id:op.id};
    }
    if (method === 'ACTIONS_STATUS') { this.account(db,id); return this.record.actions.filter(a => a.accountId === id).map(({plans,...a})=>a); }
    if (method === 'MUTE') {
      this.account(db,id); const list=db.muted ||= {}; list[`${id}:${args.threadId}`]=args.muted !== false;
      await this.modify(db,id,args.threadId,[],args.muted === false ? []:['INBOX']); await this.save(); return {};
    }
    if (method === 'CANCEL_JOB') {
      const job=db.jobs.find(j=>j.id===args.jobId && j.accountId===id);
      if (!job || !['pending','failed','auth_required'].includes(job.status)) throw new Error('Delivery may have started. Check Sent before trying again.');
    }
    if (method === 'DELETE_DRAFT' && args.gmailDraftId && !/^[A-Za-z0-9_-]{1,160}$/.test(args.gmailDraftId)) throw new Error('Invalid Gmail draft.');
    if(!['LIST','DRAFTS','ATTACHMENT'].includes(method) && this.record.listCache) delete this.record.listCache[id];
    const result = await super.handle(method,args);
    if (method === 'QUEUE_SEND') { this.record.receipts[`${id}:${args.draft.id}`]={jobId:result.job.id,status:'queued'}; await this.save(); }
    if (method === 'CANCEL_JOB') { for (const [key,r] of Object.entries(this.record.receipts)) if(r.jobId===args.jobId && r.status==='queued') delete this.record.receipts[key]; await this.save(); }
    if (method === 'LIST') {
      for (const thread of result.threads) if(db.muted?.[`${id}:${thread.id}`] && thread.labels.includes('INBOX')) await this.modify(db,id,thread.id,[],['INBOX']);
      await this.save();
    }
    return result;
  }
  // The combined inbox. Accounts load at once, each with its own Gmail
  // budget and an 8 second limit, and the workspace is saved once.
  async listAll(db, args) {
    const ids = (Array.isArray(args.accounts) && args.accounts.length ? args.accounts : db.accounts.map((a) => a.id))
      .filter((x) => db.accounts.some((a) => a.id === x)).slice(0, 10);
    const query = String(args.query || viewQuery(args.view || 'Inbox')).slice(0, 2000);
    const size = Math.max(10, Math.min(40, Number(args.pageSize) || 20));
    const results = await Promise.all(ids.map(async (accountId) => {
      const a = this.account(db, accountId), cursor = typeof args.cursors?.[accountId] === 'string' ? args.cursors[accountId] : undefined;
      try {
        if (a.demo) return { accountId, ...demoList(db, accountId, query, cursor, size) };
        const api = await this.api(db, accountId);
        api.pageSize = size;
        let timer;
        const r = await Promise.race([api.list(query, cursor), new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('Gmail is slow to answer.'), { slow: true })), 8000); })])
          .finally(() => clearTimeout(timer));
        const mail = db.mail[accountId] ||= { threads: [], labels: [] };
        const cache = new Map((mail.threads || []).map((x) => [x.id, x]));
        for (const t of r.threads) cache.set(t.id, t);
        mail.threads = [...cache.values()].slice(-120);
        for (const thread of r.threads) if (db.muted?.[`${accountId}:${thread.id}`] && thread.labels.includes('INBOX')) await this.modify(db, accountId, thread.id, [], ['INBOX']);
        return { accountId, ...r };
      } catch (e) {
        return { accountId, error: e.message || 'Could not load mail.', ...(e.retryAt ? { retryAt: e.retryAt } : {}), ...(e.slow ? { slow: true } : {}) };
      }
    }));
    let labels = db.mail[db.activeAccountId]?.labels || [];
    const active = db.accounts.find((a) => a.id === db.activeAccountId);
    if (active && !active.demo) labels = db.mail[active.id].labels = await this.api(db, active.id).then((api) => api.labels()).catch(() => labels);
    await this.save();
    return { results, labels };
  }
  aiOn(db) { return aiConfigured(this.env) && db.settings.ai?.enabled === true; }
  // Rules for every thread; AI (cached per new message) when the owner has it on.
  async insights(db, args) {
    const items = (Array.isArray(args.items) ? args.items : []).slice(0, 60);
    const classifiers = db.classifiers || [], out = {}, pending = [];
    for (const item of items) {
      const account = this.account(db, item.accountId), thread = cleanThread(item.thread);
      const key = insightKey(account.id, thread), base = withRules(analyzeThread(thread, { me: account.email }), thread, classifiers, account.id);
      out[`${account.id}:${thread.id}`] = base;
      if (this.aiOn(db)) pending.push({ key, id: `${account.id}:${thread.id}`, account, thread, base });
    }
    if (!pending.length) return out;
    const version = JSON.stringify(classifiers.map((c) => [c.id, c.description, c.enabled, c.rule, c.accounts]));
    const cached = new Map();
    for (let i = 0; i < pending.length; i += 50) {
      const slice = pending.slice(i, i + 50);
      const { results } = await this.env.DB.prepare(`SELECT key,value FROM insights WHERE owner = ? AND key IN (${slice.map(() => '?').join(',')})`)
        .bind(this.owner, ...slice.map((p) => p.key)).all();
      for (const r of results) { const v = JSON.parse(r.value); if (v.labelsVersion === version) cached.set(r.key, v); }
    }
    const fresh = pending.filter((p) => !cached.has(p.key));
    const answers = await pool(fresh, 6, (p) => decideInsight(this.env, p.thread, p.account.email.toLowerCase(), p.base,
      classifiers.filter((c) => !c.accounts?.length || c.accounts.includes(p.account.id)), this.transport));
    const writes = [];
    fresh.forEach((p, i) => {
      if (!answers[i]) return;
      // Store the model's labels only; rule matches are added fresh on every read.
      const value = { ...answers[i], labelsVersion: version };
      cached.set(p.key, value);
      writes.push(this.env.DB.prepare('INSERT INTO insights(owner,key,value,at) VALUES (?,?,?,?) ON CONFLICT(owner,key) DO UPDATE SET value=excluded.value, at=excluded.at')
        .bind(this.owner, p.key, JSON.stringify(value), Date.now()));
    });
    if (writes.length) {
      writes.push(this.env.DB.prepare('DELETE FROM insights WHERE owner = ? AND at < ?').bind(this.owner, Date.now() - 45 * 86400000));
      await this.env.DB.batch(writes);
    }
    for (const p of pending) if (cached.has(p.key)) { const { labelsVersion, ...v } = cached.get(p.key); out[p.id] = { ...v, labels: [...new Set([...(v.labels || []), ...p.base.labels])] }; }
    return out;
  }
  async assist(db, method, args) {
    if (!this.aiOn(db)) throw new Error('Turn on AI in Settings first.');
    const account = this.account(db, args.accountId || db.activeAccountId), me = account.email.toLowerCase(), name = account.name || account.email;
    const thread = args.thread ? cleanThread(args.thread) : null;
    if (method === 'AI_SUGGEST') { if (!thread) throw new Error('Open a conversation first.'); return { options: await suggestReplies(this.env, thread, me, name, this.transport) }; }
    if (method === 'AI_SUMMARY') { if (!thread) throw new Error('Open a conversation first.'); return summarizeThread(this.env, thread, me, this.transport); }
    if (method === 'AI_DRAFT') {
      const prompt = String(args.prompt || '').trim().slice(0, 2000);
      if (!prompt) throw new Error('Say what the email should do.');
      return { text: await draftEmail(this.env, { thread, me, name, prompt, current: String(args.current || '').slice(0, 8000) }, this.transport) };
    }
    if (method === 'AI_FACTS') {
      // Cached per message, so each email is read by the model once.
      const items = (Array.isArray(args.items) ? args.items : []).slice(0, 40).map((item) => {
        const a = this.account(db, item.accountId), thread = cleanThread(item.thread);
        return { a, thread, id: `${a.id}:${thread.id}`, key: `facts:${insightKey(a.id, thread)}` };
      });
      const out = {}, cached = new Set();
      if (items.length) {
        const { results } = await this.env.DB.prepare(`SELECT key,value FROM insights WHERE owner = ? AND key IN (${items.map(() => '?').join(',')})`)
          .bind(this.owner, ...items.map((i) => i.key)).all();
        for (const r of results) { const i = items.find((x) => x.key === r.key); if (i) { out[i.id] = JSON.parse(r.value); cached.add(i.key); } }
      }
      const fresh = items.filter((i) => !cached.has(i.key));
      const facts = await pool(fresh, 6, (i) => extractFacts(this.env, i.thread, i.a.email.toLowerCase(), this.transport));
      const writes = [];
      fresh.forEach((i, n) => {
        if (!facts[n]) return;
        out[i.id] = facts[n];
        writes.push(this.env.DB.prepare('INSERT INTO insights(owner,key,value,at) VALUES (?,?,?,?) ON CONFLICT(owner,key) DO UPDATE SET value=excluded.value, at=excluded.at')
          .bind(this.owner, i.key, JSON.stringify(facts[n]), Date.now()));
      });
      if (writes.length) await this.env.DB.batch(writes);
      return out;
    }
    if (method === 'AI_LABEL_PREVIEW') {
      const c = { name: String(args.classifier?.name || '').slice(0, 32), description: String(args.classifier?.description || '').slice(0, 500) };
      if (!c.name || !c.description) throw new Error('Add a name and a description.');
      const items = (Array.isArray(args.items) ? args.items : []).slice(0, 30);
      const answers = await pool(items, 6, async (item) => {
        const a = this.account(db, item.accountId);
        return previewLabel(this.env, cleanThread(item.thread), a.email.toLowerCase(), c, this.transport);
      });
      return Object.fromEntries(items.map((item, i) => [`${item.accountId}:${item.thread.id}`, !!answers[i]]));
    }
    if (method === 'AI_POLISH') {
      const text = String(args.text || '').slice(0, 12000);
      if (!text.trim()) throw new Error('Write something first.');
      if (!POLISH_STYLES.includes(args.style)) throw new Error('Unknown style.');
      return { text: await polishEmail(this.env, { text, style: args.style }, this.transport) };
    }
    throw new Error('Unknown operation.');
  }
  async runJobs(db) {
    if (this.env.SIMPLEHUMAN_RECOVERY_MODE !== '0') return;
    // Any persisted sending state is ambiguous. It must never be sent again.
    for (const job of db.jobs) if(job.status==='sending') { job.status='needs_review'; job.error='Delivery was interrupted. Check Sent before taking further action.'; }
    await this.save();
    for(const job of db.jobs.filter(j=>j.status==='pending' && j.when<=Date.now()).slice(0,6)) {
      try {
        const account=this.account(db,job.accountId), api=await this.api(db,job.accountId);
        if(job.type==='snooze') {
          let restore=true;
          if(job.condition==='no_reply') {
            const thread=await api.thread(job.threadId), baseline=thread.messages.findIndex(m=>m.id===job.baselineMessageId);
            const later=baseline>=0?thread.messages.slice(baseline+1):thread.messages.filter(m=>m.date>(job.baselineAt||job.created));
            restore=!later.some(m=>!m.labels.includes('SENT') && !m.labels.includes('DRAFT') && m.from.email.toLowerCase()!==account.email.toLowerCase());
          }
          if(restore) await this.modify(db,job.accountId,job.threadId,['INBOX'],[]);
          job.status='done';
        } else {
          // Persist the boundary before the one external send. A crash after
          // this write always becomes needs_review and cannot be retried.
          job.status='sending';await this.save();
          const sent=await api.send(job.draft,account.email);
          job.status='done';job.sentId=sent.id;job.sentThreadId=sent.threadId;
          if(job.draft.remindAt && sent.threadId) db.jobs.push({id:crypto.randomUUID(),type:'snooze',accountId:job.accountId,
            threadId:sent.threadId,subject:job.draft.subject,when:job.draft.remindAt,condition:job.draft.remindCondition||'no_reply',
            baselineMessageId:sent.id,baselineAt:Date.now(),status:'pending',created:Date.now()});
          const receipt=this.record.receipts[`${job.accountId}:${job.draft.id}`];if(receipt) receipt.status='done';
          const gmailDraftId=job.draft.gmailDraftId;job.subject=job.draft.subject;delete job.draft;
          await this.save();
          if(gmailDraftId) await api.deleteDraft(gmailDraftId).catch(()=>{});
        }
      } catch(error) {
        if(error.beforeRequest) {job.status='pending';job.when=error.retryAt || Date.now()+60000;}
        else {job.status=job.type==='send'?'needs_review':'failed';job.error=job.type==='send'?'Delivery could not be confirmed. Check Sent before taking further action.':error.message;}
      }
      await this.save();
    }
    for(const op of this.record.actions.filter(a=>a.status==='queued' && a.nextAt<=Date.now()).slice(0,2)) {
      try {
        for(const plan of op.plans.slice(op.cursor,op.cursor+20)) {
          if(typeof plan.id!=='string' || !Array.isArray(plan.add) || !Array.isArray(plan.remove)) throw new Error('Invalid mail action.');
          await this.modify(db,op.accountId,plan.id,plan.add,plan.remove); op.cursor++; await this.save();
        }
        if(op.cursor===op.total) { op.status='done'; delete op.plans; } else op.nextAt=Date.now()+1000;
      } catch(error) { if(error.retryAt) op.nextAt=error.retryAt; else {op.status='failed';op.error='Some mail actions did not sync.';} }
      await this.save();
    }
    this.record.actions=this.record.actions.filter(a=>a.status==='queued' || a.created>Date.now()-7*86400000);
    await this.save();
  }
  async publicBooking(x) {
    const row=await this.env.DB.prepare('SELECT * FROM fresh_links WHERE hash = ? AND owner = ? AND active = 1').bind(x.hash,this.owner).first();
    if(!row)throw new Error('This booking link is no longer available.');
    const link=JSON.parse(row.value);
    if(link.expiresAt<Date.now())throw new Error('This booking link is no longer available.');
    this.account(this.record.db,link.connectionId);
    const reads=this.record.bookingReads ||= {};
    const limit=reads[x.hash] ||= {start:Date.now(),count:0};
    if(limit.start<Date.now()-60000){limit.start=Date.now();limit.count=0;}
    if(++limit.count>60)throw new Error('Too many booking requests. Please wait.');
    await this.save();
    if(x.action==='info')return {title:link.title,host:link.host,rules:link.rules};
    if(x.action==='slots') {
      const start=zonedTime(x.date,0,link.rules.timeZone);
      if(start>Date.now()+61*86400000||start<Date.now()-86400000)throw new Error('Choose a date within the booking window.');
      return this.calendar(link.connectionId,'CALENDAR_AVAILABILITY',{date:x.date,rules:link.rules});
    }
    if(x.action!=='book'||x.consent!==true||typeof x.requestId!=='string'||!/^\w{32}$/.test(x.requestId)||typeof x.name!=='string'||!x.name.trim()||x.name.length>100||/[\x00-\x1f]/.test(x.name))throw new Error('Add your name and confirm the invitation.');
    const eventId=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(x.hash+':'+x.requestId))).toString('hex').slice(0,32);
    await this.calendar(link.connectionId,'CALENDAR_BOOK',{sendInvitations:true,guests:x.email,date:zonedDay(Date.parse(x.start),link.rules.timeZone),rules:link.rules,
      event:{id:eventId,summary:link.title,location:link.location,description:'Booked by '+x.name.trim(),start:x.start,end:x.end}});
    return {confirmed:true,title:link.title,start:x.start,end:x.end,timeZone:link.rules.timeZone,location:link.location};
  }
  async calendar(id, method, x) {
    const account=this.account(this.record.db,id), connection=this.record.connections[id];
    if(!connection?.scopes?.split(' ').includes(CALENDAR_SCOPE)) {
      if(method==='CALENDAR_LIST') return {connected:false,events:[]};
      throw new Error('Connect Calendar for this account first.');
    }
    const token=await this.token(account), transport=(...args)=>this.google('calendar',...args);
    if(method==='CALENDAR_LIST') return {connected:true,events:(await calendarEvents(token,x.start,x.end,transport)).map(calendarEvent)};
    if(method==='CALENDAR_AVAILABILITY') {
      const rules=availabilityRules(x.rules), start=zonedTime(x.date,0,rules.timeZone);
      const events=await calendarEvents(token,new Date(start).toISOString(),new Date(start+36*3600000).toISOString(),transport);
      return {slots:availableSlots(x.date,rules,events),timeZone:rules.timeZone};
    }
    const fetchCalendar=(path,init)=>calendarFetch(token,path,init,transport);
    if(method==='CALENDAR_CREATE' || method==='CALENDAR_BOOK') {
      let value=eventInput(x.event), invites=false;
      if(method==='CALENDAR_BOOK') {
        if(x.sendInvitations!==true) throw new Error('Confirm Calendar invitations before booking.');
        const emails=[...new Set(String(x.guests).split(/[,;\n]/).map(e=>e.trim().toLowerCase()).filter(Boolean))];
        if(!emails.length || emails.length>25 || emails.some(e=>!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(e))) throw new Error('Add valid guest email addresses.');
        value={...value,attendees:emails.map(email=>({email}))}; invites=true;
      }
      const fingerprint=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)))).toString('hex');
      try {const old=await fetchCalendar('/'+value.id); if(old.extendedProperties?.private?.simplehumanOperation===fingerprint) return calendarEvent(old); throw new Error('This event ID is already in use.');}
      catch(e) {if(e.status!==404) throw e;}
      if(invites) {
        const events=await calendarEvents(token,value.start.dateTime,value.end.dateTime,transport);
        if(!availableSlots(x.date,availabilityRules(x.rules),events).some(s=>s.start===value.start.dateTime && s.end===value.end.dateTime)) throw new Error('That time is no longer available.');
      }
      return calendarEvent(await fetchCalendar(`?sendUpdates=${invites?'all':'none'}`,{method:'POST',body:JSON.stringify({...value,extendedProperties:{private:{simplehumanOperation:fingerprint}}})}));
    }
    const idValue=String(x.event?.id || x.id || '');
    if(!/^[A-Za-z0-9_-]{1,256}$/.test(idValue) || typeof x.etag!=='string') throw new Error('Reload Calendar before editing.');
    const current=await fetchCalendar('/'+encodeURIComponent(idValue));
    if(current.organizer?.self===false || (current.eventType && current.eventType!=='default')) throw new Error('Only events you organize can be changed.');
    if(current.etag!==x.etag) throw new Error('This event changed. Reload Calendar before editing.');
    const guests=(current.attendees || []).filter(a=>!a.self).length;
    if(guests && x.notifyGuests!==true) throw new Error('Confirm guest updates before saving.');
    const path=`/${encodeURIComponent(idValue)}?sendUpdates=${guests?'all':'none'}`;
    if(method==='CALENDAR_DELETE') {await fetchCalendar(path,{method:'DELETE',headers:{'If-Match':x.etag}});return {deleted:true};}
    if(method!=='CALENDAR_UPDATE') throw new Error('Unknown Calendar action.');
    const {id:_,reminders:__,guestsCanInviteOthers:___,...changes}=eventInput(x.event,true);
    return calendarEvent(await fetchCalendar(path,{method:'PATCH',headers:{'If-Match':x.etag},body:JSON.stringify(changes)}));
  }
}
