/**
 * Cloudflare Worker: fetchSiteEmails
 * ────────────────────────────────────
 * Usa Gmail API + OAuth2 per leggere le mail
 * e restituirle al gestionale immobiliare.
 *
 * Progetto: AgenzioImmobiliare
 */

/* CREDENZIALI: NON più nel codice (erano esposte). Ora arrivano dai Secret
   cifrati di Cloudflare (env.CLIENT_ID, env.CLIENT_SECRET, env.REFRESH_TOKEN).
   Configurali in: Worker → Settings → Variables and Secrets → Add (Encrypt).
   Vedi la guida CONFIGURA_SECRETS.md */

/* ── Ottieni Access Token fresco da Refresh Token ─────────────────── */
async function getAccessToken(env) {
  if (!env || !env.CLIENT_ID || !env.CLIENT_SECRET || !env.REFRESH_TOKEN) {
    throw new Error('Credenziali mancanti: configura CLIENT_ID, CLIENT_SECRET, REFRESH_TOKEN nei Secret del Worker (Settings → Variables and Secrets).');
  }
  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id:     env.CLIENT_ID,
      client_secret: env.CLIENT_SECRET,
      refresh_token: env.REFRESH_TOKEN,
      grant_type:    'refresh_token'
    })
  });
  const data = await resp.json();
  if (!data.access_token) throw new Error('Token non ottenuto: ' + JSON.stringify(data));
  return data.access_token;
}

/* ── Decodifica base64url ──────────────────────────────────────────── */
function decodeBase64url(str) {
  try {
    const base64 = str.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(base64);
    return decodeURIComponent(
      binary.split('').map(c =>
        '%' + c.charCodeAt(0).toString(16).padStart(2, '0')
      ).join('')
    );
  } catch(e) {
    return '';
  }
}

/* ── Estrai HTML raw dal payload Gmail ────────────────────────────── */
function extractRawHtml(payload) {
  if (!payload) return '';
  if (payload.body && payload.body.data) return decodeBase64url(payload.body.data);
  if (payload.parts && payload.parts.length) {
    for (const part of payload.parts) {
      if (part.mimeType === 'text/html' && part.body && part.body.data)
        return decodeBase64url(part.body.data);
      if (part.mimeType === 'text/plain' && part.body && part.body.data)
        return decodeBase64url(part.body.data);
      if (part.parts) { const n = extractRawHtml(part); if (n) return n; }
    }
  }
  return '';
}

/* ── Estrai testo pulito da HTML ──────────────────────────────────── */
function extractBody(payload) {
  const raw = extractRawHtml(payload);
  return raw.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g,' ').replace(/\s+/g,' ').trim();
}

/* ── Parser specifico form contatto sito ─────────────────────────── */
/* Struttura mail: etichette "Nome", "Email", "Telefono", "Messaggio"
   seguite dal valore nella riga/elemento successivo                  */
function parseFormMail(html, plainText) {
  const result = { nome: '', cognome: '', email: '', telefono: '', messaggio: '' };

  /* Prova prima con l'HTML — estrai testo tra tag rimuovendo i tag */
  const text = html
    ? html.replace(/<br\s*\/?>/gi, '\n')
          .replace(/<\/p>/gi, '\n')
          .replace(/<\/div>/gi, '\n')
          .replace(/<\/td>/gi, '\n')
          .replace(/<\/tr>/gi, '\n')
          .replace(/<[^>]+>/g, '')
          .replace(/&nbsp;/g, ' ')
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&#39;/g, "'")
          .replace(/&quot;/g, '"')
    : (plainText || '');

  const lines = text.split('\n').map(l => l.trim()).filter(l => l.length > 0);

  /* Cerca etichette e prendi il valore nella riga successiva */
  const labels = {
    nome:      ['nome', 'name', 'nome e cognome', 'nominativo', 'first name', 'firstname'],
    cognome:   ['cognome', 'surname', 'last name', 'lastname'],
    email:     ['email', 'e-mail', 'mail', 'indirizzo email'],
    telefono:  ['telefono', 'tel', 'cellulare', 'phone', 'numero', 'cell'],
    messaggio: ['messaggio', 'message', 'testo', 'richiesta', 'note', 'descrizione']
  };

  for (let i = 0; i < lines.length; i++) {
    const lineLower = lines[i].toLowerCase().replace(/[:\*]/g, '').trim();
    for (const [field, keys] of Object.entries(labels)) {
      if (keys.includes(lineLower) && !result[field]) {
        /* Il valore è nella riga successiva non vuota */
        for (let j = i + 1; j < lines.length && j <= i + 3; j++) {
          const nextLine = lines[j].trim();
          const nextLower = nextLine.toLowerCase().replace(/[:\*]/g, '').trim();
          /* Salta se la riga successiva è un'altra etichetta */
          const isLabel = Object.values(labels).flat().includes(nextLower);
          if (!isLabel && nextLine.length > 0) {
            result[field] = nextLine;
            break;
          }
        }
      }
    }
  }

  /* Fallback: cerca pattern "Etichetta: Valore" sulla stessa riga */
  if (!result.nome || !result.email) {
    const patterns = {
      nome:     /(?:nome|name|nominativo)\s*[:\-]\s*(.+)/i,
      email:    /(?:e-?mail)\s*[:\-]\s*(.+)/i,
      telefono: /(?:telefono|tel|cellulare|phone)\s*[:\-]\s*(.+)/i,
      messaggio:/ (?:messaggio|message|richiesta|note)\s*[:\-]\s*(.+)/i
    };
    for (const [field, regex] of Object.entries(patterns)) {
      if (!result[field]) {
        const m = text.match(regex);
        if (m) result[field] = m[1].trim().slice(0, 200);
      }
    }
  }

  /* Fallback telefono: cerca numero nel testo */
  if (!result.telefono) {
    const m = text.match(/(\+?\d[\d\s\-\.]{7,14}\d)/);
    if (m) result.telefono = m[1].replace(/\s+/g,'').trim();
  }

  /* Fallback email: cerca indirizzo email nel testo */
  if (!result.email) {
    const m = text.match(/[\w.\-+]+@[\w.\-]+\.\w{2,}/);
    if (m) result.email = m[0];
  }

  /* Unisci Nome + Cognome in un unico campo */
  if (result.cognome) {
    result.nome = (result.nome + ' ' + result.cognome).trim();
  }

  return result;
}

/* ── Estrai header da lista ───────────────────────────────────────── */
function getHeader(headers, name) {
  if (!headers) return '';
  const h = headers.find(h => h.name.toLowerCase() === name.toLowerCase());
  return h ? h.value : '';
}

/* ── Estrai numero di telefono dal testo ──────────────────────────── */
function extractPhone(text) {
  const m = text.match(/(\+?\d[\d\s\-\.]{7,14}\d)/);
  return m ? m[1].replace(/\s+/g, '').trim() : '';
}

/* ── Estrai testo tra due etichette ───────────────────────────────── */
function extractBetween(text, start, end) {
  const idx = text.indexOf(start);
  if (idx === -1) return '';
  const after = text.slice(idx + start.length);
  const endIdx = after.indexOf(end);
  return endIdx === -1 ? after.trim().slice(0, 80) : after.slice(0, endIdx).trim();
}


/* ══════════════════════════════════════════════════════════════════
   OTP EMAIL REGISTRAZIONE VISITE (v233)
   - OTP generato e verificato solo nel Worker; nel browser non arriva
     mai il codice in chiaro e nello storage resta solo il suo HMAC.
   - Stato in Durable Object (binding OTP_VISITE), link cliente con
     token casuale di cui si conserva solo l'hash SHA-256.
   - Invio tramite Gmail API con le credenziali già nei Secret: il
     refresh token deve avere anche lo scope gmail.send.
   ══════════════════════════════════════════════════════════════════ */
const OTP_PROJECT_ID = 'agenzioimmobiliare';
const OTP_ALLOWED_ORIGINS = [
  'https://agenzioimmobiliare.github.io',
  'http://localhost:8000','http://127.0.0.1:8000','http://localhost:5173','http://127.0.0.1:5173'
];
function otpCors(request){
  const origin=request.headers.get('Origin')||'';
  const allowed=OTP_ALLOWED_ORIGINS.includes(origin)?origin:OTP_ALLOWED_ORIGINS[0];
  return {'Access-Control-Allow-Origin':allowed,'Access-Control-Allow-Methods':'POST, OPTIONS',
    'Access-Control-Allow-Headers':'Content-Type, Authorization','Vary':'Origin'};
}
function otpJson(request,data,status=200){
  return new Response(JSON.stringify(data),{status,headers:{...otpCors(request),'Content-Type':'application/json','Cache-Control':'no-store'}});
}
const enc=new TextEncoder();
function b64url(bytes){
  let bin=''; const arr=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);
  for(let i=0;i<arr.length;i+=0x8000) bin+=String.fromCharCode(...arr.subarray(i,i+0x8000));
  return btoa(bin).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
function b64urlText(text){ return b64url(enc.encode(text)); }
async function sha256Hex(text){
  const h=await crypto.subtle.digest('SHA-256',enc.encode(text));
  return [...new Uint8Array(h)].map(x=>x.toString(16).padStart(2,'0')).join('');
}
async function hmacHex(secret,text){
  const key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const sig=await crypto.subtle.sign('HMAC',key,enc.encode(text));
  return [...new Uint8Array(sig)].map(x=>x.toString(16).padStart(2,'0')).join('');
}
function safeEqual(a,b){
  a=String(a||''); b=String(b||''); if(a.length!==b.length) return false;
  let d=0; for(let i=0;i<a.length;i++) d|=a.charCodeAt(i)^b.charCodeAt(i); return d===0;
}
function randomToken(bytes=32){ const a=new Uint8Array(bytes); crypto.getRandomValues(a); return b64url(a); }
function cleanText(v,max=300){ return String(v||'').replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim().slice(0,max); }
function validEmail(v){ return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(v||'').trim()) && String(v).length<=254; }
function maskEmail(email){
  const [u,d]=String(email).split('@'); if(!d) return '***';
  return (u.slice(0,1)||'*')+'***@'+d;
}
async function verifyFirebaseToken(request){
  const auth=request.headers.get('Authorization')||'';
  if(!auth.startsWith('Bearer ')) throw Object.assign(new Error('Accesso gestionale richiesto'),{status:401});
  const token=auth.slice(7), parts=token.split('.');
  if(parts.length!==3) throw Object.assign(new Error('Token non valido'),{status:401});
  const decode=s=>JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(s.length/4)*4,'=')),c=>c.charCodeAt(0))));
  const header=decode(parts[0]), payload=decode(parts[1]), now=Math.floor(Date.now()/1000);
  if(header.alg!=='RS256'||payload.aud!==OTP_PROJECT_ID||payload.iss!=='https://securetoken.google.com/'+OTP_PROJECT_ID||!payload.sub||payload.exp<=now||payload.iat>now+300)
    throw Object.assign(new Error('Token gestionale non valido o scaduto'),{status:401});
  const jwksResp=await fetch('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
  if(!jwksResp.ok) throw new Error('Verifica accesso non disponibile');
  const jwks=await jwksResp.json(), jwk=(jwks.keys||[]).find(k=>k.kid===header.kid);
  if(!jwk) throw Object.assign(new Error('Chiave token non riconosciuta'),{status:401});
  const key=await crypto.subtle.importKey('jwk',jwk,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
  const sig=Uint8Array.from(atob(parts[2].replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(parts[2].length/4)*4,'=')),c=>c.charCodeAt(0));
  const ok=await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,sig,enc.encode(parts[0]+'.'+parts[1]));
  if(!ok) throw Object.assign(new Error('Firma token non valida'),{status:401});
  return payload;
}
export class OtpVisitaStore {
  constructor(ctx){ this.ctx=ctx; }
  async fetch(request){
    const body=await request.json().catch(()=>({}));
    if(body.op==='create'){
      const key='req:'+body.record.id;
      if(await this.ctx.storage.get(key)) return Response.json({ok:false,error:'exists'},{status:409});
      await this.ctx.storage.put(key,body.record); return Response.json({ok:true});
    }
    if(body.op==='get'){
      const rec=await this.ctx.storage.get('req:'+body.id);
      return Response.json({ok:!!rec,record:rec||null},{status:rec?200:404});
    }
    if(body.op==='put'){
      await this.ctx.storage.put('req:'+body.record.id,body.record); return Response.json({ok:true});
    }
    return Response.json({ok:false},{status:400});
  }
}
async function otpStore(env,body){
  if(!env.OTP_VISITE) throw new Error('Binding Durable Object OTP_VISITE non configurato nel Worker');
  const stub=env.OTP_VISITE.get(env.OTP_VISITE.idFromName('otp-visite-v1'));
  const resp=await stub.fetch('https://otp.internal/',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  return {status:resp.status,data:await resp.json().catch(()=>({}))};
}
async function getOtpRecord(env,id){
  if(!/^[A-Za-z0-9_-]{12,64}$/.test(String(id||''))) return null;
  const r=await otpStore(env,{op:'get',id}); return r.data.record||null;
}
async function putOtpRecord(env,record){ await otpStore(env,{op:'put',record}); }
async function sendGmail(env,to,subject,text){
  const accessToken=await getAccessToken(env);
  const mime=['To: '+to,'Subject: =?UTF-8?B?'+btoa(String.fromCharCode(...enc.encode(subject)))+'?=',
    'MIME-Version: 1.0','Content-Type: text/plain; charset="UTF-8"','Content-Transfer-Encoding: 8bit','',text].join('\r\n');
  const resp=await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send',{
    method:'POST',headers:{'Authorization':'Bearer '+accessToken,'Content-Type':'application/json'},
    body:JSON.stringify({raw:b64urlText(mime)})});
  const data=await resp.json().catch(()=>({}));
  if(!resp.ok){
    const msg=(data.error&&data.error.message)||('Gmail API HTTP '+resp.status);
    if(resp.status===403||/insufficient|scope|permission/i.test(msg))
      throw new Error('Gmail non autorizzata all’invio: rigenera il REFRESH_TOKEN del Worker includendo lo scope https://www.googleapis.com/auth/gmail.send');
    throw new Error('Invio email fallito: '+msg);
  }
  return data.id||'';
}
function publicRecord(rec){
  return {id:rec.id,status:rec.status,cliente:rec.cliente,emailMasked:maskEmail(rec.email),
    immobile:rec.immobile,dataVisita:rec.dataVisita,oraVisita:rec.oraVisita,agente:rec.agente,
    dichiarazione:rec.dichiarazione,createdAt:rec.createdAt,linkExpiresAt:rec.linkExpiresAt,
    otpExpiresAt:rec.otpExpiresAt||null,confirmedAt:rec.confirmedAt||null,
    evidenceHash:rec.evidenceHash||null,declarationHash:rec.declarationHash};
}
async function handleOtpVisita(request,env,body){
  const action=String(body.action||'');
  if(action==='create'){
    const user=await verifyFirebaseToken(request);
    const cliente=cleanText(body.cliente,160), email=cleanText(body.email,254).toLowerCase();
    const immobile=cleanText(body.immobile,300), dataVisita=cleanText(body.dataVisita,20);
    const oraVisita=cleanText(body.oraVisita,10), agente=cleanText(body.agente,160);
    const visitaId=cleanText(body.visitaId,100);
    if(!cliente||!validEmail(email)||!immobile||!dataVisita)
      return otpJson(request,{ok:false,error:'Cliente, email valida, immobile e data visita sono obbligatori'},400);
    const id=randomToken(18), token=randomToken(32), now=new Date();
    const dichiarazione='Dichiaro di aver effettuato, tramite FRIMM Capital Casa Paestum'+(agente?' e l’agente '+agente:'')+
      ', la visita dell’immobile “'+immobile+'” in data '+dataVisita+(oraVisita?' alle ore '+oraVisita:'')+
      '. Confermo che i dati indicati sono corretti e che la presente conferma OTP attesta la registrazione della visita.';
    const rec={id,tokenHash:await sha256Hex(token),ownerUid:user.sub,ownerEmail:user.email||'',visitaId,
      cliente,email,immobile,dataVisita,oraVisita,agente,dichiarazione,
      declarationHash:await sha256Hex(dichiarazione),status:'created',createdAt:now.toISOString(),
      linkExpiresAt:new Date(now.getTime()+7*86400000).toISOString(),otpHash:null,otpExpiresAt:null,
      attempts:0,sends:0,lastSendAt:null,acceptedAt:null,confirmedAt:null,evidenceHash:null,events:[
        {type:'created',at:now.toISOString(),by:user.email||user.sub}]};
    const r=await otpStore(env,{op:'create',record:rec});
    if(!r.data.ok) return otpJson(request,{ok:false,error:'Impossibile creare la richiesta'},500);
    return otpJson(request,{ok:true,id,token,record:publicRecord(rec)});
  }
  const rec=await getOtpRecord(env,body.id);
  if(!rec) return otpJson(request,{ok:false,error:'Richiesta non trovata'},404);
  if(action==='status-agent'){
    const user=await verifyFirebaseToken(request);
    if(rec.ownerUid!==user.sub) return otpJson(request,{ok:false,error:'Richiesta di un altro utente'},403);
    return otpJson(request,{ok:true,record:{...publicRecord(rec),email:rec.email,visitaId:rec.visitaId,events:rec.events}});
  }
  const tokenHash=await sha256Hex(String(body.token||''));
  if(!safeEqual(tokenHash,rec.tokenHash)) return otpJson(request,{ok:false,error:'Link non valido'},403);
  if(new Date(rec.linkExpiresAt).getTime()<Date.now()&&rec.status!=='confirmed')
    return otpJson(request,{ok:false,error:'Link scaduto: chiedi all’agenzia un nuovo link'},410);
  if(action==='get') return otpJson(request,{ok:true,record:publicRecord(rec)});
  if(action==='send'){
    if(rec.status==='confirmed') return otpJson(request,{ok:false,error:'Visita già confermata'},409);
    if(!body.acceptDeclaration||!body.acceptPrivacy)
      return otpJson(request,{ok:false,error:'Accetta dichiarazione e informativa privacy'},400);
    const now=Date.now();
    if(rec.lastSendAt&&now-new Date(rec.lastSendAt).getTime()<60000)
      return otpJson(request,{ok:false,error:'Attendi 60 secondi prima di richiedere un nuovo codice'},429);
    if((rec.sends||0)>=5) return otpJson(request,{ok:false,error:'Limite invii raggiunto: contatta l’agenzia'},429);
    const code=String(crypto.getRandomValues(new Uint32Array(1))[0]%1000000).padStart(6,'0');
    const pepper=env.OTP_PEPPER||env.CLIENT_SECRET;
    if(!pepper) return otpJson(request,{ok:false,error:'Secret OTP_PEPPER/CLIENT_SECRET mancante nel Worker'},500);
    rec.otpHash=await hmacHex(pepper,rec.id+':'+code);
    rec.otpExpiresAt=new Date(now+10*60000).toISOString(); rec.attempts=0;
    rec.sends=(rec.sends||0)+1; rec.lastSendAt=new Date(now).toISOString();
    rec.acceptedAt=new Date(now).toISOString(); rec.status='otp_sent';
    rec.acceptIp=request.headers.get('CF-Connecting-IP')||''; rec.acceptUa=cleanText(request.headers.get('User-Agent'),300);
    rec.events.push({type:'otp_sent',at:rec.lastSendAt,email:maskEmail(rec.email)});
    await putOtpRecord(env,rec);
    try{
      await sendGmail(env,rec.email,'Codice conferma visita — FRIMM Capital Casa Paestum',
        'Buongiorno '+rec.cliente+',\n\nil codice monouso per confermare la registrazione della visita è: '+code+
        '\n\nImmobile: '+rec.immobile+'\nData visita: '+rec.dataVisita+(rec.oraVisita?' ore '+rec.oraVisita:'')+
        '\nIl codice scade tra 10 minuti. Non comunicarlo a nessuno.\n\nFRIMM Capital Casa Paestum');
    }catch(e){
      rec.otpHash=null; rec.otpExpiresAt=null; rec.status='send_error';
      rec.events.push({type:'send_error',at:new Date().toISOString(),error:String(e.message||e).slice(0,300)});
      await putOtpRecord(env,rec); throw e;
    }
    return otpJson(request,{ok:true,record:publicRecord(rec)});
  }
  if(action==='verify'){
    if(rec.status==='confirmed') return otpJson(request,{ok:true,record:publicRecord(rec)});
    if(!rec.otpHash||!rec.otpExpiresAt) return otpJson(request,{ok:false,error:'Richiedi prima il codice email'},400);
    if(new Date(rec.otpExpiresAt).getTime()<Date.now()){
      rec.otpHash=null; rec.status='otp_expired'; rec.events.push({type:'otp_expired',at:new Date().toISOString()});
      await putOtpRecord(env,rec); return otpJson(request,{ok:false,error:'Codice scaduto: richiedine uno nuovo'},410);
    }
    if((rec.attempts||0)>=5) return otpJson(request,{ok:false,error:'Troppi tentativi: richiedi un nuovo codice'},429);
    const code=String(body.code||'').replace(/\D/g,'');
    const pepper=env.OTP_PEPPER||env.CLIENT_SECRET;
    const hash=await hmacHex(pepper,rec.id+':'+code);
    if(!/^\d{6}$/.test(code)||!safeEqual(hash,rec.otpHash)){
      rec.attempts=(rec.attempts||0)+1;
      rec.events.push({type:'otp_wrong',at:new Date().toISOString(),attempts:rec.attempts});
      if(rec.attempts>=5){rec.otpHash=null;rec.status='otp_locked';}
      await putOtpRecord(env,rec);
      return otpJson(request,{ok:false,error:'Codice non corretto',attemptsLeft:Math.max(0,5-rec.attempts)},400);
    }
    const now=new Date().toISOString();
    rec.status='confirmed'; rec.confirmedAt=now; rec.otpHash=null; rec.otpExpiresAt=null;
    rec.confirmIp=request.headers.get('CF-Connecting-IP')||''; rec.confirmUa=cleanText(request.headers.get('User-Agent'),300);
    rec.events.push({type:'confirmed',at:now,email:maskEmail(rec.email)});
    rec.evidenceHash=await sha256Hex(JSON.stringify({id:rec.id,visitaId:rec.visitaId,cliente:rec.cliente,
      email:rec.email,immobile:rec.immobile,dataVisita:rec.dataVisita,oraVisita:rec.oraVisita,agente:rec.agente,
      declarationHash:rec.declarationHash,acceptedAt:rec.acceptedAt,confirmedAt:now,events:rec.events}));
    await putOtpRecord(env,rec);
    return otpJson(request,{ok:true,record:publicRecord(rec)});
  }
  return otpJson(request,{ok:false,error:'Azione OTP non riconosciuta'},400);
}

/* ══════════════════════════════════════════════════════════════════
   HANDLER PRINCIPALE
   ══════════════════════════════════════════════════════════════════ */
export default {
  async fetch(request, env) {
    const _url=new URL(request.url);
    if(_url.pathname==='/otp-visita'){
      if(request.method==='OPTIONS') return new Response(null,{status:204,headers:otpCors(request)});
      if(request.method!=='POST') return otpJson(request,{ok:false,error:'Method not allowed'},405);
      try{ return await handleOtpVisita(request,env,await request.json().catch(()=>({}))); }
      catch(e){ return otpJson(request,{ok:false,error:String(e.message||e)},e.status||500); }
    }

    /* ── CORS ───────────────────────────────────────────────────── */
    const corsHeaders = {
      'Access-Control-Allow-Origin':  '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    if (request.method !== 'POST') {
      return new Response(JSON.stringify({ ok: false, error: 'Method not allowed' }), {
        status: 405, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    /* ── Leggi body richiesta ───────────────────────────────────── */
    let body = {};
    try { body = await request.json(); } catch(e) {}

    const {
      domain_filter,
      subject_filter,
      only_site,
      last_uid: lastHistoryId,
      test_only
    } = body;

    const json = (data, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });

    try {
      /* ── Ottieni Access Token ──────────────────────────────────── */
      const accessToken = await getAccessToken(env);

      /* ── Test connessione: solo verifica token ────────────────── */
      if (test_only) {
        const profileResp = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', {
          headers: { 'Authorization': 'Bearer ' + accessToken }
        });
        if (!profileResp.ok) throw new Error('Gmail API non raggiungibile');
        const profile = await profileResp.json();
        return json({ ok: true, message: 'Connessione Gmail OK — ' + profile.emailAddress });
      }

      /* ── Costruisci query di ricerca Gmail ────────────────────── */
      let query = 'is:unread';
      if (only_site && domain_filter) {
        query += ' from:' + domain_filter;
      }
      if (only_site && subject_filter) {
        const keywords = subject_filter.split(',').map(k => k.trim()).filter(Boolean);
        if (keywords.length === 1) {
          query += ' subject:' + keywords[0];
        } else if (keywords.length > 1) {
          query += ' subject:(' + keywords.join(' OR ') + ')';
        }
      }

      /* ── Lista messaggi ───────────────────────────────────────── */
      const listUrl = 'https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=20&q=' +
        encodeURIComponent(query);

      const listResp = await fetch(listUrl, {
        headers: { 'Authorization': 'Bearer ' + accessToken }
      });
      const listData = await listResp.json();
      const messages = listData.messages || [];

      if (messages.length === 0) {
        return json({ ok: true, mails: [], last_uid: lastHistoryId || 0 });
      }

      /* ── Scarica dettaglio ogni mail ──────────────────────────── */
      const mails = [];
      let newLastId = lastHistoryId || 0;

      for (const msg of messages) {
        /* Salta se già processato (id numerico confrontato come stringa) */
        if (lastHistoryId && msg.id <= lastHistoryId) continue;

        const detailResp = await fetch(
          'https://gmail.googleapis.com/gmail/v1/users/me/messages/' + msg.id + '?format=full',
          { headers: { 'Authorization': 'Bearer ' + accessToken } }
        );
        const detail = await detailResp.json();
        if (!detail || !detail.payload) continue;

        const headers   = detail.payload.headers || [];
        const from      = getHeader(headers, 'From');
        const subject   = getHeader(headers, 'Subject');
        const date      = getHeader(headers, 'Date');
        const rawHtml   = extractRawHtml(detail.payload);
        const bodyText  = extractBody(detail.payload).slice(0, 3000);

        /* ── Estrai campi form dal corpo della mail ────────────────── */
        const form = parseFormMail(rawHtml, bodyText);

        /* ── Filtro dominio sul corpo ──────────────────────────────── */
        if (only_site && domain_filter) {
          const bodyLower = bodyText.toLowerCase();
          const fromLower = from.toLowerCase();
          const domainLower = domain_filter.toLowerCase();
          if (!fromLower.includes(domainLower) && !bodyLower.includes(domainLower)) continue;
        }

        mails.push({
          uid:            msg.id,
          date:           date ? new Date(date).toISOString() : new Date().toISOString(),
          from_name:      form.nome      || from,
          from_email:     form.email     || '',
          reply_to:       form.email     || from,
          subject:        subject,
          body_text:      form.messaggio || bodyText.slice(0, 500),
          phone:          form.telefono  || '',
          property_id:    extractBetween(bodyText, 'Immobile:', '\n'),
          property_title: extractBetween(bodyText, 'Annuncio:', '\n')
        });

        if (msg.id > newLastId) newLastId = msg.id;
      }

      return json({ ok: true, mails, last_uid: newLastId, count: mails.length });

    } catch (err) {
      return json({ ok: false, error: err.message || String(err) });
    }
  }
};
