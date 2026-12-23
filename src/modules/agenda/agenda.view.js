// modules/agenda/agenda.view.js — modulo Agenda & Pipeline (sistema "ap*").
// Estratto (41240-42014): AP_SVG, apSvgColored, apGetDeals, apFmt,
// renderAgendaPipeline, apRenderKpi, apGetWeekDays, apWeekMove, apWeekToday,
// apRenderAgenda, apRenderPipeline, apStampaPipeline, apEditDeal, apSaveDeal, apNuovoEvento,
// apModificaEvento, apNuovoDeal, apMoveDeal, apDelDeal.
//
// apWeekOffset: stato globale condiviso (anche il monolite la scrive a riga ~44982
// per "vai a settimana"). Gestita via window.apWeekOffset per compatibilità.
// Dipendenze esterne (monolite via window): openModal, closeModal, openVisita,
//   saveD, showToast, getNomeAgenzia, getNomeAgente.
import { state } from '../../core/state.js';
const D = new Proxy({}, {
  get(_, p) { return window.D ? window.D[p] : undefined; },
  set(_, p, v) { if (window.D) window.D[p] = v; return true; },
  has(_, p) { return window.D ? (p in window.D) : false; },
});
// Inizializza lo stato globale settimana se non già presente
if (typeof window.apWeekOffset === 'undefined') window.apWeekOffset = 0;

/* window.apWeekOffset gestita via window (vedi header modulo) */

/* ══ SVG LIBRARY — tutte le icone in formato vettoriale puro ══ */
var AP_SVG = {
  /* Pipeline stages */
  userPlus:   '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><line x1="20" y1="8" x2="20" y2="14"/><line x1="23" y1="11" x2="17" y2="11"/></svg>',
  phone:      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07A19.5 19.5 0 0 1 3.07 9.81 19.79 19.79 0 0 1 .19 1.2 2 2 0 0 1 2.18 0h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L6.09 7.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 14z"/></svg>',
  phoneCheck: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 2 16 8 22 8"/><polyline points="16 2 22 8"/><path d="M17 14.5A11 11 0 0 1 2 2h10"/><polyline points="9 11 11 13 15 9"/></svg>',
  calendar:   '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="8" y1="14" x2="8" y2="14"/><line x1="12" y1="14" x2="12" y2="14"/></svg>',
  clipCheck:  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="1" ry="1"/><path d="M9 12l2 2 4-4"/></svg>',
  clock:      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
  award:      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="6"/><path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11"/></svg>',
  xCircle:    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>',
  /* KPI strip */
  calDay:     '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>',
  calWeek:    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="8" y1="14" x2="16" y2="14"/></svg>',
  refresh:    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>',
  euro:       '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10h12M4 14h12"/><path d="M19.5 5a9 9 0 1 0 0 14"/></svg>',
  trophy:     '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="6"/><path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11"/></svg>',
  /* Card icons */
  user:       '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>',
  home:       '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>',
  trash:      '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>',
  arrowRight: '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>',
  /* Agenda event types */
  evAppoint:  '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>',
  evVisit:    '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>',
  evDeadline: '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
  evIncarico: '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="9" y1="13" x2="15" y2="13"/></svg>',
  evBirthday: '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-8a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8"/><path d="M4 16s.5-1 2-1 2.5 2 4 2 2.5-2 4-2 2.5 2 4 2 2-1 2-1"/><line x1="2" y1="21" x2="22" y2="21"/><path d="M7 8v1"/><path d="M12 8v1"/><path d="M17 8v1"/><path d="M7 4l1 4"/><path d="M12 2l1 6"/><path d="M17 4l1 4"/></svg>',
  evOther:    '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>',
  /* Priority */
  prioAlta:   '<svg width="9" height="9" viewBox="0 0 24 24" fill="#DC2626" stroke="none"><circle cx="12" cy="12" r="8"/></svg>',
  prioMedia:  '<svg width="9" height="9" viewBox="0 0 24 24" fill="#D97706" stroke="none"><circle cx="12" cy="12" r="8"/></svg>',
  prioBassa:  '<svg width="9" height="9" viewBox="0 0 24 24" fill="#15803D" stroke="none"><circle cx="12" cy="12" r="8"/></svg>',
  /* Agenda nav */
  chevLeft:   '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>',
  chevRight:  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>',
  plus:       '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>'
};

/* Helper: SVG con colore stroke custom */
function apSvgColored(key, color, size){
  var s=size||14;
  return AP_SVG[key]
    ? AP_SVG[key].replace('width="14"','width="'+s+'"').replace('height="14"','height="'+s+'"')
        .replace('stroke="currentColor"','stroke="'+color+'"')
        .replace('stroke="white"','stroke="'+color+'"')
    : '';
}

/* ══ PIPELINE STAGES — 8 fasi del processo commerciale ══ */
const AP_PIPELINE_STAGES = [
  {
    id:'nuovo-contatto',
    label:'Nuovo Contatto',
    svgKey:'userPlus',
    color:'#475569', bg:'#F8FAFC', border:'#CBD5E1',
    grad:'linear-gradient(135deg,#94A3B8,#64748B)'
  },
  {
    id:'da-contattare',
    label:'Da Contattare',
    svgKey:'phone',
    color:'#0369A1', bg:'#F0F9FF', border:'#BAE6FD',
    grad:'linear-gradient(135deg,#38BDF8,#0284C7)'
  },
  {
    id:'contattato',
    label:'Contattato',
    svgKey:'phoneCheck',
    color:'#1D4ED8', bg:'#EFF6FF', border:'#BFDBFE',
    grad:'linear-gradient(135deg,#60A5FA,#2563EB)'
  },
  {
    id:'appuntamento-fissato',
    label:'Appuntamento Fissato',
    svgKey:'calendar',
    color:'#6D28D9', bg:'#F5F3FF', border:'#C4B5FD',
    grad:'linear-gradient(135deg,#A78BFA,#7C3AED)'
  },
  {
    id:'valutazione-fatta',
    label:'Valutazione Fatta',
    svgKey:'clipCheck',
    color:'#B45309', bg:'#FFFBEB', border:'#FDE68A',
    grad:'linear-gradient(135deg,#FCD34D,#D97706)'
  },
  {
    id:'in-attesa',
    label:'In Attesa',
    svgKey:'clock',
    color:'#C2410C', bg:'#FFF7ED', border:'#FED7AA',
    grad:'linear-gradient(135deg,#FB923C,#EA580C)'
  },
  {
    id:'incarico-preso',
    label:'Incarico Preso',
    svgKey:'award',
    color:'#065F46', bg:'#ECFDF5', border:'#6EE7B7',
    grad:'linear-gradient(135deg,#34D399,#059669)'
  },
  {
    id:'perso',
    label:'Perso',
    svgKey:'xCircle',
    color:'#9F1239', bg:'#FFF1F2', border:'#FECDD3',
    grad:'linear-gradient(135deg,#FB7185,#E11D48)'
  }
];

/* ══ COLORI TIPI EVENTO AGENDA ══ */
const AP_EV_COLORS = {
  appuntamento:{bg:'#EFF6FF',color:'#1D4ED8',dot:'#3B82F6',svgKey:'evAppoint',label:'Appuntamento'},
  visita:       {bg:'#F0FDF4',color:'#15803D',dot:'#22C55E',svgKey:'evVisit',  label:'Visita'},
  scadenza:     {bg:'#FEF2F2',color:'#DC2626',dot:'#EF4444',svgKey:'evDeadline',label:'Scadenza'},
  incarico:     {bg:'#FFF7ED',color:'#C2410C',dot:'#FB923C',svgKey:'evIncarico',label:'Incarico'},
  compleanno:   {bg:'#FDF4FF',color:'#7C3AED',dot:'#A855F7',svgKey:'evBirthday',label:'Compleanno'},
  altro:        {bg:'#F8FAFC',color:'#475569',dot:'#94A3B8',svgKey:'evOther',  label:'Altro'}
};

function apGetDeals(){
  if(!Array.isArray(D.pipelineDeals)) D.pipelineDeals = [];
  return D.pipelineDeals;
}
function apFmt(v){var n=parseFloat(v)||0;if(!n)return '';if(n>=1000000)return '€'+(n/1000000).toFixed(2).replace('.',',')+' M';if(n>=1000)return '€'+(n/1000).toFixed(0)+' K';return '€'+n.toLocaleString('it-IT');}

function renderAgendaPipeline(){
  apRenderKpi();
  apRenderAgenda();
  apRenderPipeline();
}

/* ══ KPI strip — strip di riepilogo rapido nell'hero ══ */
function apRenderKpi(){
  var strip=document.getElementById('ap-kpi-strip');
  if(!strip)return;
  var evts=D.eventi||[];
  var today=new Date(); today.setHours(0,0,0,0);
  var todayS=today.toISOString().slice(0,10);
  var end7=new Date(today); end7.setDate(today.getDate()+7);
  /* [3 set 2026] Eventi su più giorni: un corso o le ferie contano in tutti
     i giorni che coprono, non solo il primo. La regola sta nell'index
     (_evCopreGiorno); se manca si torna al confronto per data esatta. */
  var _copre=function(e,ds){ return (typeof window._evCopreGiorno==='function')
    ? window._evCopreGiorno(e,ds) : ((e.data||'').slice(0,10)===ds); };
  var todayEvts=evts.filter(function(e){return _copre(e,todayS);}).length;
  var week7=evts.filter(function(e){
    for(var _i=0;_i<7;_i++){
      var _d=new Date(today); _d.setDate(today.getDate()+_i);
      var _ds=_d.getFullYear()+'-'+String(_d.getMonth()+1).padStart(2,'0')+'-'+String(_d.getDate()).padStart(2,'0');
      if(_copre(e,_ds)) return true;
    }
    return false;
  }).length;
  var deals=apGetDeals();
  var dealTot=deals.filter(function(d){return d.fase!=='perso';}).length;
  var dealVal=deals.filter(function(d){return d.fase!=='perso';}).reduce(function(s,d){return s+(parseFloat(d.valore)||0);},0);
  var incarichiPresi=deals.filter(function(d){return d.fase==='incarico-preso';}).length;
  /* [8 ott 2026] stile "Statistiche & Analytics": riquadri bianchi con la
     striscia colorata in alto e il numero grande sopra l'etichetta (gx-card) */
  var kpis=[
    {val:todayEvts,                    lbl:'Oggi',              sot:'eventi, scadenze incluse', col:'var(--brand)'},
    {val:week7,                        lbl:'Prossimi 7 giorni', sot:'eventi, scadenze incluse', col:'#0EA5E9'},
    {val:dealTot,                      lbl:'Trattative attive', sot:'perse escluse',           col:'#7C3AED'},
    {val:dealVal>0?apFmt(dealVal):'—', lbl:'Valore pipeline',   sot:'trattative attive',       col:'#D97706'},
    {val:incarichiPresi,               lbl:'Incarichi presi',   sot:'trattative chiuse bene',  col:'#16A34A'}
  ];
  strip.innerHTML=kpis.map(function(k){
    return '<div class="gx-card" style="color:'+k.col+'">'
      +'<div class="et">'+k.lbl+'</div>'
      +'<div class="val" style="color:var(--text)">'+k.val+'</div>'
      +'<div class="sot">'+k.sot+'</div>'
      +'</div>';
  }).join('');
}

/* ══ AGENDA SETTIMANALE ══ */
function apGetWeekDays(){
  var today=new Date();
  var dow=today.getDay();
  var mondayOff=dow===0?-6:1-dow;
  var monday=new Date(today);
  monday.setDate(today.getDate()+mondayOff+(window.apWeekOffset*7));
  monday.setHours(0,0,0,0);
  var days=[];
  for(var i=0;i<7;i++){var d=new Date(monday);d.setDate(monday.getDate()+i);days.push(d);}
  return days;
}
function apWeekMove(dir){window.apWeekOffset+=dir;apRenderAgenda();}
function apWeekToday(){window.apWeekOffset=0;apRenderAgenda();}

function _apIsScadIncarico(e){
  if(!e) return false;
  if(e._type === 'incarico') return true;
  var t = String(e.titolo || '').toLowerCase();
  return String(e.tipo || '').toLowerCase() === 'scadenza'
    && (t.indexOf('scadenza incarico') >= 0 || t.indexOf('scad. incarico') >= 0);
}
function apRenderAgenda(){
  var days=apGetWeekDays();
  var today=new Date(); today.setHours(0,0,0,0);
  var lbl=document.getElementById('ap-week-label');
  if(lbl){
    var opts={day:'numeric',month:'short'};
    var suffix=window.apWeekOffset===0?' (questa settimana)':window.apWeekOffset>0?' (+'+window.apWeekOffset+' sett.)'  :' ('+window.apWeekOffset+' sett.)';
    lbl.textContent=days[0].toLocaleDateString('it-IT',opts)+' — '+days[6].toLocaleDateString('it-IT',opts)+suffix;
  }
  /* Aggiorna icone bottoni navigazione */
  var prevBtn=document.querySelector('[onclick="apWeekMove(-1)"]');
  var nextBtn=document.querySelector('[onclick="apWeekMove(1)"]');
  if(prevBtn)prevBtn.innerHTML=AP_SVG.chevLeft;
  if(nextBtn)nextBtn.innerHTML=AP_SVG.chevRight;

  var grid=document.getElementById('ap-agenda-grid');
  if(!grid)return;
  // Combina eventi + visite (come fa lo scadenzario)
  var evts = (D.eventi||[]).slice();
  (D.visite||[]).forEach(function(v){
    if(!v.data) return;
    var im = D.immobili[parseInt(v.immRef)];
    var cl = D.clienti[parseInt(v.cliRef)];
    var cliNome = cl ? cl.nome : (v.cliente || 'cliente');
    var immDesc = im ? ((im.tipo||'') + (im.comune?' — '+im.comune:'')) : (v.immobile||'');
    evts.push({
      tipo: 'visita',
      titolo: 'Visita · ' + cliNome + (immDesc ? ' — ' + immDesc : ''),
      data: v.data,
      ora: v.ora || '',
      cliente: cliNome,
      _type: 'visita',
      _readOnly: true,
      _visIdx: D.visite.indexOf(v)
    });
  });
  var _visteScadAp = {};
  evts = evts.filter(function(e){
    if(!_apIsScadIncarico(e)) return true;
    var k = [String(e.data||'').slice(0,10), e._immIdx==null?'':e._immIdx,
             String(e.titolo||'').trim().toLowerCase(), String(e.cliente||'').trim().toLowerCase()].join('|');
    if(_visteScadAp[k]) return false;
    _visteScadAp[k] = true;
    return true;
  });
  var GIORNI=['Dom','Lun','Mar','Mer','Gio','Ven','Sab'];
  grid.innerHTML='';

  days.forEach(function(d,idx){
    var isToday=d.getTime()===today.getTime();
    var isWeekend=d.getDay()===0||d.getDay()===6;
    /* Usa data locale (non toISOString che converte in UTC) per evitare sfasamento di +1 giorno */
    var ds=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
    /* [3 set 2026] Coperto anche dai giorni intermedi degli eventi lunghi.
       Restano gli OGGETTI ORIGINALI, non copie: più sotto il doppio clic
       ritrova l'evento con D.eventi.indexOf(evObj), e su una copia
       darebbe -1 aprendo l'evento sbagliato o nessuno. */
    var dayEvts=evts.filter(function(e){
        return (typeof window._evCopreGiorno==='function')
          ? window._evCopreGiorno(e,ds) : ((e.data||'').slice(0,10)===ds);
      })
                    .sort(function(a,b){return (a.ora||'').localeCompare(b.ora||'');});
    var _nScadInc = dayEvts.filter(_apIsScadIncarico).length;
    if(_nScadInc >= 4){
      var _gruppoInserito = false;
      dayEvts = dayEvts.flatMap(function(e){
        if(!_apIsScadIncarico(e)) return [e];
        if(_gruppoInserito) return [];
        _gruppoInserito = true;
        return [{tipo:'scadenza', titolo:_nScadInc+' scadenze incarico', data:ds, ora:'',
                 cliente:'Apri Incarichi per il dettaglio', _type:'gruppo-incarichi', _readOnly:true}];
      });
    }

    var col=document.createElement('div');
    /* [8 ott 2026] pochi colori: oggi appena velato di blu, il resto neutro */
    col.style.cssText='flex:1;min-width:115px;border-right:1px solid var(--border);display:flex;flex-direction:column;'
      +(isToday?'background:color-mix(in srgb,var(--brand) 5%,transparent);':isWeekend?'background:rgba(127,127,127,.03);':'');
    if(idx===days.length-1)col.style.borderRight='none';

    /* Day header */
    var hdr=document.createElement('div');
    hdr.style.cssText='padding:10px 8px 9px;text-align:center;border-bottom:'+(isToday?'2px solid var(--brand)':'1px solid var(--border)')+';position:relative;';
    hdr.innerHTML='<div style="font-size:0.68rem;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:'+(isToday?'var(--brand)':'var(--text3)')+'">'+GIORNI[d.getDay()]+'</div>'
      +'<div style="font-size:1.35rem;font-weight:800;line-height:1.1;margin:4px 0;letter-spacing:-.03em;'+(isToday?'width:34px;height:34px;border-radius:50%;background:var(--brand);color:white;display:flex;align-items:center;justify-content:center;margin:4px auto;':'color:var(--text);')+'">'+d.getDate()+'</div>'
      +'<div style="font-size:0.66rem;color:var(--text3);font-weight:500">'+d.toLocaleDateString('it-IT',{month:'short'})+'</div>';
    if(dayEvts.length>0){
      var badge=document.createElement('div');
      badge.title=dayEvts.length+(dayEvts.length===1?' evento':' eventi');
      badge.style.cssText='position:absolute;top:7px;right:7px;background:var(--bg3,#F1F5F9);color:var(--text2);font-size:0.64rem;font-weight:700;border-radius:20px;padding:1px 7px;';
      badge.textContent=dayEvts.length;
      hdr.appendChild(badge);
    }
    col.appendChild(hdr);

    /* Events body */
    var body=document.createElement('div');
    body.style.cssText='flex:1;padding:6px 5px;display:flex;flex-direction:column;gap:4px;min-height:130px;';

    if(dayEvts.length===0){
      var empty=document.createElement('div');
      empty.style.cssText='flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:5px;padding:14px 0;';
      empty.innerHTML='<div style="opacity:.3">'+apSvgColored('evOther','#94A3B8',16)+'</div>'
        +'<span style="font-size:0.63rem;color:var(--text4);font-style:italic">nessun evento</span>';
      body.appendChild(empty);
    } else {
      dayEvts.forEach(function(ev){
        var tc=AP_EV_COLORS[ev.tipo]||AP_EV_COLORS.altro;
        var card=document.createElement('div');
        /* [8 ott 2026] scheda bianca: il colore del tipo resta solo nella
           striscia a sinistra e nell'icona, il testo è scuro e leggibile */
        card.style.cssText='padding:6px 8px;border-radius:8px;background:var(--bg2);border:1px solid var(--border);border-left:3px solid '+tc.dot+';cursor:pointer;transition:all .12s;';
        card.onmouseenter=function(){this.style.boxShadow='0 2px 8px rgba(0,0,0,.1)';this.style.transform='translateX(1px)';};
        card.onmouseleave=function(){this.style.boxShadow='';this.style.transform='';};
        /* Doppio click → modifica */
        if(ev._type === 'gruppo-incarichi'){
          card.ondblclick=function(e){e.stopPropagation();if(typeof go==='function')go('incarichi');};
        } else if(ev._type === 'visita' && typeof ev._visIdx === 'number'){
          (function(visIdx){card.ondblclick=function(e){e.stopPropagation();if(typeof openVisita==='function')openVisita(visIdx);};})(ev._visIdx);
        } else {
          /* Passo l'INDICE reale in D.eventi (sempre univoco), oltre all'id.
             Così se due eventi hanno lo stesso id (o id mancante) si apre
             comunque quello giusto su cui hai cliccato. */
          (function(evObj){
            var realIdx = D.eventi ? D.eventi.indexOf(evObj) : -1;
            var evId = evObj.id;
            card.ondblclick=function(e){e.stopPropagation();apModificaEvento(evId, realIdx);};
          })(ev);
        }
        card.title=(ev.titolo||'')+(ev.ora?' · '+ev.ora:'')+(ev.cliente?' · '+ev.cliente:'')+'\nDoppio click per modificare';
        var oraHtml=ev.ora?'<div style="font-size:0.66rem;font-weight:700;color:var(--text2);margin-bottom:2px;font-variant-numeric:tabular-nums">'+ev.ora.slice(0,5)+'</div>':'';
        card.innerHTML=oraHtml
          +'<div style="display:flex;align-items:flex-start;gap:5px"><span style="flex-shrink:0;margin-top:2px">'+apSvgColored(tc.svgKey,tc.dot,10)+'</span>'
          +'<span style="font-size:0.74rem;font-weight:600;color:var(--text);line-height:1.3;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+(ev.titolo||'Evento')
          /* [3 set 2026] Contatore "(3/5)" sugli eventi che durano più giorni.
             Aggiunto solo al disegno: il record in archivio non si tocca. */
          +((typeof window._evEtichettaGiorno==='function')?window._evEtichettaGiorno(ev,ds):'')+'</span></div>'
          +(ev.cliente&&ev.cliente!==ev.titolo?'<div style="font-size:0.66rem;color:var(--text3);margin-top:3px;padding-left:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+ev.cliente+'</div>':'');
        card.title=(ev.titolo||'')+(ev.ora?' · '+ev.ora:'')+(ev.cliente?' · '+ev.cliente:'')+(ev.note?'\n'+ev.note:'');
        body.appendChild(card);
      });
    }

    /* Add btn */
    var addBtn=document.createElement('button');
    addBtn.style.cssText='margin:5px 5px 7px;padding:5px 4px;border-radius:7px;border:1.5px dashed var(--border);background:transparent;cursor:pointer;color:var(--text3);font-size:0.7rem;font-family:\'Inter\',sans-serif;font-weight:600;width:calc(100% - 10px);transition:all .12s;display:flex;align-items:center;justify-content:center;gap:4px;';
    addBtn.innerHTML=AP_SVG.plus+'<span>Aggiungi</span>';
    addBtn.onmouseenter=function(){this.style.borderColor='var(--brand)';this.style.color='var(--brand)';this.style.background='color-mix(in srgb,var(--brand) 6%,transparent)';};
    addBtn.onmouseleave=function(){this.style.borderColor='var(--border)';this.style.color='var(--text3)';this.style.background='transparent';};
    (function(date){addBtn.onclick=function(){apNuovoEvento(date);};})(ds);
    body.appendChild(addBtn);
    col.appendChild(body);
    grid.appendChild(col);
  });
}

/* ══ PIPELINE COMMERCIALE ══ */
/* ══ PIPELINE COMMERCIALE — griglia unica allineata ══ */

var AP_COL_W = 88; /* larghezza fissa per ogni colonna-fase (px) */
var _apFiltroFase = '';   /* stato filtro fase — non dipende dal DOM */

function apRenderPipeline(){
  var deals = apGetDeals();
  var board = document.getElementById('ap-pipeline-board');
  var emptyEl = document.getElementById('ap-pipeline-empty');
  if(!board) return;

  /* Ricostruisce sempre le opzioni del select (idempotente) */
  var filterEl = document.getElementById('ap-filter-fase');
  if(filterEl){
    /* Leggi il valore corrente prima di ricostruire */
    var prevVal = filterEl.value || _apFiltroFase;
    filterEl.innerHTML = '<option value="">Tutte le fasi</option>'
      + AP_PIPELINE_STAGES.map(function(s){
          return '<option value="'+s.id+'"'+(s.id===prevVal?' selected':'')+'>'+s.label+'</option>';
        }).join('');
    _apFiltroFase = filterEl.value;
  }
  var filterPrio = (document.getElementById('ap-filter-prio')||{}).value || '';
  var sortBy     = (document.getElementById('ap-sort')||{}).value || 'fase';
  var searchQ    = ((document.getElementById('ap-search')||{}).value || '').toLowerCase().trim();

  /* KPI */
  var statsEl = document.getElementById('ap-pipeline-stats');
  if(statsEl){
    var tot  = deals.filter(function(d){ return d.fase !== 'perso'; }).length;
    var persi= deals.filter(function(d){ return d.fase === 'perso'; }).length;
    var val  = deals.filter(function(d){ return d.fase !== 'perso'; })
                    .reduce(function(s,d){ return s + (parseFloat(d.valore)||0); }, 0);
    statsEl.textContent = tot + ' attivi' +
      (persi ? ' · ' + persi + ' persi' : '') +
      (val > 0 ? '  ·  ' + apFmt(val) : '');
  }

  /* Filtra */
  var filtered = deals.filter(function(d){
    if(_apFiltroFase && d.fase !== _apFiltroFase) return false;
    if(filterPrio && d.priorita !== filterPrio) return false;
    if(searchQ && !(d.titolo||'').toLowerCase().includes(searchQ) &&
       !(d.cliente||'').toLowerCase().includes(searchQ) &&
       !(d.telefono||'').includes(searchQ)) return false;
    return true;
  });

  /* Ordina */
  filtered.sort(function(a,b){
    if(sortBy === 'az')    return (a.titolo||'').localeCompare(b.titolo||'');
    if(sortBy === 'valore')return (parseFloat(b.valore)||0) - (parseFloat(a.valore)||0);
    if(sortBy === 'fase'){
      var ai = AP_PIPELINE_STAGES.findIndex(function(s){ return s.id === a.fase; });
      var bi = AP_PIPELINE_STAGES.findIndex(function(s){ return s.id === b.fase; });
      return ai - bi;
    }
    return (b.data||'').localeCompare(a.data||'');
  });

  /* Empty state */
  if(emptyEl) emptyEl.style.display = filtered.length === 0 ? 'block' : 'none';
  board.innerHTML = '';
  if(filtered.length === 0) return;

  /* ── Calcola larghezza totale griglia ──
     28 (avatar) + 180 (cliente) + 100 (tel) + 80 (valore) + 8×COL_W (fasi) + 70 (azioni) */
  var stagesTotal = AP_PIPELINE_STAGES.length * AP_COL_W;
  var gridCols = '28px 180px 100px 80px ' + AP_PIPELINE_STAGES.map(function(){ return AP_COL_W + 'px'; }).join(' ') + ' 104px';   /* [4 ott 2026] 70→104: c'è anche Metti nel Planning */
  /* [8 ott 2026] a tutta larghezza: le misure sopra restano il MINIMO (sotto
     quello la tabella scorre di lato), lo spazio in più va a cliente e fasi */
  gridCols = '28px minmax(180px,1.6fr) 110px 90px ' + AP_PIPELINE_STAGES.map(function(){ return 'minmax(' + AP_COL_W + 'px,1fr)'; }).join(' ') + ' 104px';
  board.style.minWidth = (28 + 180 + 110 + 90 + stagesTotal + 104) + 'px';

  /* ────────────────────────────────
     RIGA INTESTAZIONE
  ──────────────────────────────── */
  var hdr = document.createElement('div');
  hdr.style.cssText = 'display:grid;grid-template-columns:' + gridCols + ';'
    + 'position:sticky;top:0;z-index:10;'
    + 'background:var(--bg);border-bottom:1px solid var(--border);';   /* [8 ott 2026] intestazione grigia neutra */

  /* Celle fisse */
  ['', 'Cliente', 'Telefono', 'Valore'].forEach(function(lbl, i){
    var cell = document.createElement('div');
    cell.style.cssText = 'padding:8px ' + (i===1?'8px 8px 8px 10px':'8px') + ';'
      + 'font-size:0.66rem;font-weight:700;text-transform:uppercase;letter-spacing:.5px;'
      + 'color:var(--text3);white-space:nowrap;'
      + (i === 0 ? 'display:flex;align-items:center;justify-content:center;' : 'display:flex;align-items:center;');
    cell.textContent = lbl;
    hdr.appendChild(cell);
  });

  /* Una cella per fase */
  AP_PIPELINE_STAGES.forEach(function(stage){
    var cell = document.createElement('div');
    cell.style.cssText = 'display:flex;flex-direction:column;'
      + 'align-items:center;justify-content:flex-end;padding:6px 4px 4px;'
      + 'cursor:pointer;transition:background .12s;border-left:1px solid var(--border);';
    /* [8 ott 2026] al posto del quadratino sfumato, un pallino del colore della fase */
    var ico = document.createElement('div');
    ico.style.cssText = 'width:8px;height:8px;border-radius:50%;background:' + stage.color + ';margin-bottom:5px;flex-shrink:0;';
    cell.appendChild(ico);
    /* Label abbreviata */
    var lbl = document.createElement('div');
    lbl.style.cssText = 'font-size:0.62rem;font-weight:700;color:var(--text2)'
      + ';text-align:center;line-height:1.25;word-break:break-word;max-width:' + (AP_COL_W-8) + 'px;';
    lbl.textContent = stage.label;
    cell.appendChild(lbl);
    /* Filtro cliccabile */
    var fe = document.getElementById('ap-filter-fase');
    (function(sid){
      cell.onclick = function(){
        if(fe){ fe.value = (fe.value === sid ? '' : sid); _apFiltroFase = fe.value; }
        apRenderPipeline();
      };
      var _sel = !!(fe && fe.value === sid);
      cell.onmouseenter = function(){ this.style.background = 'var(--bg3,#F1F5F9)'; };
      cell.onmouseleave = function(){ this.style.background = _sel ? 'var(--bg3,#F1F5F9)' : ''; };
      if(_sel){ cell.style.background = 'var(--bg3,#F1F5F9)'; cell.style.boxShadow = 'inset 0 -2px 0 ' + stage.color; }
    })(stage.id);
    hdr.appendChild(cell);
  });

  /* Cella azioni header vuota */
  var actHdr = document.createElement('div');
  actHdr.style.cssText = 'padding:8px;';
  hdr.appendChild(actHdr);
  board.appendChild(hdr);

  /* ────────────────────────────────
     RIGHE DATI
  ──────────────────────────────── */
  var prioMap = {
    alta : { color:'#DC2626', bg:'#FEF2F2', lbl:'Alta'  },
    media: { color:'#B45309', bg:'#FFFBEB', lbl:'Media' },
    bassa: { color:'#15803D', bg:'#F0FDF4', lbl:'Bassa' }
  };

  filtered.forEach(function(deal, idx){
    var currentStageIdx = AP_PIPELINE_STAGES.findIndex(function(s){ return s.id === deal.fase; });
    if(currentStageIdx < 0) currentStageIdx = 0;
    var currentStage = AP_PIPELINE_STAGES[currentStageIdx] || AP_PIPELINE_STAGES[0];
    var isLost = deal.fase === 'perso';
    var isWon  = deal.fase === 'incarico-preso';
    var pm = prioMap[deal.priorita] || { color:'#64748B', bg:'#F8FAFC', lbl:'' };

    /* ── Colore di riga basato sullo stato ── */
    /* Sfondo tenue della fase corrente + bordo sinistro colorato */
    /* [8 ott 2026] righe bianche e bordi neutri: il colore della fase resta
       nella striscia a sinistra, nel pallino della fase e nella targhetta */
    var rowBg   = 'var(--bg2)';
    var rowBorder = 'var(--border)';
    var rowAccent = isLost ? '#E11D48' : isWon ? '#059669' : currentStage.color;

    var row = document.createElement('div');
    row.style.cssText = 'display:grid;grid-template-columns:' + gridCols + ';'
      + 'border-bottom:1px solid ' + rowBorder + ';'
      + 'background:' + rowBg + ';'
      + 'border-left:3px solid ' + rowAccent + ';'
      + 'transition:background .1s;'
      + (isLost ? 'opacity:.65;' : '');
    row.onmouseenter = function(){ this.style.background = 'var(--bg)'; };
    row.onmouseleave = function(){ this.style.background = rowBg; };

    /* ── Avatar ── */
    var avatarCell = document.createElement('div');
    avatarCell.style.cssText = 'display:flex;align-items:center;justify-content:center;padding:10px 0 10px 10px;';
    var initials = (deal.titolo||'?').charAt(0).toUpperCase();
    avatarCell.innerHTML = '<div style="width:26px;height:26px;border-radius:50%;background:var(--bg3,#F1F5F9)'
      + ';display:flex;align-items:center;justify-content:center;font-size:0.7rem;font-weight:700;color:var(--text2);flex-shrink:0">'
      + initials + '</div>';
    row.appendChild(avatarCell);

    /* ── Cliente info ── */
    var infoCell = document.createElement('div');
    infoCell.style.cssText = 'padding:9px 8px;display:flex;flex-direction:column;justify-content:center;min-width:0;';
    /* Icona vettoriale fase corrente, da inserire nel badge */
    var stageIco = AP_SVG[currentStage.svgKey]
      .replace('width="14"','width="9"').replace('height="14"','height="9"')
      .replace('stroke="currentColor"','stroke="'+currentStage.color+'"');
    var lostIco  = '<svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="#E11D48" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
    var wonIco   = '<svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="#059669" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
    var stateBadgeIco = isLost ? lostIco : (isWon ? wonIco : stageIco);
    var stateBadgeColor = isLost ? '#E11D48' : (isWon ? '#059669' : currentStage.color);
    var stateBadgeBg    = 'transparent';
    var stateBadgeBorder= 'var(--border)';
    var _rit = apRitardoChiamata(deal);
    var _chipChiamate = '';
    if(!isLost && !isWon && (_rit.n > 0 || _rit.viaFollowup)){
      var _col, _bg, _bd, _txt;
      if(_rit.scaduto){ _col='#B91C1C'; _bg='rgba(220,38,38,.10)'; _bd='rgba(220,38,38,.30)'; }
      else if(_rit.gg !== null && _rit.soglia && _rit.gg >= _rit.soglia-2){ _col='#B45309'; _bg='rgba(245,158,11,.12)'; _bd='rgba(245,158,11,.32)'; }
      else { _col='#15803D'; _bg='rgba(21,128,61,.10)'; _bd='rgba(21,128,61,.28)'; }
      _txt = (_rit.n>0 ? (_rit.n+(_rit.n===1?' chiamata':' chiamate')) : 'mai chiamato');
      if(_rit.gg !== null) _txt += ' · ' + (_rit.gg===0 ? 'oggi' : (_rit.gg===1 ? 'ieri' : _rit.gg+' gg fa'));
      /* [30 ago 2026] L'esito dell'ultima chiamata: sapere che hai provato
         tre volte serve poco se non si vede se hai parlato o no. */
      var _ultCh = apChiamateFase(deal);
      _ultCh = _ultCh.length ? _ultCh[_ultCh.length-1] : null;
      if(_ultCh && _ultCh.esito && AP_ESITI_CH[_ultCh.esito]) _txt += ' · ' + AP_ESITI_CH[_ultCh.esito].lbl.toLowerCase();
      if(_rit.viaFollowup && _rit.ggFollowup !== null){
        _txt += _rit.ggFollowup > 0 ? ' · richiamo scaduto' : (_rit.ggFollowup===0 ? ' · richiamo oggi' : '');
      }
      var _tip = apChiamateFase(deal).map(function(c){
        var e = AP_ESITI_CH[c.esito];
        return apFmtData(c.data)+' — '+((e&&e.lbl)||c.esito||'—')+(c.note?(' ('+c.note+')'):'');
      }).join('\n');
      _chipChiamate = '<span title="'+String((_rit.viaFollowup
            ? ('Richiamo fissato al '+apFmtData(deal.dataFollowup))
            : ('Da richiamare ogni '+_rit.soglia+' giorni (priorità '+((deal.priorita)||'media')+')'))
            + (_tip ? ('\n\n'+_tip) : '')).replace(/"/g,'&quot;')
          +'" style="display:inline-flex;align-items:center;gap:4px;font-size:0.59rem;font-weight:800;'
        + 'background:'+_bg+';color:'+_col+';border:1px solid '+_bd+';padding:1px 6px;border-radius:4px;white-space:nowrap">'
        + '<svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 01-2.18 2 19.79 19.79 0 01-8.63-3.07 19.5 19.5 0 01-6-6 19.79 19.79 0 01-3.07-8.67A2 2 0 014.11 2h3a2 2 0 012 1.72c.127.96.361 1.903.7 2.81a2 2 0 01-.45 2.11L8.09 9.91a16 16 0 006 6l1.27-1.27a2 2 0 012.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0122 16.92z"/></svg>'
        + _txt + '</span>';
    }
    infoCell.innerHTML = '<div style="font-size:0.84rem;font-weight:700;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">'
      + (deal.titolo||'—')
      + '</div>'
      + ((deal.comune||deal.zona) ? '<div style="font-size:0.7rem;color:var(--text3);margin-top:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">'
          + [deal.comune, deal.zona].filter(Boolean).join(' · ') + '</div>' : '')
      + '<div style="margin-top:4px;display:flex;align-items:center;gap:4px;flex-wrap:wrap">'
      +   '<span style="display:inline-flex;align-items:center;gap:4px;font-size:0.64rem;font-weight:600;background:'+stateBadgeBg+';color:var(--text2);padding:2px 8px;border-radius:20px;border:1px solid '+stateBadgeBorder+';white-space:nowrap">'
      +     stateBadgeIco
      +     '<span>'+(isLost?'Perso':(isWon?'Vinto':currentStage.label))+'</span>'
      +   '</span>'
      +   (deal.priorita ? '<span style="font-size:0.6rem;font-weight:700;letter-spacing:.3px;text-transform:uppercase;color:' + pm.color + ';border:1px solid currentColor;padding:0 7px;border-radius:20px;line-height:1.6">' + pm.lbl + '</span>' : '')
      /* [30 ago 2026] Targhetta delle chiamate: quante in questa fase e da
         quanto aspetta. Compare solo se c'è qualcosa da dire — un contatto
         appena inserito non ha bisogno di un'etichetta in più. */
      +   _chipChiamate
      + '</div>';
    row.appendChild(infoCell);

    /* ── Telefono ── */
    var telCell = document.createElement('div');
    telCell.style.cssText = 'padding:9px 8px;display:flex;align-items:center;';
    telCell.innerHTML = deal.telefono
      ? '<a href="tel:' + deal.telefono + '" onclick="event.stopPropagation()" style="font-size:0.76rem;color:var(--text2);text-decoration:none;font-weight:600;font-variant-numeric:tabular-nums">' + deal.telefono + '</a>'
      : '<span style="color:var(--text4);font-size:0.72rem">—</span>';
    row.appendChild(telCell);

    /* ── Valore ── */
    var valCell = document.createElement('div');
    valCell.style.cssText = 'padding:9px 8px;display:flex;align-items:center;';
    valCell.innerHTML = deal.valore
      ? '<span style="font-size:0.8rem;font-weight:700;color:var(--text);font-variant-numeric:tabular-nums">' + apFmt(parseFloat(deal.valore)) + '</span>'
      : '<span style="color:var(--text4);font-size:0.72rem">—</span>';
    row.appendChild(valCell);

    /* ── Celle per ogni fase ── */
    AP_PIPELINE_STAGES.forEach(function(stage, si){
      var isCurrent  = stage.id === deal.fase;
      var isPast     = si < currentStageIdx && !isLost;
      var isLostStage= stage.id === 'perso';

      var cell = document.createElement('div');
      cell.style.cssText = 'display:flex;align-items:center;justify-content:center;'
        + 'border-left:1px solid ' + rowBorder + ';cursor:pointer;transition:background .1s;position:relative;';
      cell.title = stage.label + (isCurrent ? ' (attuale)' : ' — imposta questa fase');
      cell.onmouseenter = function(){ this.style.background = 'rgba(127,127,127,.06)'; };
      cell.onmouseleave = function(){ this.style.background = ''; };

      var dotHtml;
      if(isCurrent && isLostStage){
        /* Perso: X rossa grande */
        dotHtml = '<div style="width:28px;height:28px;border-radius:50%;background:#E11D48;'
          + 'display:flex;align-items:center;justify-content:center;">'
          + '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="3" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>'
          + '</div>';
      } else if(isCurrent){
        /* ── FASE ATTUALE: anello esterno + cerchio grande con gradiente ──
           [30 ago 2026] Se in questa fase ci sono chiamate registrate, il
           numero prende il posto dell'icona: è l'informazione che serve
           guardando la colonna, non il simbolo della fase che è già dato
           dalla posizione. Un pallino con "3" dice a colpo d'occhio quante
           volte hai già provato. */
        var _nCh = apChiamateFase(deal, stage.id).length;
        var _dentro = _nCh > 0
          ? '<span style="font-size:0.86rem;font-weight:800;color:white;line-height:1">'+_nCh+'</span>'
          : AP_SVG[stage.svgKey].replace('stroke="currentColor"','stroke="white"');
        /* [8 ott 2026] pallino pieno del colore della fase, senza alone */
        dotHtml = '<div style="width:30px;height:30px;border-radius:50%;background:'+stage.color
          + ';display:flex;align-items:center;justify-content:center;flex-shrink:0;'
          + 'box-shadow:0 0 0 4px '+stage.color+'22;">'
          + _dentro
          + '</div>';
      } else if(isPast){
        /* Completato: check ✓ colorato */
        /* fase già fatta: spunta grigia, così l'occhio va subito alla fase attuale */
        dotHtml = '<div style="width:20px;height:20px;border-radius:50%;background:var(--bg3,#F1F5F9)'
          + ';display:flex;align-items:center;justify-content:center;color:var(--text3)">'
          + '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>'
          + '</div>';
      } else {
        /* Futuro: cerchio tratteggiato */
        dotHtml = '<div style="width:14px;height:14px;border-radius:50%;border:1.5px dashed var(--border2,#CBD5E1);background:transparent;transition:border-color .12s,background .12s" '
          + 'onmouseenter="this.style.borderColor=\''+stage.color+'\';this.style.background=\''+stage.color+'22\'" '
          + 'onmouseleave="this.style.borderColor=\'var(--border2,#CBD5E1)\';this.style.background=\'transparent\'"></div>';
      }
      cell.innerHTML = dotHtml;

      /* Click → cambia fase.
         [30 ago 2026] Se la fase è GIÀ quella, il clic non ha più niente da
         spostare: registra una chiamata (previa conferma). È il gesto che
         facevi già, che ora conta anche i tentativi. */
      (function(sid, corrente){
        cell.onclick = function(e){
          e.stopPropagation();
          if(corrente && sid === AP_FASE_CHIAMATE) apRegistraChiamata(deal.id);
          else if(corrente) return;              /* già in questa fase: niente da fare */
          else apMoveDeal(deal.id, sid);
        };
      })(stage.id, isCurrent);
      if(isCurrent && stage.id === AP_FASE_CHIAMATE){
        var _r0 = apRitardoChiamata(deal);
        cell.title = stage.label + ' (attuale) — clicca per registrare una chiamata'
          + (_r0.n ? ('\n'+_r0.n+' chiamat'+(_r0.n===1?'a':'e')+' in questa fase'
              + (_r0.ultima ? (', ultima il '+apFmtData(_r0.ultima)) : '')) : '\nNessuna chiamata registrata in questa fase')
          + (apChiamateFase(deal).length
              ? ('\n\nDate: '+apChiamateFase(deal).map(function(c){ return apFmtData(c.data); }).join(' · '))
              : '');
      }
      row.appendChild(cell);
    });

    /* ── Azioni ── */
    var actCell = document.createElement('div');
    actCell.style.cssText = 'padding:9px 8px 9px 4px;display:flex;align-items:center;justify-content:flex-end;gap:5px;flex-shrink:0;';
    actCell.innerHTML =
      /* [4 ott 2026] Metti nel Planning: il giorno del richiamo */
      (typeof plAggiungi === 'function' && !isLost && !isWon
        ? '<button onclick="event.stopPropagation();plAggiungi({deal:\'' + deal.id + '\'})" title="Metti nel Planning (giorno del richiamo)" '
          + 'style="width:28px;height:28px;border-radius:7px;border:1.5px solid ' + rowBorder + ';background:var(--bg2);cursor:pointer;display:flex;align-items:center;justify-content:center;color:var(--text3);transition:all .12s" '
          + 'onmouseover="this.style.borderColor=\'#1D4ED8\';this.style.background=\'rgba(37,99,235,.08)\';this.style.color=\'#1D4ED8\'" '
          + 'onmouseout="this.style.borderColor=\'' + rowBorder + '\';this.style.background=\'var(--bg2)\';this.style.color=\'var(--text3)\'">'
          + '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="12" y1="13" x2="12" y2="19"/><line x1="9" y1="16" x2="15" y2="16"/></svg>'
          + '</button>' : '')
      /* [3 nov 2026] Incarico preso: apre il modulo FRIMM già esistente,
         precompilato con i dati del contatto (vedi apPreparaIncaricoDaDeal) */
      + (isWon
        ? '<button onclick="event.stopPropagation();apPreparaIncaricoDaDeal(\'' + deal.id + '\')" title="Compila il modulo di incarico — precompilato con i dati già inseriti" '
          + 'style="width:28px;height:28px;border-radius:7px;border:1.5px solid #6EE7B7;background:rgba(5,150,105,.10);cursor:pointer;display:flex;align-items:center;justify-content:center;color:#059669;transition:all .12s" '
          + 'onmouseover="this.style.background=\'rgba(5,150,105,.18)\';this.style.borderColor=\'#059669\'" '
          + 'onmouseout="this.style.background=\'rgba(5,150,105,.10)\';this.style.borderColor=\'#6EE7B7\'">'
          + '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="9" y1="13" x2="15" y2="13"/></svg>'
          + '</button>' : '')
      /* [8 nov 2026] Kit Acquisizione: da portare all'appuntamento per prendere
         l'incarico — disponibile su ogni contatto, non solo su quelli vinti. */
      + '<button onclick="event.stopPropagation();apGeneraKitDaDeal(\'' + deal.id + '\')" title="Prepara il Kit Acquisizione per questa zona (risultati, analisi di mercato, piano di vendita)" '
      + 'style="width:28px;height:28px;border-radius:7px;border:1.5px solid ' + rowBorder + ';background:var(--bg2);cursor:pointer;display:flex;align-items:center;justify-content:center;color:var(--text3);transition:all .12s" '
      + 'onmouseover="this.style.borderColor=\'#C9A84C\';this.style.background=\'rgba(201,168,76,.1)\';this.style.color=\'#C9A84C\'" '
      + 'onmouseout="this.style.borderColor=\'' + rowBorder + '\';this.style.background=\'var(--bg2)\';this.style.color=\'var(--text3)\'">'
      + '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h11"/></svg>'
      + '</button>'
      + '<button onclick="event.stopPropagation();apEditDeal(\'' + deal.id + '\')" title="Apri scheda" '
      + 'style="width:28px;height:28px;border-radius:7px;border:1.5px solid ' + rowBorder + ';background:var(--bg2);cursor:pointer;display:flex;align-items:center;justify-content:center;color:var(--text3);transition:all .12s" '
      + 'onmouseover="this.style.borderColor=\'#1D4ED8\';this.style.background=\'rgba(37,99,235,.08)\';this.style.color=\'#1D4ED8\'" '
      + 'onmouseout="this.style.borderColor=\'' + rowBorder + '\';this.style.background=\'var(--bg2)\';this.style.color=\'var(--text3)\'">'
      + '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4z"/></svg>'
      + '</button>'
      + '<button onclick="event.stopPropagation();apDelDeal(\'' + deal.id + '\')" title="Elimina" '
      + 'style="width:28px;height:28px;border-radius:7px;border:1.5px solid ' + rowBorder + ';background:var(--bg2);cursor:pointer;display:flex;align-items:center;justify-content:center;color:var(--text3);transition:all .12s" '
      + 'onmouseover="this.style.borderColor=\'#DC2626\';this.style.background=\'rgba(220,38,38,.08)\';this.style.color=\'#DC2626\'" '
      + 'onmouseout="this.style.borderColor=\'' + rowBorder + '\';this.style.background=\'var(--bg2)\';this.style.color=\'var(--text3)\'">'
      + '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 011-1h4a1 1 0 011 1v2"/></svg>'
      + '</button>';
    row.appendChild(actCell);

    board.appendChild(row);
  });
}

/* ══ STAMPA PIPELINE — A4 orizzontale, stesso tabellone a colonne di fase che si vede
   a schermo (apRenderPipeline), ma in bianco e nero per la stampa [27 ott 2026].
   Stessa logica di filtro/ordine di apRenderPipeline (non la richiamo per non
   duplicare il disegno della tabella a schermo) e stesso linguaggio visivo dei
   pallini di avanzamento (attuale/completata/da fare/persa), senza i colori di fase. */
function apStampaPipeline(){
  var deals = apGetDeals();
  var filterPrio = (document.getElementById('ap-filter-prio')||{}).value || '';
  var sortBy     = (document.getElementById('ap-sort')||{}).value || 'fase';
  var searchQ    = ((document.getElementById('ap-search')||{}).value || '').toLowerCase().trim();

  var filtered = deals.filter(function(d){
    if(_apFiltroFase && d.fase !== _apFiltroFase) return false;
    if(filterPrio && d.priorita !== filterPrio) return false;
    if(searchQ && !(d.titolo||'').toLowerCase().includes(searchQ) &&
       !(d.cliente||'').toLowerCase().includes(searchQ) &&
       !(d.telefono||'').includes(searchQ)) return false;
    return true;
  });
  filtered.sort(function(a,b){
    if(sortBy === 'az')    return (a.titolo||'').localeCompare(b.titolo||'');
    if(sortBy === 'valore')return (parseFloat(b.valore)||0) - (parseFloat(a.valore)||0);
    if(sortBy === 'fase'){
      var ai = AP_PIPELINE_STAGES.findIndex(function(s){ return s.id === a.fase; });
      var bi = AP_PIPELINE_STAGES.findIndex(function(s){ return s.id === b.fase; });
      return ai - bi;
    }
    return (b.data||'').localeCompare(a.data||'');
  });

  if(!filtered.length){ showToast('Niente da stampare con questi filtri','','#D97706'); return; }

  var prioLbl = { alta:'Alta', media:'Media', bassa:'Bassa' };
  var tot = filtered.filter(function(d){ return d.fase !== 'perso'; }).length;
  var val = filtered.filter(function(d){ return d.fase !== 'perso'; })
                     .reduce(function(s,d){ return s + (parseFloat(d.valore)||0); }, 0);
  var oggi = new Date();
  var oggiTxt = oggi.toLocaleDateString('it-IT', { day:'2-digit', month:'long', year:'numeric' });

  /* Stesse etichette brevi che compaiono sotto i pallini a schermo, in ordine con AP_PIPELINE_STAGES */
  var STAGE_LBL = { 'nuovo-contatto':'Nuovo', 'da-contattare':'Da contatt.', 'contattato':'Contattato',
    'appuntamento-fissato':'Appuntam.', 'valutazione-fatta':'Valutaz.', 'in-attesa':'In attesa',
    'incarico-preso':'Incarico', 'perso':'Perso' };

  var COLW = { cliente:210, tel:82, valore:68, stage:68 };
  var gridCols = COLW.cliente + 'px ' + COLW.tel + 'px ' + COLW.valore + 'px ' +
    AP_PIPELINE_STAGES.map(function(){ return COLW.stage + 'px'; }).join(' ');

  var headerCells = '<div style="padding:4px 8px;font-size:9px;font-weight:800;text-transform:uppercase;letter-spacing:.5px;color:#6B7280">Cliente</div>'
    + '<div style="padding:4px 6px;font-size:9px;font-weight:800;text-transform:uppercase;letter-spacing:.5px;color:#6B7280">Telefono</div>'
    + '<div style="padding:4px 6px;text-align:right;font-size:9px;font-weight:800;text-transform:uppercase;letter-spacing:.5px;color:#6B7280">Valore</div>'
    + AP_PIPELINE_STAGES.map(function(s){
        return '<div style="padding:4px 2px;text-align:center;font-size:7.5px;font-weight:800;text-transform:uppercase;letter-spacing:.2px;color:#6B7280;border-left:1px solid #E5E7EB;line-height:1.15">' + (STAGE_LBL[s.id]||s.label) + '</div>';
      }).join('');

  /* Ogni riga/intestazione è una sua griglia (stessa tecnica del tabellone a schermo in apRenderPipeline),
     così una riga può andare a capo pagina senza bisogno di una vera <table>. Tutto in grigio/nero: niente
     colori di fase, solo la forma (pieno/assente/tratteggiato) a dire dove è arrivata la trattativa. */
  var righe = filtered.map(function(d){
    var stageIdx = AP_PIPELINE_STAGES.findIndex(function(s){ return s.id === d.fase; });
    if(stageIdx < 0) stageIdx = 0;
    var isLost = d.fase === 'perso';
    var prioTxt = prioLbl[d.priorita] || '';
    var luogo = [d.comune, d.zona].filter(Boolean).join(' · ') || '—';

    var clienteCell = '<div style="padding:6px 8px;border-bottom:1px solid #F1F5F9">'
      + '<div style="display:flex;align-items:baseline;gap:6px;flex-wrap:wrap">'
        + '<span style="font-size:11px;font-weight:700;color:#111827">' + (d.titolo||'—') + '</span>'
        + (prioTxt ? '<span style="font-size:7.5px;font-weight:700;letter-spacing:.3px;text-transform:uppercase;color:#374151;border:1px solid #9CA3AF;border-radius:10px;padding:0 6px">' + prioTxt + '</span>' : '')
      + '</div>'
      + '<div style="font-size:9px;color:#9CA3AF;margin-top:1px">' + luogo + '</div>'
    + '</div>';

    var telCell = '<div style="padding:6px 6px;border-bottom:1px solid #F1F5F9;font-size:10px;color:#374151;white-space:nowrap;display:flex;align-items:center">' + (d.telefono||'—') + '</div>';

    var valCell = '<div style="padding:6px 6px;border-bottom:1px solid #F1F5F9;font-size:10.5px;font-weight:700;color:#111827;text-align:right;white-space:nowrap;display:flex;align-items:center;justify-content:flex-end">' + (apFmt(d.valore)||'—') + '</div>';

    var stageCells = AP_PIPELINE_STAGES.map(function(stage, si){
      var isCurrent = si === stageIdx;
      var isPast    = si < stageIdx && !isLost;
      var dot;
      if(isCurrent && isLost){
        dot = '<div style="width:20px;height:20px;border-radius:50%;background:#1F2937;display:flex;align-items:center;justify-content:center">'
          + '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="3" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>'
        + '</div>';
      } else if(isCurrent){
        dot = '<div style="width:20px;height:20px;border-radius:50%;background:#1F2937"></div>';
      } else if(isPast){
        dot = '<div style="width:15px;height:15px;border-radius:50%;background:#D1D5DB;display:flex;align-items:center;justify-content:center">'
          + '<svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>'
        + '</div>';
      } else {
        dot = '<div style="width:11px;height:11px;border-radius:50%;border:1.3px dashed #D1D5DB;background:transparent"></div>';
      }
      return '<div style="padding:6px 2px;border-bottom:1px solid #F1F5F9;border-left:1px solid #F1F5F9;display:flex;align-items:center;justify-content:center">' + dot + '</div>';
    }).join('');

    return '<div style="display:grid;grid-template-columns:' + gridCols + '">' + clienteCell + telCell + valCell + stageCells + '</div>';
  }).join('');

  var legenda = '<div style="display:flex;gap:16px;align-items:center;font-size:8px;color:#6B7280;margin-top:4px">'
    + '<span style="display:flex;align-items:center;gap:4px"><span style="display:inline-block;width:11px;height:11px;border-radius:50%;background:#1F2937"></span> Fase attuale</span>'
    + '<span style="display:flex;align-items:center;gap:4px"><span style="display:inline-block;width:11px;height:11px;border-radius:50%;background:#D1D5DB"></span> Completata</span>'
    + '<span style="display:flex;align-items:center;gap:4px"><span style="display:inline-block;width:9px;height:9px;border-radius:50%;border:1.3px dashed #D1D5DB"></span> Da fare</span>'
    + '<span style="display:flex;align-items:center;gap:4px"><span style="display:inline-block;width:11px;height:11px;border-radius:50%;background:#1F2937"></span> ✕ Persa</span>'
  + '</div>';

  var html = '<!DOCTYPE html><html lang="it"><head><meta charset="UTF-8"><title>Pipeline commerciale — ' + oggiTxt + '</title>'
    + '<style>'
    + '*{box-sizing:border-box;margin:0;padding:0}'
    + 'body{font-family:"Helvetica Neue",Helvetica,Arial,sans-serif;font-size:12px;color:#111827;background:white}'
    + '@page{size:A4 landscape;margin:10mm 10mm}'
    + '@media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}.no-print{display:none!important}}'
    + '</style></head><body>'
    + '<div style="border-bottom:3px solid #1F2937;padding-bottom:10px;margin-bottom:10px;display:flex;justify-content:space-between;align-items:flex-end">'
      + '<div>'
        + '<div style="font-size:9px;color:#9CA3AF;font-weight:700;text-transform:uppercase;letter-spacing:1px;margin-bottom:3px">' + getNomeAgenzia() + '</div>'
        + '<div style="font-size:18px;font-weight:900;color:#111827">Pipeline commerciale</div>'
      + '</div>'
      + '<div style="text-align:right;font-size:10px;color:#6B7280">'
        + '<div>' + oggiTxt + '</div>'
        + '<div style="margin-top:2px"><strong>' + tot + '</strong> attivi' + (val>0?'  ·  <strong>'+apFmt(val)+'</strong>':'') + '</div>'
      + '</div>'
    + '</div>'
    + '<div style="display:grid;grid-template-columns:' + gridCols + ';border-bottom:2px solid #1F2937;padding-bottom:4px;margin-bottom:2px">' + headerCells + '</div>'
    + righe
    + legenda
    + '<div style="margin-top:10px;padding-top:6px;border-top:1px solid #E5E7EB;display:flex;justify-content:space-between;font-size:8px;color:#9CA3AF">'
      + '<span>' + getNomeAgenzia() + ' — ' + getNomeAgente() + '</span>'
      + '<span>' + oggiTxt + ' — DOCUMENTO RISERVATO</span>'
    + '</div>'
    + '</body></html>';

  var printBar = '<div style="position:fixed;top:0;left:0;right:0;z-index:9999;background:#1F2937;padding:10px 20px;display:flex;align-items:center;justify-content:space-between;box-shadow:0 2px 8px rgba(0,0,0,.3)" class="no-print">'
    + '<div style="display:flex;align-items:center;gap:10px">'
      + '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 01-2-2v-5a2 2 0 012-2h16a2 2 0 012 2v5a2 2 0 01-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>'
      + '<span style="color:white;font-weight:800;font-size:14px">Anteprima Pipeline commerciale</span>'
      + '<span style="color:rgba(255,255,255,.7);font-size:12px">' + filtered.length + (filtered.length===1?' contatto':' contatti') + '</span>'
    + '</div>'
    + '<div style="display:flex;gap:8px">'
      + '<button onclick="window.print()" style="display:inline-flex;align-items:center;gap:6px;padding:8px 20px;background:white;border:none;border-radius:8px;color:#1F2937;font-size:13px;font-weight:800;cursor:pointer;font-family:inherit">'
        + '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 01-2-2v-5a2 2 0 012-2h16a2 2 0 012 2v5a2 2 0 01-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>'
        + 'Stampa'
      + '</button>'
      + '<button onclick="window.close()" style="display:inline-flex;align-items:center;gap:6px;padding:8px 16px;background:rgba(255,255,255,.2);border:1.5px solid rgba(255,255,255,.4);border-radius:8px;color:white;font-size:13px;font-weight:700;cursor:pointer;font-family:inherit">'
        + 'Chiudi'
      + '</button>'
    + '</div>'
  + '</div>'
  + '<style>@media print{.no-print{display:none!important}body{padding-top:0!important}}</style>'
  + '<style>body{padding-top:56px}</style>';

  html = html.replace('<body>', '<body>' + printBar);

  var win = window.open('', '_blank', 'width=960,height=800');
  if(!win){ showToast('Abilita i popup del browser per la stampa','','#D97706'); return; }
  win.document.open();
  win.document.write(html);
  win.document.close();
  win.focus();
}


/* ══ PONTE INCARICO DA UN CONTATTO DELLA PIPELINE ══  [3 nov 2026]
   Quando un contatto arriva a "Incarico Preso" serve compilare il modulo di
   incarico FRIMM già esistente (incarico_frimm.html). Stessa "busta" monouso
   in localStorage del pulsante "Prepara incarico" della scheda immobile (vedi
   PONTE INCARICO in index.html) — qui costruita dai campi che la pipeline ha
   già (nome, telefono, email, comune/zona, tipo immobile, mq, prezzo). Il
   resto (codice fiscale, nascita, dati catastali…) un contatto della pipeline
   non li ha: li scrive Enzo a mano sul modulo, niente di inventato qui. */
function apPreparaIncaricoDaDeal(dealId){
  var deal=apGetDeals().find(function(d){return d.id===dealId;});
  if(!deal){ if(typeof showToast==='function') showToast('Contatto non trovato','','#DC2626'); return; }

  var txt=function(v){ return String(v==null?'':v).trim(); };
  var euro=function(v){
    var n=parseFloat(String(v==null?'':v).replace(/[^\d.,-]/g,'').replace(/\./g,'').replace(',','.'));
    return (isNaN(n)||n<=0) ? '' : Math.round(n).toLocaleString('it-IT');
  };
  var campi={};
  var set=function(k,v){ v=txt(v); if(v!=='') campi[k]=v; };

  set('p1_sig1',      deal.titolo||deal.cliente);
  set('p1_tel1',      deal.telefono);
  set('p1_email1',    deal.email);
  set('p1_comune',    deal.comune);
  set('p1_indirizzo', deal.zona);
  var comp=[];
  if(txt(deal.tipoImm)) comp.push(txt(deal.tipoImm));
  if(txt(deal.mq)) comp.push(txt(deal.mq)+' mq');
  set('p1_composizione', comp.join(' — '));
  var pr=euro(deal.valore); if(pr) campi.p1_prezzo=pr;

  var busta={
    v:1, ts:Date.now(), origine:'pipeline', immUuid:'', cliUuid:'',
    etichetta:(deal.titolo||deal.cliente||'contatto')+(deal.comune?(' — '+deal.comune):''),
    sesso1:'', campi:campi, catasto:[]
  };
  try{ localStorage.setItem('lecase_incarico_v1', JSON.stringify(busta)); }
  catch(e){
    console.warn('[Pipeline] scrittura busta incarico KO:', e);
    if(typeof dlgAlert==='function') dlgAlert('Non sono riuscito a preparare i dati per l\'incarico (memoria del browser piena).','','Incarico');
    else if(typeof showToast==='function') showToast('Non sono riuscito a preparare il modulo','','#DC2626');
    return;
  }
  try{ window.open('incarico_frimm.html', '_blank', 'noopener'); }
  catch(e2){ window.location.href='incarico_frimm.html'; }
}
window.apPreparaIncaricoDaDeal=apPreparaIncaricoDaDeal;

/* Kit Acquisizione [08 nov 2026]: lo porti all'appuntamento per prendere
   l'incarico, quindi serve PRIMA di vincerlo — disponibile su ogni contatto
   della pipeline, non solo su quelli già chiusi. Usa il comune/zona del
   contatto; se mancano li chiede al volo (kaApriKit ha solo bisogno del
   comune per fare l'analisi di mercato). */
function apGeneraKitDaDeal(dealId){
  var deal=apGetDeals().find(function(d){return d.id===dealId;});
  if(!deal){ if(typeof showToast==='function') showToast('Contatto non trovato','','#DC2626'); return; }
  if(typeof kaApriKit!=='function'){ if(typeof showToast==='function') showToast('Kit Acquisizione non disponibile in questa pagina','','#DC2626'); return; }
  var comune=deal.comune;
  if(!comune || !String(comune).trim()){
    comune=window.prompt('Comune della zona per il Kit Acquisizione:', '');
    if(!comune || !comune.trim()) return;
  }
  kaApriKit(comune, deal.zona, deal.titolo||deal.cliente);
}
window.apGeneraKitDaDeal=apGeneraKitDaDeal;

/* ══ SCHEDA CONTATTO — apri modal con tutti i campi ══ */
function apEditDeal(dealId){
  var deals=apGetDeals();
  var deal=deals.find(function(d){return d.id===dealId;});
  if(!deal)return;
  var stage=AP_PIPELINE_STAGES.find(function(s){return s.id===deal.fase;})||AP_PIPELINE_STAGES[0];

  /* Popola select fase */
  var faseEl=document.getElementById('ap-d-fase');
  if(faseEl){
    faseEl.innerHTML=AP_PIPELINE_STAGES.map(function(s){
      return '<option value="'+s.id+'"'+(s.id===deal.fase?' selected':'')+'>'+s.label+'</option>';
    }).join('');
  }

  /* Colora header modal con il gradiente della fase corrente */
  var head=document.getElementById('ap-deal-mhead');
  if(head)head.style.background=stage.grad;
  var stageLbl=document.getElementById('ap-deal-stage-label');
  if(stageLbl)stageLbl.textContent=stage.label;
  var titleEl=document.getElementById('ap-deal-mhead-title');
  if(titleEl)titleEl.textContent=deal.titolo||'Scheda Contatto';

  /* Valori campi */
  var sv=function(id,v){var e=document.getElementById(id);if(e)e.value=v||'';};
  sv('ap-d-id',     deal.id);
  sv('ap-d-titolo', deal.titolo);
  sv('ap-d-telefono',deal.telefono);
  sv('ap-d-email',  deal.email);
  sv('ap-d-modalita',deal.modalita);
  sv('ap-d-fonte',  deal.fonte);
  sv('ap-d-tipo-op',deal.tipoOp);
  sv('ap-d-tipo-imm',deal.tipoImm);
  sv('ap-d-comune', deal.comune);
  sv('ap-d-zona',   deal.zona);
  sv('ap-d-mq',     deal.mq);
  sv('ap-d-valore', deal.valore);
  sv('ap-d-fase',   deal.fase);
  sv('ap-d-priorita',deal.priorita||'media');
  sv('ap-d-data',   deal.dataContatto||deal.data||'');
  sv('ap-d-followup',deal.dataFollowup||'');
  sv('ap-d-note',   deal.note);

  openModal('modal-ap-deal');
  setTimeout(function(){var f=document.getElementById('ap-d-titolo');if(f){f.focus();f.select();}},80);
}

function apSaveDeal(){
  var dealId=document.getElementById('ap-d-id')?document.getElementById('ap-d-id').value:'';
  var deals=apGetDeals();
  var gv=function(id){var e=document.getElementById(id);return e?e.value.trim():'';};
  var titolo=gv('ap-d-titolo');
  if(!titolo){showToast('Inserisci il nome del contatto','','#DC2626');return;}

  var isNew=!dealId;
  var deal=dealId?deals.find(function(d){return d.id===dealId;}):null;
  if(!deal){
    deal={id:'deal_'+Date.now(),data:new Date().toISOString().slice(0,10)};
    deals.push(deal);
  }
  deal.titolo=titolo;
  deal.telefono=gv('ap-d-telefono');
  deal.email=gv('ap-d-email');
  deal.modalita=gv('ap-d-modalita');
  deal.fonte=gv('ap-d-fonte');
  deal.tipoOp=gv('ap-d-tipo-op');
  deal.tipoImm=gv('ap-d-tipo-imm');
  deal.cliente=titolo; /* compat con render card */
  deal.immobile=[gv('ap-d-tipo-imm'),gv('ap-d-comune'),gv('ap-d-zona')].filter(Boolean).join(' · ');
  deal.comune=gv('ap-d-comune');
  deal.zona=gv('ap-d-zona');
  deal.mq=gv('ap-d-mq');
  deal.valore=gv('ap-d-valore');
  deal.fase=gv('ap-d-fase')||AP_PIPELINE_STAGES[0].id;
  deal.priorita=gv('ap-d-priorita')||'media';
  deal.dataContatto=gv('ap-d-data');
  deal.dataFollowup=gv('ap-d-followup');
  deal.note=gv('ap-d-note');

  saveD();
  closeModal('modal-ap-deal');
  apRenderPipeline();
  apRenderKpi();
  showToast(isNew?'Contatto aggiunto':'Contatto aggiornato','','#059669');
}

/* ══ AZIONI ══ */
function apNuovoEvento(preDate){
  var dataDefault=preDate||new Date().toISOString().slice(0,10);
  var titolo=prompt('Titolo evento:','');
  if(!titolo||!titolo.trim())return;
  var ora=prompt('Ora (es. 10:30) — lascia vuoto per tutto il giorno:','09:00');
  var tipo=prompt('Tipo:\n1 = Appuntamento\n2 = Visita\n3 = Scadenza\n4 = Incarico\n5 = Compleanno\n6 = Altro\n\nInserisci numero:','1');
  var tipoMap={'1':'appuntamento','2':'visita','3':'scadenza','4':'incarico','5':'compleanno','6':'altro'};
  var tipoFinal=tipoMap[tipo]||tipo||'appuntamento';
  var cliente=prompt('Cliente collegato (opzionale):','');
  var note=prompt('Note (opzionale):','');
  if(!D.eventi)D.eventi=[];
  D.eventi.push({id:'ev_ap_'+Date.now().toString(36)+Math.random().toString(36).slice(2,8),data:dataDefault,ora:ora||'',titolo:titolo.trim(),tipo:tipoFinal,cliente:cliente||'',note:note||''});
  saveD();
  renderAgendaPipeline();
  showToast('Evento aggiunto','','#15803D');
}

function apModificaEvento(evId, realIdx){
  if(!D.eventi)return;
  /* Identificazione robusta: se ho l'indice reale e punta a un evento con
     l'id atteso, uso quello (sicuro anche con id duplicati). Altrimenti
     ripiego sulla ricerca per id. */
  var ev=null, evIndex=-1;
  if(typeof realIdx==='number' && realIdx>=0 && D.eventi[realIdx] &&
     (D.eventi[realIdx].id===evId || !evId)){
    ev=D.eventi[realIdx]; evIndex=realIdx;
  } else {
    evIndex=D.eventi.findIndex(function(e){return e.id===evId;});
    ev=evIndex>=0?D.eventi[evIndex]:null;
  }
  if(!ev)return;
  var tipoNumMap={appuntamento:'1',visita:'2',scadenza:'3',incarico:'4',compleanno:'5',altro:'6'};
  var titolo=prompt('Titolo evento:',ev.titolo||'');
  if(titolo===null)return;
  if(!titolo.trim()){if(confirm('Eliminare questo evento?')){
    /* elimina per INDICE preciso (non per id, che potrebbe colpire un omonimo) */
    if(evIndex>=0){ D.eventi.splice(evIndex,1); }
    else { D.eventi=D.eventi.filter(function(e){return e!==ev;}); }
    saveD();renderAgendaPipeline();showToast('Evento eliminato','','#D97706');}return;}
  var ora=prompt('Ora (es. 10:30) — vuoto = tutto il giorno:',ev.ora||'');
  if(ora===null)return;
  var tipo=prompt('Tipo:\n1 = Appuntamento\n2 = Visita\n3 = Scadenza\n4 = Incarico\n5 = Compleanno\n6 = Altro\n\nInserisci numero:',tipoNumMap[ev.tipo]||'1');
  if(tipo===null)return;
  var tipoMap={'1':'appuntamento','2':'visita','3':'scadenza','4':'incarico','5':'compleanno','6':'altro'};
  var data=prompt('Data (YYYY-MM-DD):',ev.data||'');
  if(data===null)return;
  var cliente=prompt('Cliente collegato:',ev.cliente||'');
  if(cliente===null)return;
  var note=prompt('Note:',ev.note||'');
  if(note===null)return;
  ev.titolo=titolo.trim();
  ev.ora=ora||'';
  ev.tipo=tipoMap[tipo]||tipo||ev.tipo;
  if(data.trim())ev.data=data.trim();
  ev.cliente=cliente;
  ev.note=note;
  /* ── Sync inverso verso la pratica per evento Rogito ── */
  if(ev._type==='pratica' && typeof ev._pratIdx==='number' && ev.titolo && ev.titolo.indexOf('Rogito')>=0){
    var pratAp = D.pratiche && D.pratiche[ev._pratIdx];
    if(pratAp){
      pratAp.drogito = ev.data;
      pratAp.oraRogito = ev.ora||'';
    }
  }
  saveD();
  renderAgendaPipeline();
  showToast('Evento aggiornato','','#15803D');
}

function apNuovoDeal(fasePreset){
  /* Resetta tutti i campi del modal */
  var faseEl=document.getElementById('ap-d-fase');
  if(faseEl){
    faseEl.innerHTML=AP_PIPELINE_STAGES.map(function(s){
      return '<option value="'+s.id+'"'+(s.id===(fasePreset||AP_PIPELINE_STAGES[0].id)?' selected':'')+'>'+s.label+'</option>';
    }).join('');
  }
  var clearIds=['ap-d-id','ap-d-titolo','ap-d-telefono','ap-d-email','ap-d-fonte','ap-d-tipo-op','ap-d-tipo-imm','ap-d-comune','ap-d-zona','ap-d-mq','ap-d-valore','ap-d-data','ap-d-followup','ap-d-note'];
  clearIds.forEach(function(id){var e=document.getElementById(id);if(e)e.value='';});
  var modalita=document.getElementById('ap-d-modalita');if(modalita)modalita.value='';
  var prio=document.getElementById('ap-d-priorita');if(prio)prio.value='media';
  var dataEl=document.getElementById('ap-d-data');if(dataEl)dataEl.value=new Date().toISOString().slice(0,10);

  var stage=(fasePreset?AP_PIPELINE_STAGES.find(function(s){return s.id===fasePreset;}):null)||AP_PIPELINE_STAGES[0];
  var head=document.getElementById('ap-deal-mhead');if(head)head.style.background=stage.grad;
  var stageLbl=document.getElementById('ap-deal-stage-label');if(stageLbl)stageLbl.textContent=stage.label;
  var titleEl=document.getElementById('ap-deal-mhead-title');if(titleEl)titleEl.textContent='Nuovo Contatto';

  openModal('modal-ap-deal');
  setTimeout(function(){var f=document.getElementById('ap-d-titolo');if(f)f.focus();},80);
}

/* ════════════════════════════════════════════════════════════════════
   [30 ago 2026] QUANTE VOLTE HO CHIAMATO IN QUESTA FASE
   Il problema: quando un contatto resta fermo su "Contattato", il pallino
   dice solo CHE è stato contattato, non QUANTE volte. Un cliente chiamato
   una volta e uno chiamato cinque volte sono indistinguibili, e senza quel
   numero non si capisce chi insistere e chi lasciar perdere.
   Le chiamate si registrano in deal.chiamate, ognuna con la data e la FASE
   in cui è avvenuta: così il conteggio riparte quando il contatto avanza,
   ed è sempre "quante volte l'ho chiamato in questa fase".
   ════════════════════════════════════════════════════════════════════ */
function apChiamateFase(deal, fase){
  var f = fase || (deal && deal.fase);
  var arr = (deal && Array.isArray(deal.chiamate)) ? deal.chiamate : [];
  return arr.filter(function(c){ return c && c.fase === f; });
}
function apGiorniDa(dataIso){
  if(!dataIso) return null;
  var t = new Date(String(dataIso)+'T00:00:00').getTime();
  if(isNaN(t)) return null;
  var oggi = new Date(); oggi.setHours(0,0,0,0);
  return Math.max(0, Math.round((oggi.getTime()-t)/86400000));
}
/* Ogni quanto è troppo: segue la priorità che stai già assegnando.
   Alta 7 giorni, Media 15, Bassa 30. Se hai scritto una data di follow-up
   nella scheda, comanda quella: una data decisa da te vale più di una
   regola generale. */
var AP_ATTESA = { alta:7, media:15, bassa:30 };
function apRitardoChiamata(deal){
  var ch = apChiamateFase(deal);
  var ultima = ch.length ? ch[ch.length-1].data : null;
  var gg = apGiorniDa(ultima);
  if(deal && deal.dataFollowup){
    var ggF = apGiorniDa(deal.dataFollowup);   /* positivo = scaduta */
    if(ggF !== null){
      return { n:ch.length, gg:gg, ultima:ultima, scaduto:(ggF>0), viaFollowup:true,
               soglia:null, ggFollowup:ggF };
    }
  }
  var soglia = AP_ATTESA[(deal&&deal.priorita)||'media'] || 15;
  return { n:ch.length, gg:gg, ultima:ultima,
           scaduto:(gg!==null && gg>soglia), viaFollowup:false, soglia:soglia };
}
function apFmtData(iso){
  var m = String(iso||'').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? (m[3]+'/'+m[2]+'/'+m[1]) : (iso||'');
}
/* Esiti possibili di una telefonata, con etichetta e colore. */
var AP_ESITI_CH = {
  'non-risponde' : { lbl:'Non risponde',   col:'#B45309', bg:'rgba(245,158,11,.12)', bd:'rgba(245,158,11,.32)' },
  'richiamare'   : { lbl:'Da richiamare',  col:'#1D4ED8', bg:'rgba(37,99,235,.10)',  bd:'rgba(37,99,235,.28)'  },
  'positivo'     : { lbl:'Positivo',       col:'#15803D', bg:'rgba(21,128,61,.10)',  bd:'rgba(21,128,61,.28)'  },
  'negativo'     : { lbl:'Negativo',       col:'#B91C1C', bg:'rgba(220,38,38,.10)',  bd:'rgba(220,38,38,.30)'  },
  'numero-errato': { lbl:'Numero errato',  col:'#64748B', bg:'rgba(100,116,139,.10)',bd:'rgba(100,116,139,.28)'}
};
/* La fase in cui ha senso contare le telefonate. Sulle altre il pallino
   continua a fare solo quello che faceva prima: spostare la fase.
   [30 ago 2026] Prima la richiesta compariva su OGNI fase attuale, anche
   dove una chiamata non c'entra niente. */
var AP_FASE_CHIAMATE = 'contattato';

/* Apre la scheda per registrare una telefonata: data, esito, note ed
   eventuale prossimo richiamo. Non basta contare i tentativi — serve sapere
   se hai parlato con qualcuno e com'è andata. */
function apRegistraChiamata(dealId){
  var deals = apGetDeals();
  var deal = deals.find(function(d){ return d.id===dealId; });
  if(!deal) return;
  var sv = function(id,v){ var e=document.getElementById(id); if(e) e.value=v; };
  sv('ap-ch-deal', dealId);
  apAnnullaModificaChiamata();
  sv('ap-ch-data', new Date().toISOString().slice(0,10));
  sv('ap-ch-esito', 'non-risponde');
  sv('ap-ch-note', '');
  sv('ap-ch-followup', deal.dataFollowup || '');
  var t = document.getElementById('ap-ch-titolo');
  if(t) t.textContent = deal.titolo || 'Registra chiamata';

  /* Storico delle chiamate già registrate in questa fase: mostrarlo qui
     evita di registrare due volte la stessa telefonata. */
  var box = document.getElementById('ap-ch-storico');
  if(box){
    var ch = apChiamateFase(deal);
    if(!ch.length){
      box.innerHTML = '<div style="font-size:0.76rem;color:var(--text3);background:var(--bg3);border:1px solid var(--border);border-radius:9px;padding:9px 12px">Nessuna chiamata ancora registrata in questa fase.</div>';
    } else {
      /* [30 ago 2026] Ogni riga porta i pulsanti per correggerla o toglierla.
         Il riferimento è la posizione REALE dentro deal.chiamate, non quella
         nell'elenco filtrato per fase: filtrando, le due non coincidono e si
         finirebbe per modificare la chiamata sbagliata. */
      var tutte = Array.isArray(deal.chiamate) ? deal.chiamate : [];
      var righe = [];
      tutte.forEach(function(c, i){ if(c && c.fase === deal.fase) righe.push({ c:c, i:i }); });
      box.innerHTML = '<div style="font-size:0.7rem;font-weight:800;color:var(--text3);text-transform:uppercase;letter-spacing:.5px;margin-bottom:6px">'
        + ch.length+' chiamat'+(ch.length===1?'a':'e')+' in questa fase</div>'
        + '<div style="max-height:180px;overflow-y:auto;border:1px solid var(--border);border-radius:9px">'
        + righe.slice().reverse().map(function(r){
            var c = r.c;
            var e = AP_ESITI_CH[c.esito] || { lbl:(c.esito||'esito non indicato'), col:'var(--text3)', bg:'var(--bg3)', bd:'var(--border)' };
            return '<div style="display:flex;align-items:center;gap:8px;padding:7px 8px 7px 10px;border-bottom:1px solid var(--border)">'
              + '<span style="font-size:0.74rem;font-weight:700;white-space:nowrap">'+apFmtData(c.data)+'</span>'
              + '<span style="font-size:0.66rem;font-weight:800;color:'+e.col+';background:'+e.bg+';border:1px solid '+e.bd+';border-radius:5px;padding:1px 7px;white-space:nowrap">'+e.lbl+'</span>'
              + (c.note ? '<span style="font-size:0.7rem;color:var(--text3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+String(c.note).replace(/[&<>]/g,'')+'</span>' : '')
              + '<span style="margin-left:auto;display:flex;gap:3px;flex-shrink:0">'
              +   '<button type="button" title="Correggi questa chiamata" onclick="apModificaChiamata(\''+deal.id+'\','+r.i+')" style="width:24px;height:24px;border-radius:6px;border:1px solid var(--border);background:var(--bg2);cursor:pointer;display:flex;align-items:center;justify-content:center;color:var(--text3)">'
              +     '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4z"/></svg></button>'
              +   '<button type="button" title="Elimina questa chiamata" onclick="apEliminaChiamata(\''+deal.id+'\','+r.i+')" style="width:24px;height:24px;border-radius:6px;border:1px solid var(--border);background:var(--bg2);cursor:pointer;display:flex;align-items:center;justify-content:center;color:#B91C1C">'
              +     '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/></svg></button>'
              + '</span>'
              + '</div>';
          }).join('')
        + '</div>';
    }
  }
  openModal('modal-ap-chiamata');
}

/* Torna alla modalità "nuova chiamata": pulisce i campi e rimette
   l'etichetta giusta sul pulsante. */
function apAnnullaModificaChiamata(){
  var sv=function(id,v){ var e=document.getElementById(id); if(e) e.value=v; };
  sv('ap-ch-idx','');
  sv('ap-ch-data', new Date().toISOString().slice(0,10));
  sv('ap-ch-esito','non-risponde');
  sv('ap-ch-note','');
  var av=document.getElementById('ap-ch-modifica'); if(av) av.style.display='none';
  var bt=document.getElementById('ap-ch-salva'); if(bt) bt.textContent='Registra chiamata';
}
/* Carica una chiamata già registrata nei campi, per correggerla. */
function apModificaChiamata(dealId, idx){
  var deal = apGetDeals().find(function(d){ return d.id===dealId; });
  if(!deal || !Array.isArray(deal.chiamate)) return;
  var c = deal.chiamate[idx];
  if(!c){ showToast('Chiamata non trovata','','#D97706'); return; }
  var sv=function(id,v){ var e=document.getElementById(id); if(e) e.value=(v===undefined||v===null)?'':v; };
  sv('ap-ch-idx', String(idx));
  sv('ap-ch-data', c.data||'');
  sv('ap-ch-esito', c.esito||'non-risponde');
  sv('ap-ch-note', c.note||'');
  var av=document.getElementById('ap-ch-modifica');
  if(av){
    av.style.display='flex';
    var t=document.getElementById('ap-ch-modifica-txt');
    if(t) t.textContent='Stai correggendo la chiamata del '+apFmtData(c.data);
  }
  var bt=document.getElementById('ap-ch-salva'); if(bt) bt.textContent='Salva correzione';
}
/* Toglie una chiamata registrata per sbaglio. Chiede conferma: il numero
   che ne esce è quello su cui poi decidi se insistere. */
function apEliminaChiamata(dealId, idx){
  var deal = apGetDeals().find(function(d){ return d.id===dealId; });
  if(!deal || !Array.isArray(deal.chiamate)) return;
  var c = deal.chiamate[idx];
  if(!c) return;
  var e = AP_ESITI_CH[c.esito];
  var msg = 'Eliminare la chiamata del <strong>'+apFmtData(c.data)+'</strong>'
    + (e ? (' con esito "'+e.lbl+'"') : '') + '?'
    + (c.note ? ('<br><br>Nota: '+String(c.note).replace(/[&<>]/g,'')) : '')
    + '<br><br>Il conteggio delle chiamate scende di uno.';
  var _fai = function(){
    deal.chiamate.splice(idx,1);
    saveD();
    apRegistraChiamata(dealId);   /* ridisegna lo storico nella scheda aperta */
    apRenderPipeline();
    showToast('Chiamata eliminata','','#B91C1C');
  };
  if(typeof dlgConfirm==='function') dlgConfirm(msg,'','Elimina chiamata').then(function(ok){ if(ok) _fai(); });
  else if(confirm('Eliminare la chiamata del '+apFmtData(c.data)+'?')) _fai();
}

function apSalvaChiamata(){
  var gv = function(id){ var e=document.getElementById(id); return e ? String(e.value||'').trim() : ''; };
  var dealId = gv('ap-ch-deal');
  var deals = apGetDeals();
  var deal = deals.find(function(d){ return d.id===dealId; });
  if(!deal){ showToast('Contatto non trovato','','#D97706'); return; }
  var data = gv('ap-ch-data') || new Date().toISOString().slice(0,10);
  var esito = gv('ap-ch-esito') || 'non-risponde';
  var note = gv('ap-ch-note');
  var followup = gv('ap-ch-followup');

  /* [30 ago 2026] Se c'è una posizione in modifica si CORREGGE quella riga,
     altrimenti se ne aggiunge una nuova. */
  var idxTxt = gv('ap-ch-idx');
  var inModifica = idxTxt !== '' && !isNaN(parseInt(idxTxt));
  var idx = inModifica ? parseInt(idxTxt) : -1;
  if(inModifica && !(Array.isArray(deal.chiamate) && deal.chiamate[idx])){
    showToast('La chiamata da correggere non esiste più','','#D97706');
    apRegistraChiamata(dealId);
    return;
  }

  /* Stessa data e stesso esito già registrati: quasi sempre è un doppio
     salvataggio, non due telefonate identiche nello stesso giorno.
     In correzione non vale per la riga che si sta modificando. */
  var gia = !inModifica && apChiamateFase(deal).some(function(c){ return c.data===data && c.esito===esito; });
  var _scrivi = function(){
    if(!Array.isArray(deal.chiamate)) deal.chiamate = [];
    if(inModifica){
      deal.chiamate[idx] = { data:data, esito:esito, note:note, fase:deal.chiamate[idx].fase || deal.fase };
    } else {
      deal.chiamate.push({ data:data, esito:esito, note:note, fase:deal.fase });
    }
    if(followup) deal.dataFollowup = followup;
    saveD();
    closeModal('modal-ap-chiamata');
    apRenderPipeline();
    var n = apChiamateFase(deal).length;
    var e = AP_ESITI_CH[esito];
    showToast(inModifica ? ('Chiamata corretta — '+((e&&e.lbl)||esito))
                         : (n+'ª chiamata registrata — '+((e&&e.lbl)||esito)),'','#7C3AED');
  };
  if(gia && typeof dlgConfirm==='function'){
    dlgConfirm('Hai già registrato una chiamata con lo stesso esito il '+apFmtData(data)
      +'.<br><br>Vuoi registrarne un\'altra lo stesso?','','Chiamata già registrata')
      .then(function(ok){ if(ok) _scrivi(); });
  } else _scrivi();
}

function apMoveDeal(dealId,nuovaFase){
  var deals=apGetDeals();
  var deal=deals.find(function(d){return d.id===dealId;});
  if(!deal||!nuovaFase)return;
  deal.fase=nuovaFase;
  saveD();
  apRenderPipeline();
  apRenderKpi();
  var stage=AP_PIPELINE_STAGES.find(function(s){return s.id===nuovaFase;});
  var msg=nuovaFase==='incarico-preso'?'Incarico acquisito: ':nuovaFase==='perso'?'Spostato in Perso: ':'Spostato in ';
  showToast(msg+(nuovaFase==='incarico-preso'||nuovaFase==='perso'?deal.titolo:stage?stage.label:nuovaFase),'',nuovaFase==='perso'?'#9F1239':nuovaFase==='incarico-preso'?'#059669':'#7C3AED');
}

function apDelDeal(dealId){
  if(!confirm('Eliminare questo contatto dalla pipeline?'))return;
  D.pipelineDeals=(D.pipelineDeals||[]).filter(function(d){return d.id!==dealId;});
  saveD();
  apRenderPipeline();
  apRenderKpi();
}


Object.assign(window, { apSvgColored, apGetDeals, apFmt, renderAgendaPipeline, apRenderKpi, apGetWeekDays, apWeekMove, apWeekToday, apRenderAgenda, apRenderPipeline, apStampaPipeline, apEditDeal, apSaveDeal, apNuovoEvento, apModificaEvento, apNuovoDeal, apMoveDeal, apDelDeal,
  apChiamateFase, apGiorniDa, apRitardoChiamata, apRegistraChiamata, apSalvaChiamata, apFmtData,
  apModificaChiamata, apEliminaChiamata, apAnnullaModificaChiamata });
export { renderAgendaPipeline, apRenderAgenda, apRenderPipeline };
