/* v263 Marketing Hub: centro contenuti, gobbo unificato, UUID, controllo, mobile, statistiche reali. */
(function(){
'use strict'; if(window.__m263) return; window.__m263=true;
var LS='v240-gobbo-bozza', IDB='v240-gobbo', STORE='clip', G=null, filtro='tutti';
function Dd(){return window.D||{}}
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function norm(s){return String(s||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')}
function num(v){var n=parseFloat(String(v==null?'':v).replace(/\./g,'').replace(',','.'));return isFinite(n)?n:0}
function toast(m,t){try{if(typeof window.toast==='function')window.toast(m,t||'info')}catch(e){}}
function save(){try{if(typeof window.saveData==='function')window.saveData(window.D)}catch(e){}}
function key(im){return im?String(im.uuid||(im.ref?'r:'+im.ref:'')) :''}
function imm(v){var L=Dd().immobili||[]; if(v==null||v==='')return null; v=String(v);
 var x=L.find(function(im){return key(im)===v||String(im.uuid||'')===v}); if(x)return x;
 if(/^\d+$/.test(v))return L[+v]||null; return null}
function idx(v){var im=imm(v);return im?(Dd().immobili||[]).indexOf(im):-1}
window.M263Key=key; window.M263Imm=imm; window.M263Idx=idx;
function label(im){return im?[(im.ref?'Ref. '+im.ref:''),im.tipo||'Immobile',im.comune,im.zona].filter(Boolean).join(' · '):'Immobile'}
function attivi(){return (Dd().immobili||[]).filter(function(im){return im&&key(im)&&!/venduto|archiviato|affittato|chiuso/i.test(String(im.stato||''))})}
function idee(){try{return window._settData().idee||[]}catch(e){return ((Dd().settimana||{}).idee)||[]}}
function tipo(x){var f=norm(x.formato),s=norm((x.filone||'')+' '+(x.titolo||''));
 if(/discuss|paese|territorio|affitti|locali commerciali|famiglie/.test(s)&&!/reel|carosel/.test(f))return'Discussione';
 if(/reel|video/.test(f))return'Reel'; if(/carosel/.test(f))return'Carosello'; return x.formato||'Post'}
function stato(x){var pub=Object.keys(x.pubbl||{}).filter(function(k){return x.pubbl[k]}).length;
 if(x.archiviata)return'Archiviato'; if(pub)return'Pubblicato'; if(x.prog&&Object.keys(x.prog).some(function(k){return x.prog[k]}))return'Programmato';
 if(x.approvata)return'Approvato'; if(x.quando||Object.keys(x.quandoP||{}).length)return'Da approvare'; return'Bozza'}
function quando(x){var v=x.quando||Object.values(x.quandoP||{}).sort()[0]||'';return v?String(v).replace('T',' '):'Senza data'}
function testo(x){return [x.titolo,Object.values(x.testi||{}).join('\n'),(x.scaletta||[]).join('\n'),x.caption,x.note].filter(Boolean).join('\n')}
function linked(x){return imm(x.immKey||x.imm||(x.evento&&x.evento.imm))}
function precheck(x){
 var t=testo(x),im=linked(x),err=[],warn=[],low=norm(t);
 if(/€\s*\d|\d[\d.]*\s*(€|euro\b)|prezzo\s*[:€]?\s*\d/i.test(t))err.push('Prezzo in pubblico');
 if(im&&num(im.prezzo)&&t.replace(/\D/g,'').indexOf(String(Math.round(num(im.prezzo))))>=0)err.push('Prezzo immobile nel testo');
 if(/\b(via|viale|corso|piazza|strada)\s+[A-Za-zÀ-ÿ' ]+\s+\d{1,4}[a-z]?\b/i.test(t))err.push('Indirizzo con civico');
 if(im&&im.indirizzo&&norm(t).indexOf(norm(im.indirizzo))>=0)err.push('Indirizzo scheda nel testo');
 var owner=im&&(im.proprietario||im.nomeProprietario||im.clienteNome);
 if(owner&&norm(t).indexOf(norm(owner))>=0)err.push('Nome proprietario');
 if(/\b3\d{2}[\s.-]?\d{3}[\s.-]?\d{4}\b/.test(t)&&t.indexOf('393 297 0082')<0)warn.push('Telefono da verificare');
 var c=x.controllo263||{};
 if(c.logo!==true)err.push('Logo intero non confermato');
 if(c.testi!==true)err.push('Testi dentro bordi non confermati');
 if(tipo(x)==='Reel'){
   if(!/scrivi info/i.test(t))err.push('Manca chiusura INFO');
   if(!c.musica||/lenta|calma|piano|soft|elegante/i.test(c.musica))err.push('Musica lenta o non scelta');
 }
 if(x.verificare&&x.verificare.length&&!x.verificato)warn.push('Dati da verificare: '+x.verificare.join(', '));
 return{ok:!err.length,err:err,warn:warn};
}
window.M263Precheck=precheck;
function risultati(x){var r=x.risultati263||{};return{info:num(r.info),risposte:num(r.risposte),visite:num(r.visite),incarichi:num(r.incarichi),registrato:!!r.aggiornato}}
function stats(){var a={contenuti:0,pubblicati:0,info:0,risposte:0,visite:0,incarichi:0,registrati:0};
 idee().forEach(function(x){a.contenuti++;if(stato(x)==='Pubblicato')a.pubblicati++;var r=risultati(x);if(r.registrato){a.registrati++;a.info+=r.info;a.risposte+=r.risposte;a.visite+=r.visite;a.incarichi+=r.incarichi}});return a}
function pct(a,b){return b?Math.round(a/b*100)+'%':'—'}
function render(){
 var el=document.getElementById('m263-body');if(!el)return;var s=stats(),list=idee().slice().sort(function(a,b){return String(quando(a)).localeCompare(String(quando(b)))});
 if(filtro!=='tutti')list=list.filter(function(x){return filtro==='lead'?risultati(x).info>0:(tipo(x)===filtro||stato(x)===filtro)});
 var h='<div class="m263-kpis">'+[['Contenuti',s.contenuti],['Pubblicati',s.pubblicati],['INFO reali',s.info],['Risposte private',s.risposte],['Visite',s.visite],['Incarichi',s.incarichi]].map(function(k){return'<div><b>'+k[1]+'</b><span>'+k[0]+'</span></div>'}).join('')+'</div>';
 h+='<p class="m263-note">Statistiche solo da risultati registrati ('+s.registrati+' contenuti): INFO→risposta '+pct(s.risposte,s.info)+' · risposta→visita '+pct(s.visite,s.risposte)+' · visita→incarico '+pct(s.incarichi,s.visite)+'. Nessuna pubblicazione automatica.</p>';
 h+='<div class="m263-filtri">'+['tutti','Reel','Carosello','Discussione','Bozza','Da approvare','Approvato','Programmato','Pubblicato','lead'].map(function(f){return'<button class="'+(filtro===f?'on':'')+'" onclick="M263Filtro(\''+f+'\')">'+f+'</button>'}).join('')+'</div>';
 if(!list.length)h+='<div class="m263-card">Nessun contenuto in questa vista.</div>';
 h+=list.map(function(x){var im=linked(x),p=precheck(x),r=risultati(x),c=x.controllo263||{};
  return '<article class="m263-card"><div class="m263-top"><b>'+esc(x.titolo||'(senza titolo)')+'</b><span>'+esc(tipo(x))+' · '+esc(stato(x))+'</span></div>'+
  '<div class="m263-meta">'+esc(quando(x))+(im?' · '+esc(label(im)):'')+'</div>'+
  '<div class="'+(p.ok?'m263-ok':'m263-err')+'">'+(p.ok?'✓ Controllo pre-pubblicazione superato':'⛔ '+esc(p.err.join(' · ')))+(p.warn.length?'<br>⚠ '+esc(p.warn.join(' · ')):'')+'</div>'+
  '<div class="m263-checks"><label><input type="checkbox" '+(c.logo?'checked':'')+' onchange="M263Check(\''+x.id+'\',\'logo\',this.checked)"> Logo intero</label>'+
  '<label><input type="checkbox" '+(c.testi?'checked':'')+' onchange="M263Check(\''+x.id+'\',\'testi\',this.checked)"> Testi nei bordi</label>'+
  (tipo(x)==='Reel'?'<select onchange="M263Check(\''+x.id+'\',\'musica\',this.value)"><option value="">Musica…</option>'+['Vivace','Ritmica','Energica','Lenta'].map(function(m){return'<option '+(c.musica===m?'selected':'')+'>'+m+'</option>'}).join('')+'</select>':'')+'</div>'+
  '<div class="m263-ris">'+['info','risposte','visite','incarichi'].map(function(k){return'<label>'+k+'<input type="number" min="0" value="'+r[k]+'" onchange="M263Ris(\''+x.id+'\',\' '+k+'\',this.value)"></label>'}).join('')+'</div>'+
  '<div class="m263-actions"><button onclick="M263Apri(\''+x.id+'\')">Apri Piano</button><button onclick="M263Approva(\''+x.id+'\')" '+(p.ok?'':'disabled title="Correggi controllo"')+'>Approva</button><button onclick="M263GobboContenuto(\''+x.id+'\')">Gobbo</button></div></article>'}).join('');
 el.innerHTML=h;
}
window.M263Render=render;
window.M263Filtro=function(f){filtro=f;render()};
function find(id){return idee().find(function(x){return x.id===id})}
window.M263Check=function(id,k,v){var x=find(id);if(!x)return;x.controllo263=x.controllo263||{};x.controllo263[k]=v;save();render()};
window.M263Ris=function(id,k,v){var x=find(id);if(!x)return;k=k.trim();x.risultati263=x.risultati263||{};x.risultati263[k]=Math.max(0,num(v));x.risultati263.aggiornato=Date.now();save();render()};
window.M263Approva=function(id){var x=find(id);if(!x)return;var p=precheck(x);if(!p.ok){toast('Bloccato: '+p.err.join(', '),'error');return}x.approvata=true;x.approvataIl=Date.now();save();render();toast('Approvato. Pubblicazione sempre manuale.','success')};
window.M263Apri=function(id){if(typeof window.switchSection==='function')window.switchSection('settimana');setTimeout(function(){try{window._settAperta=id;if(typeof window.settRender==='function')window.settRender()}catch(e){}},80)};
/* Gobbo unificato telefono/Hub: stessa bozza e stessa clip IndexedDB v240. */
function zona(im){var z=String(im.zona||'').trim();return /^(via|viale|corso|piazza|strada|contrada)\b/i.test(z)?'':z.replace(/\s+\d+[a-z]?$/i,'')}
function script(im,dur){if(!im)return'';var f=['Oggi vi porto a vedere '+(im.tipo||'un immobile').toLowerCase()+(im.comune?' a '+im.comune:'')+(zona(im)?', zona '+zona(im):'')+'.'];
 var d=[];if(im.mq)d.push(im.mq+' metri quadrati');if(im.locali)d.push(im.locali+' locali');if(im.camere)d.push(im.camere+' camere');if(im.bagni)d.push(im.bagni+' bagni');if(d.length)f.push('Parliamo di '+d.join(', ')+'.');
 if(im.terrazza)f.push('C’è la terrazza.');if(im.giardino)f.push('C’è il giardino.');if(im.garage)f.push('C’è il garage.');if(im.ascensore&&/si|sì/i.test(im.ascensore))f.push('C’è l’ascensore.');
 if(dur>=35&&im.condizioni)f.push('Condizioni: '+String(im.condizioni).toLowerCase()+'.');if(dur>=60&&im.energia)f.push('Classe energetica '+im.energia+'.');
 f.push('Scrivi INFO nei commenti e ti mando prezzo e dettagli in privato.');return f.join('\n')}
function caption(im){return script(im,35)+'\n#CaseNelCilento #Frimm'}
function idb(){return new Promise(function(res,rej){var r=indexedDB.open(IDB,1);r.onupgradeneeded=function(){r.result.createObjectStore(STORE)};r.onsuccess=function(){res(r.result)};r.onerror=function(){rej(r.error)}})}
function idbPut(v){return idb().then(function(db){db.transaction(STORE,'readwrite').objectStore(STORE).put(v,'last')}).catch(function(){})}
function idbGet(){return idb().then(function(db){return new Promise(function(res){var q=db.transaction(STORE,'readonly').objectStore(STORE).get('last');q.onsuccess=function(){res(q.result||null)};q.onerror=function(){res(null)}})}).catch(function(){return null})}
function draft(){try{return JSON.parse(localStorage.getItem(LS)||'{}')}catch(e){return{}}}
function saveDraft(){if(!G)return;try{localStorage.setItem(LS,JSON.stringify({uuid:G.uuid,durata:G.durata,testo:document.getElementById('m263-g-testo').value,caption:document.getElementById('m263-g-caption').value,velocita:document.getElementById('m263-g-vel').value,dimensione:document.getElementById('m263-g-dim').value,facing:G.facing,ts:Date.now()}))}catch(e){}}
window.M263GobboContenuto=function(id){var x=find(id);window.vaiApriGobbo(x)};
window.vaiApriGobbo=function(contenuto){
 if(G){toast('Gobbo già aperto','error');return} var b=draft();
 G={uuid:(contenuto&&key(linked(contenuto)))||b.uuid||'',durata:b.durata||35,facing:b.facing||'user',stream:null,rec:null,chunks:[],blob:null,mime:'',recording:false,timer:null,scroll:null,start:0};
 var ov=document.createElement('div');ov.id='m263-gobbo';ov.innerHTML=
 '<div class="m263-g-hd"><b>Gobbo immobile unificato</b><button onclick="M263GobboChiudi()">Chiudi</button></div>'+
 '<div class="m263-g-stage"><video id="m263-g-video" autoplay muted playsinline></video><div id="m263-g-rec">● REC <span>00:00</span></div><div id="m263-g-count"></div><div id="m263-g-prompt"></div><video id="m263-g-player" controls playsinline style="display:none"></video></div>'+
 '<div class="m263-g-panel"><div id="m263-g-recover"></div><select id="m263-g-imm"><option value="">Testo libero</option>'+attivi().map(function(im){return'<option value="'+esc(key(im))+'" '+(key(im)===G.uuid?'selected':'')+'>'+esc(label(im))+'</option>'}).join('')+'</select>'+
 '<div class="m263-g-row">'+[20,35,60].map(function(d){return'<button data-dur="'+d+'" class="'+(G.durata===d?'on':'')+'">'+d+' sec</button>'}).join('')+'<button id="m263-g-gen">Genera copione</button></div>'+
 '<textarea id="m263-g-testo" rows="5" placeholder="Copione senza prezzo/civico/proprietario">'+esc((contenuto&&testo(contenuto))||b.testo||'')+'</textarea>'+
 '<textarea id="m263-g-caption" rows="3" placeholder="Caption INFO">'+esc(b.caption||'')+'</textarea>'+
 '<div class="m263-g-row"><label>Velocità <input id="m263-g-vel" type="range" min="10" max="80" value="'+(b.velocita||35)+'"></label><label>Testo <input id="m263-g-dim" type="range" min="16" max="36" value="'+(b.dimensione||22)+'"></label></div>'+
 '<div id="m263-g-msg" class="m263-note"></div><div class="m263-g-row"><button id="m263-g-cam">Attiva camera</button><button id="m263-g-flip">Cambia camera</button><button id="m263-g-start" class="rec">Registra</button><button id="m263-g-stop" disabled>Stop</button></div>'+
 '<div class="m263-g-row"><button id="m263-g-use" disabled>Invia al montaggio</button><button id="m263-g-copy">Copia caption</button></div></div>';
 document.body.appendChild(ov);
 var q=function(id){return document.getElementById(id)};
 function prompt(){q('m263-g-prompt').textContent=q('m263-g-testo').value;q('m263-g-prompt').style.fontSize=q('m263-g-dim').value+'px';saveDraft()}
 q('m263-g-testo').oninput=prompt;q('m263-g-caption').oninput=saveDraft;q('m263-g-dim').oninput=prompt;q('m263-g-vel').oninput=saveDraft;
 q('m263-g-imm').onchange=function(){G.uuid=this.value;var im=imm(G.uuid);if(im){q('m263-g-testo').value=script(im,G.durata);q('m263-g-caption').value=caption(im)}prompt()};
 ov.querySelectorAll('[data-dur]').forEach(function(btn){btn.onclick=function(){G.durata=+btn.dataset.dur;ov.querySelectorAll('[data-dur]').forEach(function(x){x.classList.toggle('on',x===btn)});var im=imm(G.uuid);if(im)q('m263-g-testo').value=script(im,G.durata);prompt()}});
 q('m263-g-gen').onclick=function(){var im=imm(G.uuid);if(!im){toast('Scegli immobile','error');return}q('m263-g-testo').value=script(im,G.durata);q('m263-g-caption').value=caption(im);prompt()};
 if(G.uuid&&!q('m263-g-testo').value){q('m263-g-testo').value=script(imm(G.uuid),G.durata);q('m263-g-caption').value=caption(imm(G.uuid))}
 prompt();
 idbGet().then(function(v){if(v&&v.blob){G.blob=v.blob;G.mime=v.mime||v.blob.type;q('m263-g-recover').innerHTML='<div class="m263-ok">Clip recuperata dal telefono/Hub. <button id="m263-g-rec-use">Usala</button></div>';q('m263-g-use').disabled=false;var u=q('m263-g-rec-use');if(u)u.onclick=function(){showClip()}}});
 function showClip(){var p=q('m263-g-player');p.src=URL.createObjectURL(G.blob);p.style.display='block';q('m263-g-use').disabled=false}
 async function cam(){try{G.stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:G.facing},audio:true})}catch(e){try{G.stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:G.facing},audio:false});q('m263-g-msg').textContent='NESSUN AUDIO: microfono non disponibile.'}catch(e2){q('m263-g-msg').textContent='Camera non disponibile: '+e2.message;return}}
  q('m263-g-video').srcObject=G.stream}
 q('m263-g-cam').onclick=cam;q('m263-g-flip').onclick=function(){if(G.recording)return;G.facing=G.facing==='user'?'environment':'user';if(G.stream)G.stream.getTracks().forEach(function(t){t.stop()});cam()};
 q('m263-g-start').onclick=async function(){if(!G.stream)await cam();if(!G.stream)return;var n=3;q('m263-g-count').textContent=n;
  var iv=setInterval(function(){n--;if(n>0){q('m263-g-count').textContent=n;return}clearInterval(iv);q('m263-g-count').textContent='';
   G.chunks=[];G.mime=window.MediaRecorder&&MediaRecorder.isTypeSupported('video/mp4')?'video/mp4':'video/webm';
   G.rec=new MediaRecorder(G.stream,{mimeType:G.mime});G.recording=true;G.start=Date.now();q('m263-g-rec').style.display='block';q('m263-g-stop').disabled=false;
   G.rec.ondataavailable=function(e){if(e.data.size){G.chunks.push(e.data);G.blob=new Blob(G.chunks,{type:G.mime});idbPut({blob:G.blob,mime:G.mime,uuid:G.uuid,ts:Date.now()})}};
   G.rec.onstop=function(){G.recording=false;clearInterval(G.timer);clearInterval(G.scroll);q('m263-g-rec').style.display='none';G.blob=new Blob(G.chunks,{type:G.mime});idbPut({blob:G.blob,mime:G.mime,uuid:G.uuid,ts:Date.now()});showClip()};
   G.rec.start(1000);var pr=q('m263-g-prompt');pr.scrollTop=0;G.scroll=setInterval(function(){pr.scrollTop+=+q('m263-g-vel').value/10},100);
   G.timer=setInterval(function(){var s=Math.floor((Date.now()-G.start)/1000);q('m263-g-rec').querySelector('span').textContent=String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0')},250);
  },700)};
 q('m263-g-stop').onclick=function(){if(G.rec&&G.recording)G.rec.stop()};
 q('m263-g-copy').onclick=function(){navigator.clipboard&&navigator.clipboard.writeText(q('m263-g-caption').value);toast('Caption copiata','success')};
 q('m263-g-use').onclick=function(){if(!G.blob)return;var ext=/mp4/.test(G.mime)?'mp4':'webm',im=imm(G.uuid);
  var file=new File([G.blob],'gobbo-'+((im&&im.ref)||'contenuto')+'.'+ext,{type:G.mime});
  try{var clip={id:window._vaiNuovoIdClip(),file:file,url:URL.createObjectURL(file),nome:'Gobbo '+(im?label(im):''),durata:0,ambiente:'',scritte:[],logo:null,logoPos:{x:.05,y:.04,scale:.22},thumb:null,immUuid:G.uuid};
   (typeof _vaiClips!=='undefined'?_vaiClips:window._vaiClips).push(clip);if(typeof window.vaiClipsRender==='function')window.vaiClipsRender();if(typeof window.vaiClipSelect==='function')window.vaiClipSelect((typeof _vaiClips!=='undefined'?_vaiClips:window._vaiClips).length-1,true);
   if(typeof window.switchSection==='function')window.switchSection('videoai');toast('Clip inviata al montaggio','success');window.M263GobboChiudi(true);
  }catch(e){toast('Montaggio non pronto: clip resta recuperabile','error')}};
};
window.M263GobboChiudi=function(force){if(!G)return;if(!force&&G.recording&&!confirm('Registrazione in corso: chiudere?'))return;
 if(G.stream)G.stream.getTracks().forEach(function(t){t.stop()});clearInterval(G.timer);clearInterval(G.scroll);var ov=document.getElementById('m263-gobbo');if(ov)ov.remove();G=null};
/* UUID: riscrive selettori noti e traduce handler legacy. */
var SEL=['kit-imm-select','fai-imm-select','desc-imm-select','yt-imm-select','car-imm-select','reel-imm-select','soc-imm-select','vai-imm-select','vai-db-select','usa-tpl-imm','vdi-imm','vdc-imm'];
function fixSelect(sel){if(!sel||SEL.indexOf(sel.id)<0)return;var cur=sel.value;
 Array.prototype.forEach.call(sel.options,function(o){if(/^\d+$/.test(o.value)){var im=(Dd().immobili||[])[+o.value];if(im&&key(im))o.value=key(im)}});
 if(/^\d+$/.test(cur)){var im=(Dd().immobili||[])[+cur];if(im)sel.value=key(im)}}
function fixAll(){SEL.forEach(function(id){fixSelect(document.getElementById(id))})}
['kitPickImmobile','faiPickImmobile','descPickImmobile','ytPickImmobile','carPickImmobile','reelPickImmobile','socPickImmobile','vaiSetImmobile','vaiDbSelImmobile','reelSelImm','volSelImm','pipeGoWA','perfApriRibasso'].forEach(function(name){
 var orig=window[name];if(typeof orig!=='function'||orig.__m263)return;
 var wrapped=function(v){var sel=document.activeElement;if(sel&&SEL.indexOf(sel.id)>=0&&/^\d+$/.test(sel.value))fixSelect(sel);
  if(typeof v==='string'&&imm(v)&&!/^\d+$/.test(v))v=idx(v);return orig.apply(this,arguments.length?[v]:arguments)};
 wrapped.__m263=true;window[name]=wrapped});
new MutationObserver(function(){fixAll()}).observe(document.documentElement,{childList:true,subtree:true});
/* Mobile Video Social semplificato */
function mobileBar(){var sec=document.getElementById('sec-videoai');if(!sec||document.getElementById('m263-mobile'))return;
 var d=document.createElement('div');d.id='m263-mobile';d.innerHTML='<b>Telefono: clip, copione, caption, approvazione</b><div><button onclick="vaiApriGobbo()">Gobbo</button><button onclick="switchSection(\'centro\')">Centro contenuti</button><button id="m263-full">Montaggio completo</button></div>';
 var title=sec.querySelector('.page-title-row');if(title)title.after(d);else sec.prepend(d);
 d.querySelector('#m263-full').onclick=function(){document.body.classList.toggle('m263-show-full');this.textContent=document.body.classList.contains('m263-show-full')?'Vista semplice':'Montaggio completo'}}
function install(){
 var style=document.createElement('style');style.textContent=
 '.m263-kpis{display:grid;grid-template-columns:repeat(6,1fr);gap:8px}.m263-kpis div{background:var(--card,#fff);border:1px solid #ddd;border-radius:12px;padding:10px}.m263-kpis b{display:block;font-size:1.4rem}.m263-kpis span{font-size:.72rem}.m263-note{font-size:.8rem;opacity:.8}.m263-filtri,.m263-actions,.m263-checks,.m263-ris{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0}.m263-filtri button,.m263-actions button{padding:7px 10px;border-radius:999px;border:1px solid #bbb;background:#fff}.m263-filtri button.on{background:#0d1b2a;color:#fff}.m263-card{background:var(--card,#fff);border:1px solid #ddd;border-radius:14px;padding:12px;margin:10px 0}.m263-top{display:flex;justify-content:space-between;gap:8px}.m263-meta{font-size:.8rem;opacity:.75}.m263-ok{color:#166534}.m263-err{color:#b91c1c}.m263-ris label{font-size:.72rem}.m263-ris input{width:64px;display:block;padding:6px}'+
 '#m263-gobbo{position:fixed;inset:0;z-index:100002;background:#05080c;color:#fff;display:flex;flex-direction:column}.m263-g-hd{display:flex;justify-content:space-between;padding:10px}.m263-g-stage{flex:1;min-height:0;position:relative;background:#000}.m263-g-stage video{width:100%;height:100%;object-fit:cover}#m263-g-player{position:absolute;inset:0}#m263-g-prompt{position:absolute;top:4%;left:9%;right:9%;max-height:52%;overflow:auto;background:rgba(0,0,0,.55);padding:12px;border-radius:12px;text-align:center;white-space:pre-wrap;font-weight:700}#m263-g-rec{display:none;position:absolute;top:10px;left:10px;background:rgba(0,0,0,.65);padding:6px 10px;border-radius:999px;color:#fca5a5;font-weight:800}#m263-g-count{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:96px;font-weight:900}.m263-g-panel{max-height:54dvh;overflow:auto;padding:10px;display:flex;flex-direction:column;gap:8px}.m263-g-panel select,.m263-g-panel textarea{width:100%;padding:9px;border-radius:8px}.m263-g-row{display:flex;gap:7px;flex-wrap:wrap}.m263-g-row button{flex:1;padding:10px;border-radius:9px;border:0;font-weight:700}.m263-g-row button.on{background:#f59e0b}.m263-g-row button.rec{background:#dc2626;color:#fff}'+
 '#m263-mobile{display:none}@media(max-width:760px){.m263-kpis{grid-template-columns:repeat(3,1fr)}#m263-mobile{display:block;background:#0d1b2a;color:#fff;border-radius:12px;padding:10px;margin:8px 0}#m263-mobile div{display:flex;gap:6px;margin-top:8px}#m263-mobile button{flex:1;padding:10px;border-radius:9px;border:0;font-weight:700}body:not(.m263-show-full) #sec-videoai .vai-timeline-wrap,body:not(.m263-show-full) #sec-videoai .vai-inspector,body:not(.m263-show-full) #sec-videoai .vai-tools,body:not(.m263-show-full) #sec-videoai .vai-advanced{display:none!important}}';
 document.head.appendChild(style);
 var navs=document.querySelectorAll('.nav-item');var piano=null;navs.forEach(function(n){if((n.getAttribute('onclick')||'').indexOf("'settimana'")>=0)piano=n});
 if(piano&&!document.getElementById('m263-nav')){var nav=document.createElement('div');nav.id='m263-nav';nav.className='nav-item';nav.setAttribute('onclick',"switchSection('centro')");nav.innerHTML='<div class="ni-icon">▦</div><span>Centro contenuti</span><span class="nav-badge" style="background:#16A34A;color:white">v263</span>';piano.after(nav)}
 var main=document.querySelector('.main-content');
 if(main&&!document.getElementById('sec-centro')){var sec=document.createElement('div');sec.id='sec-centro';sec.className='section-panel';
  sec.innerHTML='<div class="page-title-row"><div><div class="page-title">Centro <span>contenuti</span></div><div class="page-subtitle">Piano, reel, caroselli, discussioni e lead INFO in una coda. Approvi tu, nessuna pubblicazione automatica.</div></div><button class="btn btn-gold btn-sm" onclick="vaiApriGobbo()">Gobbo immobile</button></div><div id="m263-body"></div>';
  main.appendChild(sec)}
 var origSwitch=window.switchSection;
 if(origSwitch&&!origSwitch.__m263){var sw=function(name){var r=origSwitch.apply(this,arguments);if(name==='centro')setTimeout(render,30);if(name==='videoai')setTimeout(mobileBar,30);setTimeout(fixAll,30);return r};sw.__m263=true;window.switchSection=sw}
 fixAll();mobileBar();render();
 if(/centro/.test(location.hash)&&typeof window.switchSection==='function')window.switchSection('centro');
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',install);else install();
window.M263Stats=stats;window.M263Script=script;
})();
