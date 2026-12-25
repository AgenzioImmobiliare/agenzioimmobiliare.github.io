// modules/bilancio/bilancio.view.js — Bilancio Agenzia
// ----------------------------------------------------------------------------
// Estratto dal monolite il 15 set 2026. Prima era uno <script> inline; muoverlo
// qui serve a non far viaggiare 4 MB di index a ogni modifica del bilancio.
//
// DIPENDENZE (dal monolite, via window): D, saveD, aggiornaRecord, fmtEuro,
//   getNomeAgenzia, dlgAlert, dlgConfirm, XLSX, _paCalcola (Provvigioni attese),
//   _f24CatTributo e _f24CatLabel (Tasse e F24), _ceSeguiMenu (navigazione).
//
// NB: in un modulo ES le funzioni NON sono globali. Tutto ciò che viene
// richiamato da un onclick generato in HTML deve stare su window: verificato,
// sono 15 funzioni e sono tutte esposte in fondo alle rispettive sezioni.
// ----------------------------------------------------------------------------

/* ════════════════════════════════════════════════════════════════════════
   CONTO ECONOMICO                                   [14 set 2026 · v2]
   ------------------------------------------------------------------------
   Forma pro-forma adattata a un agente: niente magazzino, quindi al posto
   del "costo della merce venduta" ci sono le SPESE DIRETTE sull'immobile.

     RICAVI  −  COSTI DIRETTI  =  MARGINE LORDO
     MARGINE −  SPESE DI STRUTTURA  =  REDDITO ANTE IMPOSTE
     REDDITO −  IMPOSTE E CONTRIBUTI  =  UTILE NETTO

   TRE VISTE (scelta di Enzo, 14 set): Effettivo / Provvisorio / Confronto.
     EFFETTIVO    solo ciò che è registrato e già maturato (data <= oggi)
     PROVVISORIO  effettivo + pipeline (proposte accettate e in corso)
                  + voci manuali "previsto" e voci/provvigioni registrate
                    con data futura (v252, decisione di Vincenzo)

   CHI È ENZO: collaboratore. Il ricavo è la QUOTA AGENTE, non il totale
   della provvigione (quello è il volume generato per l'agenzia).

   DOPPIO CONTEGGIO: fatture e incassi NF sono generati dalle provvigioni
   (_provUuid, "Auto da Provvigioni"): sono lo stesso euro, qui mai sommati.

   Scrive SOLO D.ceVoci, la collezione delle voci manuali.
   ════════════════════════════════════════════════════════════════════════ */
(function(){
'use strict';

function _ceN(v){
  if(typeof v === 'number') return isFinite(v) ? v : 0;
  if(v === null || v === undefined) return 0;
  var s = String(v).trim().replace(/[€\s]/g,'');
  if(!s) return 0;
  if(s.indexOf(',') >= 0){ s = s.replace(/\./g,'').replace(',','.'); }
  else if(/^-?\d{1,3}(\.\d{3})+$/.test(s)){ s = s.replace(/\./g,''); }
  var n = parseFloat(s);
  return isFinite(n) ? n : 0;
}
function _ceAnno(v){
  var m = String(v||'').match(/^(\d{4})-/);
  if(m) return +m[1];
  m = String(v||'').match(/\/(\d{4})/);
  return m ? +m[1] : null;
}
function _ceArr(n){ return Math.round(n*100)/100; }
function _ceDataISO(v){
  var o = objCeData(v);
  return o ? o.anno + '-' + String(o.mese).padStart(2,'0') + '-' + String(o.giorno).padStart(2,'0') : '';
}
/* v252: una voce/provvigione registrata con data futura non è ancora
   effettiva: resta in Provvisorio finché la data non arriva. */
function _ceFutura(v){ var d = _ceDataISO(v); return !!d && d > _ceOggiISO(); }
/* come _ceAnno ma restituisce anche mese e giorno, per i conti sui giorni */
function objCeData(v){
  var m = String(v||'').match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if(m) return {anno:+m[1], mese:+m[2], giorno:+m[3]};
  m = String(v||'').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if(m) return {anno:+m[3], mese:+m[2], giorno:+m[1]};
  return null;
}
function _ceE(n){
  try{ if(typeof fmtEuro === 'function') return fmtEuro(n); }catch(e){}
  return '€ ' + Number(n||0).toLocaleString('it-IT', {maximumFractionDigits:0});
}
function _ceEsc(s){ return String(s==null?'':s).replace(/[&<>"]/g, function(c){
  return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }

/* Le spese legate a un singolo immobile stanno nei costi diretti; il resto
   è struttura. Chi non rientra in questo elenco finisce in struttura. */
var CE_DIRETTI = /ape|perizia|documenti comune|visura|catastal|ipocatastal|fotografi|planimetri|rilievo|sanatoria|pratica edilizia|consulenza tecnica|rimborso spese/i;
/* [14 ott 2026] Una spesa scritta dal registro prestazioni (Acquisizioni)
   dice da sola dove va: 'struttura' se e' un costo tuo, 'diretti' se e' un
   anticipo da farsi restituire. Il tipo da solo non basta: un servizio
   fotografico pagato da te come costo resterebbe fra gli anticipi. */
function _ceSezioneDi(tipo, rec){
  var forzata = rec && rec.sezioneBil;
  if(forzata === 'struttura' || forzata === 'diretti') return forzata;
  return CE_DIRETTI.test(String(tipo||'')) ? 'diretti' : 'struttura';
}

/* [15 set 2026] RISTRUTTURAZIONE. Il conto economico dice quanto hai
   guadagnato e speso per categoria, per COMPETENZA. Niente saldi, niente
   movimenti: quelli stanno nel documento di cassa, che è un'altra cosa.
   Gli anticipi per il cliente (APE, visure) sono PARTITE DI GIRO — scelta
   di Enzo, 15 set: escono dal conto economico perché non sono né suo
   guadagno né sua spesa; restano visibili nella cassa e fra le partite
   aperte, dove contano davvero. */
/* [15 set 2026] SEZIONI. Le quattro di sistema non si tolgono: sono i
   contenitori dei dati che il bilancio legge da solo (provvigioni, anticipi,
   spese, F24). Enzo può aggiungerne altre, che ospitano solo voci inserite a
   mano e vivono in D.ceSezioni. Ogni sezione dichiara il LATO — entrate o
   uscite — perché da quello dipende come entra nei totali. */
var CE_SEZIONI_FISSE = [
  {id:'ricavi',    nome:'Entrate',              lato:'entrate', fissa:true},
  /* [17 set 2026] esiste solo nella vista del titolare: per l'agenzia le
     quote degli agenti sono il costo principale */
  {id:'agenti',    nome:'Compensi agenti',      lato:'uscite',  fissa:true, soloTitolare:true},
  {id:'diretti',   nome:'Anticipi da recuperare', lato:'uscite', fissa:true},
  {id:'struttura', nome:'Spese di struttura',   lato:'uscite',  fissa:true},
  {id:'imposte',   nome:'Imposte e contributi', lato:'uscite',  fissa:true, dopoRisultato:true}
];
function _ceSezioniUtente(){
  if(!window.D) return [];
  if(!Array.isArray(D.ceSezioni)) D.ceSezioni = [];
  return D.ceSezioni.filter(function(x){ return x && x.id && x.nome; })
    .map(function(x){
      return {id:x.id, nome:x.nome, lato:(x.lato === 'entrate' ? 'entrate' : 'uscite'), fissa:false};
    });
}
/* le nuove entrate vanno dopo le Entrate, le nuove uscite prima delle imposte:
   così il risultato ante imposte resta in fondo dove ci si aspetta */
function _ceSezioni(){
  var u = _ceSezioniUtente(), out = [];
  var tit = (_ceProsEff() === 'titolare');
  CE_SEZIONI_FISSE.forEach(function(f){
    if(f.soloTitolare && !tit) return;
    if(f.id === 'imposte'){
      u.forEach(function(x){ if(x.lato === 'uscite') out.push(x); });
    }
    out.push(f);
    if(f.id === 'ricavi'){
      u.forEach(function(x){ if(x.lato === 'entrate') out.push(x); });
    }
  });
  return out;
}
function _ceSezioniDi(lato){
  return _ceSezioni().filter(function(x){ return x.lato === lato; });
}
function _ceSezioneObj(id){
  var t = _ceSezioni();
  for(var i=0;i<t.length;i++) if(t[i].id === id) return t[i];
  return null;
}
/* compatibilità con il codice che iterava la lista vecchia */
var CE_SEZIONI = CE_SEZIONI_FISSE.map(function(x){ return [x.id, x.nome]; });
function _ceNomeSez(k){
  var o = _ceSezioneObj(k);
  return o ? o.nome : k;
}

/* ── voci manuali: D.ceVoci ────────────────────────────────────────────── */

function _ceVoci(){
  if(!window.D) return [];
  if(!Array.isArray(D.ceVoci)) D.ceVoci = [];
  return D.ceVoci;
}
function _ceVociAnno(anno){
  return _ceVoci().filter(function(v){
    if(!v || v.eliminata) return false;
    /* Retrocompatibilità: le voci vecchie hanno solo anno; quelle nuove
       possono avere data completa e l'anno segue la data. */
    var data = String(v.data || '').slice(0,10);
    var annoVoce = /^\d{4}-\d{2}-\d{2}$/.test(data) ? +data.slice(0,4) : +v.anno;
    return annoVoce === +anno;
  });
}

/* ── COSTI FISSI: D.costiFissi ───────────────────────────── [2 ott 2026]
   Scelta di Enzo: REGOLE, non movimenti. Una voce dice "500 al mese dal
   gennaio 2026, il giorno 5" e ogni mese si ricava da lì: il dato sta in un
   posto solo e non ci sono copie da allineare fra PC e telefono. Un mese può
   avere la sua eccezione in c.mesi['AAAA-MM'] = {importo, stato, dataPag}:
     stato ''        automatico: pagato quando la scadenza è passata
     stato 'si'      pagato (dataPag se indicata, altrimenti la scadenza)
     stato 'no'      non ancora pagato anche se la scadenza è passata
     stato 'saltato' quel mese non c'è
   Categorie: agenzia e business entrano nelle spese di struttura; personali
   restano FUORI dall'utile (scelta di Enzo) e si mostrano a parte.
   Cancellare = eliminata:true + _modificata, come per le altre collezioni. */
var CE_CF_FREQ = {mensile:1, bimestrale:2, trimestrale:3, semestrale:6, annuale:12, unica:0};
var CE_CF_FREQ_NOME = {mensile:'ogni mese', bimestrale:'ogni 2 mesi', trimestrale:'ogni 3 mesi',
                       semestrale:'ogni 6 mesi', annuale:'ogni anno', unica:'una volta sola'};
var CE_CF_CAT = [{id:'agenzia', nome:'Agenzia', col:'#2563EB'}, {id:'business', nome:'Business', col:'#0E7490'},
                 {id:'personali', nome:'Personali', col:'#7C3AED'}];
function _ceCFTutti(){
  if(!window.D) return [];
  if(!Array.isArray(D.costiFissi)) D.costiFissi = [];
  return D.costiFissi;
}
function _ceCF(){ return _ceCFTutti().filter(function(c){ return c && !c.eliminata; }); }
function _ceOggiISO(){ var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0'); }
function _ceYM(a, m){ return a + '-' + String(m).padStart(2, '0'); }
/* le scadenze di una voce in un anno: [{ym, m (0-11), data, imp, pagato, dataPag, stato, eccezione}] */
function _ceCFOccorrenze(c, anno){
  var out = [];
  if(!c) return out;
  var dal = String(c.dal || '').match(/^(\d{4})-(\d{2})/);
  if(!dal) return out;
  var a0 = +dal[1], m0 = +dal[2];
  var al = String(c.al || '').match(/^(\d{4})-(\d{2})/);
  var fine = al ? (+al[1]) * 12 + (+al[2]) : Infinity;
  var passo = CE_CF_FREQ.hasOwnProperty(c.freq) ? CE_CF_FREQ[c.freq] : 1;
  var oggi = _ceOggiISO();
  var gg = Math.min(Math.max(parseInt(c.giorno, 10) || 1, 1), 31);
  var mesi = c.mesi || {};
  for(var m = 1; m <= 12; m++){
    var k = anno * 12 + m, k0 = a0 * 12 + m0;
    if(k < k0 || k > fine) continue;
    if(passo === 0 ? (k !== k0) : ((k - k0) % passo !== 0)) continue;
    var ym = _ceYM(anno, m), ecc = mesi[ym] || null;
    var st = ecc ? String(ecc.stato || '') : '';
    if(st === 'saltato'){ out.push({ym:ym, m:m-1, saltato:true, eccezione:true, imp:0}); continue; }
    var ultimo = new Date(anno, m, 0).getDate();
    var data = ym + '-' + String(Math.min(gg, ultimo)).padStart(2, '0');
    var imp = (ecc && ecc.importo !== undefined && ecc.importo !== '') ? _ceN(ecc.importo) : _ceN(c.importo);
    var pagato = (st === 'si') ? true : (st === 'no' ? false : data <= oggi);
    out.push({ym:ym, m:m-1, data:data, imp:_ceArr(imp), pagato:pagato,
              dataPag:pagato ? ((st === 'si' && ecc.dataPag) ? ecc.dataPag : data) : '',
              stato:st, eccezione:!!ecc});
  }
  return out;
}

/* ── il calcolo ────────────────────────────────────────────────────────── */

function ceCalcola(anno){
  var D = window.D || {};
  var vuota = function(){ return {tot:0, righe:[]}; };
  var _sezTutte = _ceSezioni();
  var _contenitori = function(){
    var o = {};
    _sezTutte.forEach(function(x){ o[x.id] = vuota(); });
    return o;
  };
  var R = {
    anno: anno,
    sezioni: _sezTutte,
    eff: _contenitori(),
    prev: _contenitori(),
    gci: 0, quoteAgente: 0, quoteAgenteCassa: 0, quanteProv: 0,
    percAgente: null, percDaStorico: false,
    daIncassare: 0, daPagare: 0, avvisi: [], controlli: []
  };
  var PRO = _ceProsEff(), AG = (PRO === 'agente') ? _ceAgenteEff() : '';
  R.prospettiva = PRO;
  R.agenteUuid = AG;
  R.agenteNome = '';
  _ceAgentiTutti().forEach(function(a){ if(a.uuid === AG) R.agenteNome = a.nome || ''; });
  R.titPagatoAgenti = 0; R.titDaPagareAgenti = 0;
  /* [17 set 2026] IL DETTAGLIO DI OGNI RIGA DELLA CASSA: serve al segno + nel
     documento Incassi e pagamenti e alla sua stampa analitica. Ogni elenco
     somma esattamente la riga a cui appartiene. */
  var CD = R.cassaDet = {quote:[], clienti:[], altreEntrate:[], trattenute:[],
                         agenti:[], struttura:[], imposte:[]};
  var agg = function(dove, sez, et, imp, nota, det, forza){
    /* forza serve agli anticipi interamente recuperati: a carico restano
       zero, ma la riga deve restare visibile — altrimenti spariscono dal
       prospetto centinaia di euro movimentati e non si capisce più nulla */
    if(!imp && !forza) return;
    R[dove][sez].tot = _ceArr(R[dove][sez].tot + imp);
    R[dove][sez].righe.push({et:et, imp:_ceArr(imp), nota:nota||'', det:det||null, voceId:null});
  };

  /* RICAVI EFFETTIVI — quota agente sulle provvigioni datate nell'anno */
  var prov = Array.isArray(D.provvigioni) ? D.provvigioni : [];
  var quote = 0, quoteCassa = 0, quoteCassaNetta = 0, totali = 0, tratt = 0, trattCassa = 0, n = 0;
  var quotePrev = 0, totaliPrev = 0, trattPrev = 0, nPrev = 0;
  var detQuote = [], detTratt = [], restiTot = 0, detQuotePrev = [], detTrattPrev = [];
  (PRO === 'titolare' ? [] : prov).forEach(function(p){
    if(!p || _ceAnno(p.data) !== anno) return;
    if(!_ceProvDiAgente(p, AG)) return;
    var tot = _ceN(p.totale) || (_ceN(p.quotaA) + _ceN(p.quotaV));
    var lordo = _ceN(p.quotaAgenteLordo) || _ceN(p.quotaAgente);
    var netto = _ceN(p.quotaAgenteNetto);
    /* [15 set 2026] Il riferimento da solo non basta a riconoscere l'affare:
       ci vuole il nome. Acquirente e venditore quando ci sono entrambi. */
    var nomi = [p.acquirente, p.venditore].filter(function(x){ return x && String(x).trim(); }).join(' / ');
    var etich = p.descr || 'provvigione';
    if(nomi) etich = (p.descr ? p.descr + ' · ' : '') + nomi;
    if(_ceFutura(p.data)){
      /* v252: registrata ma non ancora maturata -> solo Provvisorio,
         fuori da Effettivo, cassa e da-incassare finché la data arriva. */
      quotePrev += lordo; totaliPrev += tot; nPrev++;
      if(lordo > 0) detQuotePrev.push({et:etich, imp:_ceArr(lordo), data:p.data,
        nota:'provvigione ' + _ceE(tot) + ' · data futura, solo Provvisorio'});
      if(lordo > netto && netto > 0){
        trattPrev += (lordo - netto);
        detTrattPrev.push({et:etich, imp:_ceArr(lordo - netto), data:p.data, nota:'data futura, solo Provvisorio'});
      }
      if(lordo <= 0) R.avvisi.push('Provvigione senza quota agente: ' + (p.descr || p.acquirente || '?'));
      return;
    }
    quote += lordo; totali += tot; n++;
    /* [15 set 2026] QUANTO TI È DAVVERO ARRIVATO. Prima usavo agtIncassato
       come interruttore: o tutta la quota o niente. Un acconto di 1.000 su
       2.100 spariva del tutto. Il gestionale tiene le righe di pagamento
       all'agente in modAgenteRighe (vedi riga ~30128, _agtRicevuto): uso la
       stessa fonte, così le due schermate non si contraddicono.
       L'abbuono chiude il conto ma NON è denaro ricevuto: resta fuori dalla
       cassa e si segnala a parte. */
    /* [24 set 2026] QUANTO È ARRIVATO SI LEGGE DAI DOCUMENTI.
       Le righe della scheda con destinazione "fattura" dicono solo "questa
       parte la fatturo", non "l'ho incassata": prima il bilancio le contava
       come soldi arrivati (Cardonia e Frigenti: 6.000 contati in più).
       Ora: righe NF = incassate (la scrittura NF nasce già pagata); righe
       fattura = quanto risulta PAGATO sulle fatture agganciate a questa
       provvigione. Se la fattura non si trova, la riga si conta come prima
       ma finisce nei "Dati da controllare". */
    var _INC = _ceIncassoAgente(p);
    var ricevuto = _INC.ricevuto, movimenti = _INC.movimenti, spetta = _INC.spetta;
    var abbuono = _INC.abbuono, resta = _INC.resta;
    _INC.avvisi.forEach(function(m){ R.controlli.push({et:etich, msg:m}); });

    if(lordo > 0){
      /* [15 set 2026] FORMATO A MOVIMENTI, chiesto da Enzo: prima la quota
         maturata, poi ogni acconto ricevuto col segno meno, infine quanto
         resta. NB: le righe in modAgenteRighe sono {mod, imp, dest} e NON
         hanno una data, quindi si può indicare solo la modalità. */
      detQuote.push({et:etich, imp:_ceArr(lordo), data:p.data,
        nota:'provvigione ' + _ceE(tot) + ' · tua quota',
        notaCassa:(resta > 0.009
                ? 'quota maturata, restano ' + _ceE(resta)
                : (abbuono > 0 ? 'saldata, con abbuono di ' + _ceE(abbuono) : 'saldata'))
             + ' · provvigione ' + _ceE(tot)});
      if(lordo > netto && netto > 0){
        detQuote.push({et:'Trattenuta ufficio', imp:_ceArr(netto - lordo), liv:1});
      }
      if(movimenti.length){
        /* le righe si mostrano per quanto valgono davvero: una riga che supera
           il dovuto, mostrata intera, metterebbe due cifre in contrasto nella
           stessa schermata */
        var resi = ricevuto;
        movimenti.forEach(function(r){
          var q = _ceN(r && r.imp);
          if(q <= 0) return;
          var mostra = Math.min(q, resi);
          resi = _ceArr(resi - mostra);
          if(mostra <= 0) return;
          detQuote.push({et:r.et + (mostra < q ? ' (registrato ' + _ceE(q) + ')' : ''),
            imp:_ceArr(-mostra), liv:1});
        });
      } else if(ricevuto > 0){
        detQuote.push({et:'Quota incassata', imp:_ceArr(-ricevuto), liv:1});
      }
      if(abbuono > 0) detQuote.push({et:'Abbuono', imp:_ceArr(-abbuono), liv:1});
      if(resta > 0.009) detQuote.push({et:'Restano da incassare', imp:resta, liv:1, saldo:true});
    }
    /* [24 set 2026] CASSA AL LORDO, scelta di Enzo. Prima in Entrato c'era
       il NETTO ricevuto (quello che l'ufficio bonifica, trattenuta già tolta)
       e in Uscito ANCHE la trattenuta: la stessa somma tolta due volte. Sul
       2026 il saldo risultava 505,48 più basso del vero.
       Ora in Entrato va il LORDO corrispondente a quanto incassato e in
       Uscito la trattenuta su quella parte: Entrato − Uscito = netto
       ricevuto, cioè i soldi davvero arrivati. La trattenuta si ricava come
       differenza (lordo in cassa − netto ricevuto) e non con un secondo
       arrotondamento: così le due righe non possono scostarsi di centesimi. */
    var ricevutoLordo = ricevuto;
    if(netto > 0 && lordo > 0){
      var t1 = lordo - netto;
      tratt += t1;
      detTratt.push({et:etich, imp:_ceArr(t1), data:p.data, nota:''});
      ricevutoLordo = (spetta > 0) ? _ceArr(ricevuto * lordo / spetta) : ricevuto;
      var _tc = _ceArr(ricevutoLordo - ricevuto);
      trattCassa += _tc;
      if(_tc > 0) CD.trattenute.push({et:etich, imp:_tc, data:p.data,
        nota:'trattenuta dall\'ufficio sulla quota incassata'});
    }
    quoteCassa += ricevutoLordo;
    quoteCassaNetta += ricevuto;
    if(ricevuto > 0){
      var _mods = movimenti.map(function(r){ return r && r.mod; })
        .filter(function(x, i, a){ return x && a.indexOf(x) === i; });
      var _notaQ = (_mods.length ? _mods.join(', ') : '') + (ricevuto < spetta ? (_mods.length ? ' · ' : '') + 'acconto' : '');
      if(ricevutoLordo > ricevuto + 0.009)
        _notaQ += (_notaQ ? ' · ' : '') + 'lordo · ricevuti ' + _ceE(ricevuto);
      CD.quote.push({et:etich, imp:ricevutoLordo, data:p.data, nota:_notaQ});
    }
    restiTot += resta;
    if(lordo <= 0) R.avvisi.push('Provvigione senza quota agente: ' + (p.descr || p.acquirente || '?'));
  });
  if(PRO !== 'titolare'){
  R.gci = _ceArr(totali); R.quoteAgente = _ceArr(quote);
  R.quoteAgenteCassa = _ceArr(quoteCassa); R.quanteProv = n;
  /* il netto davvero arrivato, per chi ne avesse bisogno altrove */
  R.quoteAgenteCassaNetta = _ceArr(quoteCassaNetta);
  /* il residuo vero, non lordo meno incassato: fra i due c'è la trattenuta
     ufficio, che non è un credito verso l'agenzia */
  R.daIncassare = _ceArr(restiTot);
  agg('eff', 'ricavi', 'Quote agente su provvigioni', _ceArr(quote), n + ' provvigioni', detQuote);
  agg('eff', 'struttura', 'Trattenute ufficio', _ceArr(tratt), 'sul tuo compenso', detTratt);
  R.quoteAgenteFuture = _ceArr(quotePrev); R.quanteProvFuture = nPrev;
  agg('prev', 'ricavi', 'Quote agente su provvigioni (data futura)', _ceArr(quotePrev),
      nPrev + ' provvigioni registrate con data futura · solo Provvisorio', detQuotePrev);
  agg('prev', 'struttura', 'Trattenute ufficio (data futura)', _ceArr(trattPrev),
      'su provvigioni con data futura · solo Provvisorio', detTrattPrev);

  /* la percentuale che ti spetta, ricavata dai TUOI affari */
  if(totali > 0 && quote > 0){ R.percAgente = _ceArr(quote/totali*100); R.percDaStorico = true; }
  else { R.percAgente = 50; }
  } else {
    /* [17 set 2026] VISTA DEL TITOLARE — scelte di Enzo:
       ricavo = provvigione intera; costo = quota NETTA dell'agente (la
       trattenuta resta all'agenzia, quindi riduce il costo e non compare
       come voce a sé). In cassa: quanto hanno pagato venditore e acquirente,
       e quanto è stato girato agli agenti.
       Limite dei dati: per venditore e acquirente il gestionale sa solo SE
       hanno pagato (modalità compilata), non quando né se in parte. */
    var tTot = 0, tCosto = 0, tN = 0, tInc = 0, tDaInc = 0, tPagAg = 0, tDaPagAg = 0;
    var tTotPrev = 0, tCostoPrev = 0, tNPrev = 0;
    var detRic = [], detCosto = [], detRicPrev = [], detCostoPrev = [];
    prov.forEach(function(p){
      if(!p || _ceAnno(p.data) !== anno) return;
      var tot = _ceN(p.totale) || (_ceN(p.quotaA) + _ceN(p.quotaV));
      var lordo = _ceN(p.quotaAgenteLordo) || _ceN(p.quotaAgente);
      var netto = _ceN(p.quotaAgenteNetto);
      var costo = (netto > 0) ? netto : lordo;
      var nomi = [p.acquirente, p.venditore].filter(function(x){ return x && String(x).trim(); }).join(' / ');
      var etich = p.descr || 'provvigione';
      if(nomi) etich = (p.descr ? p.descr + ' · ' : '') + nomi;
      var ag = null;
      try{ if(typeof window._agenteDi === 'function') ag = window._agenteDi(p); }catch(e){}
      var agNome = (ag && ag.nome) ? ag.nome : '';
      if(_ceFutura(p.data)){
        /* v252: solo Provvisorio finché la data non arriva. */
        tTotPrev += tot; tCostoPrev += costo; tNPrev++;
        if(tot > 0) detRicPrev.push({et:etich, imp:_ceArr(tot), data:p.data,
          nota:(agNome ? 'agente ' + agNome + ' · ' : '') + 'data futura, solo Provvisorio'});
        if(costo > 0) detCostoPrev.push({et:etich, imp:_ceArr(costo), data:p.data,
          nota:(agNome || 'agente') + ' · data futura, solo Provvisorio'});
        if(tot > 0 && lordo <= 0) R.avvisi.push('Provvigione senza quota agente: ' + etich);
        return;
      }
      /* incassato dai clienti */
      var qV = _ceN(p.quotaV), qA = _ceN(p.quotaA);
      var dovCli = (qV + qA > 0) ? (qV + qA) : tot;
      var incCli = (String(p.modV||'').trim() ? qV : 0) + (String(p.modA||'').trim() ? qA : 0);
      if(qV + qA <= 0 && p.agIncassato === true) incCli = tot;
      incCli = _ceArr(Math.min(incCli, dovCli));
      var restaCli = _ceArr(Math.max(0, dovCli - incCli));
      /* girato agli agenti: le stesse righe che la vista agente chiama ricevute */
      var pagato = 0;
      (Array.isArray(p.modAgenteRighe) ? p.modAgenteRighe : []).forEach(function(r){ pagato += _ceN(r && r.imp); });
      if(pagato <= 0 && p.agtIncassato === true) pagato = costo;
      pagato = _ceArr(Math.min(pagato, costo));
      var restaAg = _ceArr(Math.max(0, costo - pagato - _ceN(p.abbuono)));
      tTot += tot; tCosto += costo; tN++;
      if(incCli > 0) CD.clienti.push({et:etich, imp:incCli, data:p.data,
        nota:(restaCli > 0.009 ? 'parziale' : '')});
      if(pagato > 0) CD.agenti.push({et:etich, imp:pagato, data:p.data,
        nota:(agNome || '') + (pagato < costo ? (agNome ? ' · ' : '') + 'acconto' : '')});
      tInc += incCli; tDaInc += restaCli; tPagAg += pagato; tDaPagAg += restaAg;
      if(tot > 0){
        detRic.push({et:etich, imp:_ceArr(tot), data:p.data,
          nota:(agNome ? 'agente ' + agNome : 'nessun agente indicato'),
          notaCassa:(restaCli > 0.009
            ? 'incassati ' + _ceE(incCli) + ', restano ' + _ceE(restaCli)
            : 'incassata dai clienti')});
        if(incCli > 0) detRic.push({et:'Incassato dai clienti', imp:_ceArr(-incCli), liv:1});
        if(restaCli > 0.009) detRic.push({et:'Restano da incassare', imp:restaCli, liv:1, saldo:true});
      }
      if(costo > 0){
        detCosto.push({et:etich, imp:_ceArr(costo), data:p.data,
          nota:(agNome || 'agente') + ((lordo > netto && netto > 0)
            ? ' · netto, la trattenuta di ' + _ceE(_ceArr(lordo - netto)) + ' resta all\'agenzia' : '')});
      }
      if(tot > 0 && lordo <= 0) R.avvisi.push('Provvigione senza quota agente: ' + etich);
    });
    R.gci = _ceArr(tTot); R.quoteAgente = _ceArr(tCosto);
    R.quoteAgenteCassa = _ceArr(tInc); R.quanteProv = tN;
    R.daIncassare = _ceArr(tDaInc);
    R.titPagatoAgenti = _ceArr(tPagAg);
    R.titDaPagareAgenti = _ceArr(tDaPagAg);
    agg('eff', 'ricavi', 'Provvigioni', R.gci, tN + ' provvigioni · importo intero', detRic);
    agg('eff', 'agenti', 'Quote nette degli agenti', R.quoteAgente,
        'quello che spetta agli agenti, trattenute escluse', detCosto);
    R.quoteAgenteFuture = _ceArr(tCostoPrev); R.quanteProvFuture = tNPrev;
    agg('prev', 'ricavi', 'Provvigioni (data futura)', _ceArr(tTotPrev),
        tNPrev + ' provvigioni registrate con data futura · solo Provvisorio', detRicPrev);
    agg('prev', 'agenti', 'Quote nette degli agenti (data futura)', _ceArr(tCostoPrev),
        'su provvigioni con data futura · solo Provvisorio', detCostoPrev);
    /* la parte del volume che va agli agenti: serve a stimare il costo delle
       trattative in corso */
    if(tTot > 0 && tCosto > 0){ R.percAgente = _ceArr(tCosto/tTot*100); R.percDaStorico = true; }
    else { R.percAgente = 50; }
  }

  /* ALTRE ENTRATE E SPESE. Lo stato è etichettato "Incassata" anche sulle
     uscite: lì significa pagata. */
  var ai = Array.isArray(D.altriIncassi) ? D.altriIncassi : [];
  var perTipo = {}, apertePagare = 0, daRecuperare = 0;
  var pagatoSez = {ricavi:0, struttura:0, imposte:0, diretti:0};
  var maturatoSez = {ricavi:0, struttura:0, imposte:0, diretti:0};
  ai.forEach(function(a){
    if(!a || _ceAnno(a.data) !== anno) return;
    /* [14 set 2026] pnSyncF24 copia ogni F24 dentro Altre Entrate/Spese con
       tipo "Tasse / F24" e il marcatore _fonteF24, per mostrarlo in Prima
       Nota. Non è una spesa in più: lo stesso importo arriva già da D.f24.
       Senza questo salto le tasse risultavano contate DUE volte. */
    if(a._fonteF24) return;
    if(!_ceContaPerMe(a, PRO, AG)) return;
    var imp = _ceN(a.importo);
    if(!imp) return;
    var fatta = String(a.stato||'').trim().toLowerCase() === 'incassata';
    if(String(a.direzione||'') === 'uscita'){
      var sez = _ceSezioneDi(a.tipo, a);
      var k = sez + '|' + (a.tipo || 'Senza tipo');
      if(!perTipo[k]) perTipo[k] = {sez:sez, tipo:(a.tipo||'Senza tipo'), tot:0, q:0, det:[],
                                    pagato:0, qPag:0};
      perTipo[k].tot += imp; perTipo[k].q++;
      /* [15 set 2026] Il campo descr è quasi sempre vuoto, quindi il dettaglio
         mostrava lo stesso tipo ripetuto e non si capiva QUALE voce fosse
         pagata. Il cliente è la cosa che le distingue: viene per primo. */
      perTipo[k].det.push({
        et: (a.cliente || a.descr || a.tipo || 'voce'),
        imp:_ceArr(imp), data:a.data,
        nota:(sez === 'diretti'
                ? (fatta ? 'anticipata' : 'anticipata, da recuperare')
                : (fatta ? 'pagata' : 'da pagare'))
             + (a.cliente && a.descr ? ' · ' + a.descr : '')});
      /* la riga del rimborso sotto l'anticipo, col segno meno: così si vede
         che quell'uscita è rientrata invece di doverlo dedurre dal totale */
      if(sez === 'diretti' && fatta){
        perTipo[k].det.push({et:'Rimborsata dal cliente'
          + (a.modPag ? ' — ' + a.modPag : ''), imp:_ceArr(-imp), liv:1});
      }
      maturatoSez[sez] += imp;
      if(fatta){ perTipo[k].pagato += imp; perTipo[k].qPag++; pagatoSez[sez] += imp; }
      if(fatta && sez === 'struttura'){
        CD.struttura.push({et:(a.tipo || 'Spesa') + (a.cliente || a.descr ? ' — ' + (a.cliente || a.descr) : ''),
          imp:_ceArr(imp), data:a.data, nota:a.modPag || ''});
      }
      /* [15 set 2026] Le spese DIRETTE sono anticipi che riaddebiti al
         cliente (scelta di Enzo): quelle ancora aperte non sono soldi da
         pagare, sono soldi da farsi restituire. Le spese di struttura
         invece restano un debito tuo. */
      else if(sez === 'diretti') daRecuperare += imp;
      else apertePagare += imp;
    } else {
      /* [2 ott 2026] il dettaglio con la data serve alla linguetta Mese per mese */
      agg('eff', 'ricavi', a.tipo || 'Altra entrata', imp, a.descr || '',
          [{et:(a.cliente || a.descr || a.tipo || 'entrata'), imp:_ceArr(imp), data:a.data, nota:(a.cliente && a.descr ? a.descr : '')}]);
      maturatoSez.ricavi += imp;
      if(fatta) pagatoSez.ricavi += imp;
      if(fatta) CD.altreEntrate.push({et:(a.tipo || 'Entrata') + (a.cliente || a.descr ? ' — ' + (a.cliente || a.descr) : ''),
        imp:_ceArr(imp), data:a.data, nota:a.modPag || ''});
    }
  });
  Object.keys(perTipo).forEach(function(k){
    var t = perTipo[k];
    /* quante sono già pagate va detto sulla riga: prima il totale mescolava
       pagato e da pagare senza che si vedesse */
    var nota = t.q + (t.q === 1 ? ' voce' : ' voci');
    var importo = _ceArr(t.tot);
    if(t.sez === 'diretti'){
      /* fuori dal conto economico: qui l'importo è quanto hai anticipato in
         tutto, e la nota dice quanto è già rientrato */
      /* anticipo riaddebitato: quello che il cliente ha restituito non è
         più un costo, quindi si sottrae. Resta a carico solo il non
         ancora recuperato. */
      if(t.pagato > 0){
        nota += ' — recuperati ' + _ceE(t.pagato)
          + (t.tot - t.pagato > 0.009 ? ', da recuperare ' + _ceE(_ceArr(t.tot - t.pagato)) : ', tutti rientrati');
      } else {
        nota += ', ancora da recuperare per intero';
      }
    } else {
      if(t.qPag === t.q) nota += (t.q === 1 ? ', pagata' : ', tutte pagate');
      else if(t.qPag > 0) nota += ' — pagate ' + _ceE(t.pagato) + ', da pagare ' + _ceE(_ceArr(t.tot - t.pagato));
      else nota += (t.q === 1 ? ', da pagare' : ', ancora da pagare');
    }
    agg('eff', t.sez, t.tipo, importo, nota, t.det, (t.sez === 'diretti' && t.tot > 0));
    if(t.sez === 'diretti'){
      /* [15 set 2026] Scelta di Enzo: nel conto economico gli anticipi pesano
         SOLO finché non rientrano — sono soldi usciti davvero dalle sue tasche.
         Quando il cliente rimborsa, la riga si azzera e sparisce. Qui si tiene
         da parte la quota ancora aperta e le sole voci non rimborsate; il
         totale pieno resta per il documento di cassa. */
      var ap = _ceArr(t.tot - t.pagato);
      var righeA = R.eff.diretti.righe;
      var ultima = righeA[righeA.length-1];
      if(ultima){
        ultima.impAperto = ap;
        ultima.detAperto = (t.det || []).filter(function(d){
          return d.imp > 0 && String(d.nota||'').indexOf('da recuperare') >= 0;
        });
        ultima.notaAperto = (ap > 0.009)
          ? righeA.length && (t.q - t.qPag) + ((t.q - t.qPag) === 1 ? ' voce ancora aperta' : ' voci ancora aperte')
            + (t.qPag > 0 ? ' su ' + t.q : '')
          : 'tutti rimborsati dai clienti';
      }
    }
  });

  /* IMPOSTE — F24 con scadenza nell'anno */
  var f24 = Array.isArray(D.f24) ? D.f24 : [];
  var tasse = 0, qT = 0, tasseAperte = 0;
  /* [15 set 2026] GLI F24 SCOMPOSTI PER TRIBUTO. Una riga sola "F24" non
     dice dove stanno i soldi: contributi, IRPEF e IVA sono voci diverse su
     cui si decidono cose diverse. Uso la classificazione già presente nel
     modulo Tasse (_catTributo), così le due schermate non possono divergere.
     Un F24 senza righe di dettaglio resta una voce unica sotto "Altro":
     meglio dichiararlo che spalmarlo a caso. */
  var perCat = {};
  var catNome = function(c){
    try{ if(typeof window._f24CatLabel === 'function') return window._f24CatLabel(c); }catch(e){}
    return ({inps:'Contributi INPS', ritenute:'Ritenute', irpef:'IRPEF / Imposte dirette',
             addizionali:'Addizionali', iva:'IVA', imu:'IMU / Tributi locali'})[c] || 'Altro';
  };
  var catDi = function(cod, sez){
    try{ if(typeof window._f24CatTributo === 'function') return window._f24CatTributo(cod, sez); }catch(e){}
    return 'altro';
  };
  f24.forEach(function(f){
    if(!f) return;
    if(!_ceContaPerMe(f, PRO, AG)) return;
    var tot = _ceN(f.totale);
    var righe = Array.isArray(f.righe) ? f.righe : [];
    var sommaRighe = 0;
    righe.forEach(function(r){ sommaRighe += _ceN(r && r.importo); });
    if(tot <= 0) tot = sommaRighe;
    /* v251 rollover: competenza e cassa possono cadere in anni diversi.
       L'Effettivo segue la scadenza, la cassa il pagamento: mai entrambi
       in entrambi gli anni (un F24 scaduto 31/12 e pagato 01/01 era
       contato due volte). */
    var pag = String(f.stato||'') === 'pagato';
    var inCompetenza = ((_ceAnno(f.scadenza) || _ceAnno(f.dataPagamento)) === anno);
    var inCassa = pag && ((_ceAnno(f.dataPagamento) || _ceAnno(f.scadenza)) === anno);
    if(!inCompetenza && !inCassa) return;
    if(inCompetenza){
      tasse += tot; qT++;
      maturatoSez.imposte += tot;
      if(!pag) tasseAperte += tot;
    }
    if(inCassa){
      pagatoSez.imposte += tot;
      CD.imposte.push({et:(f.descrizione || 'F24'), imp:_ceArr(tot),
        data:(f.dataPagamento || f.scadenza), nota:''});
    }
    if(!inCompetenza) return;
    var quando = (f.scadenza || f.dataPagamento);
    var eti = (f.descrizione || 'F24');
    var stato = pag ? 'versato' : 'da versare';

    if(righe.length && sommaRighe > 0){
      righe.forEach(function(r){
        var imp = _ceN(r && r.importo);
        if(imp <= 0) return;
        var c = (r && r.cat) || catDi(r && r.codice, r && r.sezione);
        if(!perCat[c]) perCat[c] = {tot:0, q:0, det:[]};
        perCat[c].tot += imp; perCat[c].q++;
        perCat[c].det.push({et:(r.descrizione || r.codice || eti), imp:_ceArr(imp), data:quando,
          nota: stato + (r.codice ? ' · cod. ' + r.codice : '') + (r.periodo ? ' · ' + r.periodo : '')});
      });
      /* se il saldo dell'F24 non coincide con la somma delle sue righe, la
         differenza va detta invece che persa o spalmata */
      var scarto = _ceArr(tot - sommaRighe);
      if(Math.abs(scarto) > 0.009){
        if(!perCat.altro) perCat.altro = {tot:0, q:0, det:[]};
        perCat.altro.tot += scarto; perCat.altro.q++;
        perCat.altro.det.push({et:eti + ' — differenza fra saldo e righe', imp:scarto,
          data:quando, nota:stato});
        R.controlli.push({et:eti, msg:'il saldo dell\'F24 (' + _ceE(tot)
          + ') non corrisponde alla somma delle sue righe (' + _ceE(sommaRighe) + ')'});
      }
    } else {
      if(!perCat.altro) perCat.altro = {tot:0, q:0, det:[]};
      perCat.altro.tot += tot; perCat.altro.q++;
      perCat.altro.det.push({et:eti, imp:_ceArr(tot), data:quando,
        nota: stato + ' · nessun dettaglio dei tributi'});
    }
  });
  ['inps','ritenute','irpef','addizionali','iva','imu','altro'].forEach(function(c){
    var x = perCat[c];
    if(!x || Math.abs(x.tot) < 0.009) return;
    agg('eff', 'imposte', catNome(c), _ceArr(x.tot),
        x.q + (x.q === 1 ? ' riga' : ' righe'), x.det);
  });
  /* COSTI FISSI [2 ott 2026] — scadenza passata = effettivo, scadenza futura =
     previsto (vista Provvisorio). In cassa contano quelli pagati. I personali
     non toccano l'utile: si raccolgono in R.personali. */
  var _oggiCF = _ceOggiISO();
  R.cfPrevMesi = [0,0,0,0,0,0,0,0,0,0,0,0];
  R.personali = {eff:0, prev:0, pagato:0, mesi:[0,0,0,0,0,0,0,0,0,0,0,0],
                 mesiPrev:[0,0,0,0,0,0,0,0,0,0,0,0], mesiCassa:[0,0,0,0,0,0,0,0,0,0,0,0], voci:0};
  var cfCat = {agenzia:{eff:0, prev:0, det:[], detPrev:[], q:{}}, business:{eff:0, prev:0, det:[], detPrev:[], q:{}}};
  _ceCF().forEach(function(c){
    if(!_ceContaPerMe(c, PRO, AG)) return;
    var occ = _ceCFOccorrenze(c, anno);
    if(!occ.length) return;
    var pers = (c.categoria === 'personali');
    if(pers) R.personali.voci++;
    occ.forEach(function(o){
      if(o.saltato || o.imp <= 0) return;
      var futuro = o.data > _oggiCF;
      if(pers){
        if(futuro){ R.personali.prev += o.imp; R.personali.mesiPrev[o.m] += o.imp; }
        else { R.personali.eff += o.imp; R.personali.mesi[o.m] += o.imp; }
        if(o.pagato){
          var dp = objCeData(o.dataPag);
          R.personali.pagato += o.imp;
          if(dp && dp.anno === anno) R.personali.mesiCassa[dp.mese - 1] += o.imp;
        }
        return;
      }
      var X = cfCat[c.categoria === 'business' ? 'business' : 'agenzia'];
      var nota = (o.pagato ? 'pagato' : 'da pagare') + (o.eccezione ? ' · importo o stato cambiato per questo mese' : '');
      if(futuro){
        X.prev += o.imp; X.detPrev.push({et:c.nome || 'costo fisso', imp:o.imp, data:o.data, nota:'previsto'});
        R.cfPrevMesi[o.m] = _ceArr(R.cfPrevMesi[o.m] + o.imp);
      } else {
        X.eff += o.imp; X.q[c.id || c.nome] = 1;
        X.det.push({et:c.nome || 'costo fisso', imp:o.imp, data:o.data, nota:nota});
        maturatoSez.struttura += o.imp;
        if(!o.pagato) apertePagare += o.imp;
      }
      if(o.pagato){
        pagatoSez.struttura += o.imp;
        CD.struttura.push({et:'Costo fisso — ' + (c.nome || ''), imp:o.imp, data:o.dataPag, nota:(futuro ? 'pagato in anticipo' : '')});
      }
    });
  });
  ['agenzia', 'business'].forEach(function(k){
    var X = cfCat[k], nome = (k === 'business') ? 'Costi fissi Business' : 'Costi fissi Agenzia';
    var nV = Object.keys(X.q).length;
    X.det.sort(function(a, b){ return String(a.data).localeCompare(String(b.data)); });
    if(X.eff > 0) agg('eff', 'struttura', nome, _ceArr(X.eff), nV + (nV === 1 ? ' voce' : ' voci') + ' · scadenze fino a oggi', X.det);
    if(X.prev > 0) agg('prev', 'struttura', nome + ' (prossimi mesi)', _ceArr(X.prev), 'scadenze già note da qui a fine anno', X.detPrev);
  });
  ['eff', 'prev', 'pagato'].forEach(function(k){ R.personali[k] = _ceArr(R.personali[k]); });

  R.daPagare = _ceArr(apertePagare + tasseAperte + R.titDaPagareAgenti);
  R.daRecuperare = _ceArr(daRecuperare);
  /* [15 set 2026] IL DOCUMENTO DI CASSA: quanto è entrato e uscito davvero
     nel periodo. Sta qui e non nel conto economico, che ragiona per
     competenza. Gli anticipi compaiono solo qui: sono partite di giro. */
  R.cassa = {
    quoteRicevute: R.quoteAgenteCassa,
    entrateIncassate: _ceArr(pagatoSez.ricavi),
    incassato: _ceArr(R.quoteAgenteCassa + pagatoSez.ricavi),
    trattenute: _ceArr(trattCassa),
    pagatoStruttura: _ceArr(pagatoSez.struttura),
    pagatoImposte: _ceArr(pagatoSez.imposte),
    anticipati: _ceArr(maturatoSez.diretti),
    recuperati: _ceArr(pagatoSez.diretti),
    pagatoAgenti: R.titPagatoAgenti
  };
  R.cassa.uscito = _ceArr(R.cassa.pagatoStruttura + R.cassa.pagatoImposte + R.cassa.trattenute
                          + R.cassa.pagatoAgenti);
  R.cassa.saldo = _ceArr(R.cassa.incassato - R.cassa.uscito);

  /* VOCI MANUALI — quelle "effettive" già maturate entrano in entrambe
     le viste; "previste" e registrate con data futura (v252) solo nel
     Provvisorio finché la data non arriva. */
  _ceVociAnno(anno).forEach(function(v){
    if(!_ceContaPerMe(v, PRO, AG)) return;
    var imp = _ceN(v.importo);
    if(!imp) return;
    var sez = v.sezione || 'struttura';
    /* [16 set 2026] una voce la cui sezione non esiste più (eliminata su un
       altro dispositivo) faceva fallire tutto il calcolo: va dove la
       metterebbe l'eliminazione della sezione, fra le spese di struttura */
    if(!R.eff[sez]) sez = 'struttura';
    var futura = (v.natura !== 'previsto' && _ceFutura(v.data));
    var dove = (v.natura === 'previsto' || futura) ? 'prev' : 'eff';
    var notaVoce = (v.natura === 'previsto' ? 'voce prevista'
      : (futura ? 'registrata con data futura · solo Provvisorio' : 'voce inserita a mano'));
    agg(dove, sez, v.etichetta || '(senza nome)', imp, notaVoce,
        [{et:(v.etichetta || '(senza nome)'), imp:_ceArr(imp), data:String(v.data || '').slice(0,10),
          nota:notaVoce}]);
    /* l'id resta attaccato alla riga: serve a poterla modificare o eliminare
       direttamente dal prospetto, senza andarla a cercare nel form */
    var arr = R[dove][sez].righe;
    if(arr.length) arr[arr.length-1].voceId = v.id;
    /* [16 set 2026] Negli anticipi il conto economico mostra solo la parte
       ANCORA APERTA (impAperto). Le righe inserite a mano non l'avevano, e
       sparivano dal prospetto come se valessero zero. Una voce a mano non
       sa se il cliente ha rimborsato: resta aperta per intero. */
    if(dove === 'eff' && sez === 'diretti' && arr.length){
      arr[arr.length-1].impAperto = _ceArr(imp);
      arr[arr.length-1].notaAperto = 'voce inserita a mano · da recuperare';
    }
  });

  /* [16 set 2026] VOCI A MANO NEL DOCUMENTO DI CASSA. Scelta di Enzo: una
     voce "già registrata" e già maturata vale come PAGATA (o incassata)
     ed entra fra i movimenti; "previste" e future restano fuori (v252). Le entrate si sommano
     all'entrato, le uscite all'uscito; quelle negli anticipi seguono la
     regola degli anticipi: fuori dall'uscito, dentro gli anticipati e fra
     le partite da recuperare. */
  R.cassa.aMano = {};
  _ceVociAnno(anno).forEach(function(v){
    if(!_ceContaPerMe(v, PRO, AG)) return;
    if(v.natura === 'previsto' || _ceFutura(v.data)) return;
    var imp = _ceN(v.importo);
    if(!imp) return;
    var sez = v.sezione || 'struttura';
    if(!R.eff[sez]) sez = 'struttura';
    if(!R.cassa.aMano[sez]) R.cassa.aMano[sez] = {tot:0, voci:[], det:[]};
    R.cassa.aMano[sez].tot = _ceArr(R.cassa.aMano[sez].tot + imp);
    R.cassa.aMano[sez].voci.push(v.etichetta || '(senza nome)');
    R.cassa.aMano[sez].det.push({et:(v.etichetta || '(senza nome)'), imp:_ceArr(imp), data:String(v.data || '').slice(0,10), nota:'voce inserita a mano'});
  });
  Object.keys(R.cassa.aMano).forEach(function(sez){
    var t = R.cassa.aMano[sez].tot;
    var o = null;
    _sezTutte.forEach(function(x){ if(x.id === sez) o = x; });
    if(sez === 'diretti'){
      R.cassa.anticipati = _ceArr(R.cassa.anticipati + t);
      R.daRecuperare = _ceArr(R.daRecuperare + t);
    } else if(o && o.lato === 'entrate'){
      R.cassa.incassato = _ceArr(R.cassa.incassato + t);
    } else {
      R.cassa.uscito = _ceArr(R.cassa.uscito + t);
    }
  });
  R.cassa.saldo = _ceArr(R.cassa.incassato - R.cassa.uscito);

  /* PIPELINE — proposte accettate e trattative in corso, convertite nella
     tua quota con la percentuale ricavata sopra. Il pipeline dà la
     provvigione INTERA: senza conversione conterei anche la parte
     dell'agenzia come mia. */
  R.pipeline = null;
  /* [15 set 2026] Il pipeline è una fotografia di OGGI: proposte accettate e
     trattative aperte adesso. Sommarlo al conto del 2025 o del 2024 faceva
     comparire un utile provvisorio venuto dal nulla, senza nessuna riga che
     lo spiegasse. Vale solo per l'anno in corso. */
  var _annoOggi = new Date().getFullYear();
  /* [17 set 2026] le trattative non dicono di quale agente sono: con più
     agenti, nella vista del singolo agente non si possono attribuire */
  var _pipeAgentiMisti = (PRO === 'agente' && _ceAgentiTutti().length > 1);
  if(_pipeAgentiMisti && anno === _annoOggi){
    R.avvisi.push('Con più agenti le proposte e le trattative non sono ancora divise per agente: '
      + 'nel provvisorio di questa vista non compaiono (le trovi in quella del titolare)');
  }
  if(anno === _annoOggi && !_pipeAgentiMisti && typeof window._paCalcola === 'function'){
    try{
      var G = window._paCalcola();
      if(G){
        var gia = {};
        prov.forEach(function(p){
          if(!p) return;
          var st = String(p.statoPag||'').trim().toLowerCase();
          if((st === 'incassata' || st === 'parzialmente incassata')
             && p.immRef !== undefined && p.immRef !== null) gia[String(p.immRef)] = true;
        });
        var f = R.percAgente/100;
        /* nella vista del titolare il ricavo è la provvigione intera */
        var fRic = (PRO === 'titolare') ? 1 : f;
        /* [16 set 2026] Le due righe del pipeline non avevano il dettaglio,
           quindi niente segno + e nessun modo di sapere QUALI affari le
           compongono. Ora ogni trattativa diventa una riga del dettaglio,
           già convertita nella tua quota come il totale. */
        var somma = function(arr){
          var t = 0, q = 0, det = [];
          (arr||[]).forEach(function(x){
            if(!x) return;
            if(x.immIdx !== undefined && gia[String(x.immIdx)]) return;
            var val = _ceN(x.valore);
            t += val; q++;
            var pezzi = String(x.nota || '').split(' · ').slice(0, 2).join(' · ');
            det.push({
              et: (x.titolo || 'trattativa') + (x.prop ? ' · ' + x.prop : ''),
              imp: _ceArr(val * fRic),
              nota: (pezzi ? pezzi + ' · ' : '') + 'provvigione intera ' + _ceE(_ceArr(val))
            });
          });
          return {t:_ceArr(t), q:q, det:det};
        };
        var acc = somma(G.accettate), cor = somma(G.inCorso);
        R.pipeline = {accettate:{t:acc.t, q:acc.q}, inCorso:{t:cor.t, q:cor.q}, perc:R.percAgente};
        if(PRO === 'titolare'){
          agg('prev', 'ricavi', 'Proposte accettate', acc.t,
              acc.q + ' in attesa di rogito · provvigione intera', acc.det);
          agg('prev', 'ricavi', 'Trattative in corso', cor.t,
              cor.q + ' proposte aperte · provvigione intera', cor.det);
          agg('prev', 'agenti', 'Quote agenti stimate', _ceArr((acc.t + cor.t)*f),
              'sulle proposte e trattative · ' + R.percAgente + '% del volume, come quest\'anno');
        } else {
        agg('prev', 'ricavi', 'Proposte accettate', _ceArr(acc.t*f),
            acc.q + ' in attesa di rogito · tua quota al ' + R.percAgente + '%', acc.det);
        agg('prev', 'ricavi', 'Trattative in corso', _ceArr(cor.t*f),
            cor.q + ' proposte aperte · tua quota al ' + R.percAgente + '%', cor.det);
        }
      }
    }catch(e){ console.warn('[Bilancio agenzia] pipeline KO:', e); }
  }

  /* totali delle due viste */
  var tot = function(vista){
    var r = {};
    _sezTutte.forEach(function(x){
      var e = R.eff[x.id] ? R.eff[x.id].tot : 0;
      var p = (vista === 'prev' && R.prev[x.id]) ? R.prev[x.id].tot : 0;
      r[x.id] = _ceArr(e + p);
    });
    /* nel conto economico gli anticipi valgono solo per la parte NON ancora
       rimborsata: quella rientrata non è né guadagno né spesa */
    var apertiEff = 0;
    R.eff.diretti.righe.forEach(function(x){ apertiEff += _ceN(x.impAperto); });
    r.diretti = _ceArr(apertiEff + (vista === 'prev' ? R.prev.diretti.tot : 0));

    /* somme per LATO: così una sezione nuova entra nei totali senza che
       nessun conto vada riscritto a mano */
    var entrate = 0, uscite = 0;
    _sezTutte.forEach(function(x){
      if(x.lato === 'entrate') entrate += r[x.id];
      else uscite += r[x.id];
    });
    r.ricavi = _ceArr(entrate);
    r.costi  = _ceArr(uscite);
    /* il risultato ante imposte esclude le sole imposte, che chiudono in fondo */
    r.anteImposte = _ceArr(r.ricavi - (r.costi - r.imposte));
    r.utile = _ceArr(r.anteImposte - r.imposte);
    r.margine = r.anteImposte;
    return r;
  };
  R.totEff  = tot('eff');
  R.totPrev = tot('prev');

  if(!R.quanteProv && !R.quanteProvFuture) R.avvisi.push('Nessuna provvigione datata ' + anno);
  if(!Object.keys(perTipo).length) R.avvisi.push('Nessuna spesa registrata nel ' + anno);
  if(!qT) R.avvisi.push('Nessun F24 con scadenza nel ' + anno);

  /* [15 set 2026] CONTROLLI SUI DATI. Gli avvisi sopra dicono cosa MANCA;
     questi dicono cosa NON TORNA. Sono le anomalie che finora ho trovato per
     caso guardando i numeri: meglio che le veda il gestionale ogni volta. */
  prov.forEach(function(p){
    if(!p || _ceAnno(p.data) !== anno) return;
    if(PRO === 'agente' && !_ceProvDiAgente(p, AG)) return;
    var et = p.descr || p.acquirente || p.venditore || 'provvigione senza descrizione';
    var lo = _ceN(p.quotaAgenteLordo) || _ceN(p.quotaAgente);
    var ne = _ceN(p.quotaAgenteNetto);
    var to = _ceN(p.totale) || (_ceN(p.quotaA) + _ceN(p.quotaV));
    if(to > 0 && lo > to){
      R.controlli.push({et:et, msg:'la tua quota (' + _ceE(lo)
        + ') supera il totale della provvigione (' + _ceE(to) + ')'});
    }
    if(ne > 0 && lo > 0 && ne > lo){
      R.controlli.push({et:et, msg:'la quota netta è maggiore della lorda — trattenuta negativa'});
    }
    if(to > 0 && lo <= 0){
      R.controlli.push({et:et, msg:'provvigione senza quota agente: non entra nel tuo bilancio'});
    }
  });
  (Array.isArray(D.provvigioni) ? D.provvigioni : []).forEach(function(p){
    if(p && !objCeData(p.data)){
      R.controlli.push({et:(p.descr || p.acquirente || 'provvigione'),
        msg:'senza data: non rientra in nessun anno e resta fuori da ogni bilancio'});
    }
  });
  ai.forEach(function(a){
    if(!a || a._fonteF24 || _ceAnno(a.data) !== anno) return;
    if(!_ceContaPerMe(a, PRO, AG)) return;
    if(!a.tipo) R.controlli.push({et:(a.descr || a.cliente || 'voce senza nome'),
      msg:'spesa senza tipo: finisce fra le spese di struttura per esclusione'});
  });
  /* anticipi fermi da troppo: soldi tuoi in mano ad altri */
  var oggiMs = new Date().getTime();
  ai.forEach(function(a){
    if(!a || a._fonteF24 || _ceAnno(a.data) !== anno) return;
    if(!_ceContaPerMe(a, PRO, AG)) return;
    if(String(a.direzione||'') !== 'uscita') return;
    if(_ceSezioneDi(a.tipo, a) !== 'diretti') return;
    if(String(a.stato||'').trim().toLowerCase() === 'incassata') return;
    var d = objCeData(a.data);
    if(!d) return;
    var giorni = Math.floor((oggiMs - new Date(d.anno, d.mese-1, d.giorno).getTime()) / 86400000);
    if(giorni >= 90){
      R.controlli.push({et:(a.cliente || a.descr || a.tipo),
        msg:'anticipo di ' + _ceE(_ceN(a.importo)) + ' non rimborsato da ' + giorni + ' giorni'});
    }
  });
  return R;
}

/* ── pagina ────────────────────────────────────────────────────────────── */

var _ceAnnoSel = new Date().getFullYear();
/* [17 set 2026] PROSPETTIVA. 'agente' è il bilancio di chi lavora a quota
   (ricavo = quota agente); 'titolare' è quello dell'agenzia (ricavo = intera
   provvigione, costo = quota netta degli agenti). Solo admin e manager
   vedono il titolare. */
var _cePros = 'agente';
var _ceAgenteSel = '';      /* uuid dell'agente guardato; vuoto = predefinito */
function _cePuoTitolare(){
  var u = null;
  try{ u = window._currentUser || null; }catch(e){}
  var r = String((u && (u.ruolo || u.role)) || '').toLowerCase();
  return r === 'admin' || r === 'manager';
}
function _ceProsEff(){
  return (_cePros === 'titolare' && _cePuoTitolare()) ? 'titolare' : 'agente';
}
function _ceAgentiTutti(){
  return (window.D && Array.isArray(window.D.agenti))
    ? window.D.agenti.filter(function(a){ return a && a.uuid; }) : [];
}
function _ceAgenteDefault(){
  try{ if(typeof window._spesaAgenteDefault === 'function') return window._spesaAgenteDefault() || ''; }catch(e){}
  return '';
}
function _ceAgenteEff(){
  if(_ceAgenteSel && _cePuoTitolare() && _ceAgentiTutti().some(function(a){ return a.uuid === _ceAgenteSel; })) return _ceAgenteSel;
  return _ceAgenteDefault();
}
/* una spesa, un F24 o una voce a mano entra nel conto guardato? */
function _ceContaPerMe(rec, pro, ag){
  var c = null;
  try{ if(typeof window._spesaDiChi === 'function') c = window._spesaDiChi(rec); }catch(e){}
  if(!c) return pro !== 'titolare';          /* gestionale senza il campo: tutto dell'agente */
  if(pro === 'titolare') return c.tipo === 'agenzia';
  return c.tipo === 'agente' && (!ag || !c.agenteUuid || c.agenteUuid === ag);
}
/* una provvigione appartiene all'agente guardato? Senza agente indicato vale
   la stessa regola delle spese: è dell'agente predefinito */
/* [24 set 2026] QUANTO DI UNA PROVVIGIONE TI È ARRIVATO E QUANTO RESTA.
   Una funzione sola, usata dal Bilancio E da Provvigioni attese
   (window._provIncassoAgente): così le due pagine non possono raccontare
   due storie diverse sullo stesso affare. */
function _ceIncassoAgente(p){
  var avvisi = [];
  var lordo = _ceN(p.quotaAgenteLordo) || _ceN(p.quotaAgente);
  var netto = _ceN(p.quotaAgenteNetto);
    var ricevuto = 0, movimenti = [];
    if(Array.isArray(p.modAgenteRighe) && p.modAgenteRighe.length){
      var _nfTot = 0, _fattTot = 0;
      p.modAgenteRighe.forEach(function(r){
        var q = _ceN(r && r.imp); if(q <= 0) return;
        if(r.dest === 'fatt'){ _fattTot += q; return; }
        _nfTot += q;
        movimenti.push({et:'Incassato' + (r.mod ? ' — ' + r.mod : '') + ' (NF)', imp:q, mod:r.mod||''});
      });
      ricevuto = _nfTot;
      if(_fattTot > 0){
        var FP = _ceFatturePerProv(p.uuid);
        if(FP.trovate){
          /* mai più di quanto la scheda destina alla fattura: se sulla stessa
             provvigione sono agganciate più fatture (lato agenzia e lato
             agente) non si somma due volte lo stesso denaro */
          var _daFatt = Math.min(FP.pagato, _fattTot);
          ricevuto += _daFatt;
          FP.righe.forEach(function(x){ if(x.imp > 0) movimenti.push(x); });
          if(FP.nonAttribuito > 0.009) avvisi.push('sulla fattura ' + FP.numeriNonAttr.join(', ') + ' ci sono pagamenti per ' + _ceE(FP.nonAttribuito)
              + ' non attribuiti a nessuna voce: apri la fattura e indica "va su"');
        } else {
          ricevuto += _fattTot;
          movimenti.push({et:'Fattura non trovata — contata come incassata', imp:_fattTot, mod:''});
          avvisi.push('la scheda destina ' + _ceE(_fattTot) + ' a una fattura che non risulta agganciata: '
              + 'contati come incassati finché non la ritrovi o non registri il pagamento');
        }
      }
    }
    /* [15 set 2026] QUELLO CHE TI SPETTA È IL NETTO, non il lordo.
       Sul lordo comparivano "restano 52,50" su provvigioni saldate: erano le
       trattenute ufficio, già contate fra le spese di struttura. Contarle
       anche come credito le faceva pesare due volte. Stessa scelta del
       gestionale, che alla riga ~30127 usa quotaAgenteNetto come _agtSpetta. */
    var spetta = (netto > 0) ? netto : lordo;
    if(ricevuto <= 0 && p.agtIncassato === true) ricevuto = spetta;
    if(ricevuto > spetta){
      /* [15 set 2026] È il caso del Ref.0007: quota agente 600 e un pagamento
         registrato da 1.500, cioè l'intera provvigione finita nel campo
         sbagliato. Il calcolo si protegge limitando, ma il dato resta storto
         e va corretto nella scheda: meglio dirlo che nasconderlo. */
      avvisi.push('pagamento agente registrato di ' + _ceE(ricevuto) + ' a fronte di una quota di '
             + _ceE(spetta) + ' — controlla il campo pagamenti nella scheda provvigione');
      ricevuto = spetta;
    }
    ricevuto = _ceArr(ricevuto);
    var abbuono = _ceN(p.abbuono);
    var resta = _ceArr(Math.max(0, spetta - ricevuto - abbuono));
  return {spetta:spetta, ricevuto:ricevuto, movimenti:movimenti, abbuono:abbuono,
          resta:resta, avvisi:avvisi,
          /* le righe della scheda ci sono: il conto viene dai documenti */
          daDocumenti:(Array.isArray(p.modAgenteRighe) && p.modAgenteRighe.length > 0)};
}
window._provIncassoAgente = _ceIncassoAgente;
/* [24 set 2026] Quanto è stato PAGATO, sulle fatture, per questa provvigione.
   Una fattura appartiene a una provvigione in due modi:
   - intera, con la targa sulla fattura (_provUuid): le fatture automatiche e
     quelle con una sola provvigione;
   - per voce, con la targa sulla voce: le fatture che ne coprono più d'una
     (accorpate). Se è pagata per intero, ogni voce è pagata per intero; se
     è pagata in parte, conta solo il pagamento con "va su" = questa
     provvigione, e quelli senza indicazione si segnalano. */
function _ceFatturePerProv(uuid){
  var out = {trovate:false, pagato:0, righe:[], nonAttribuito:0, numeriNonAttr:[]};
  if(!uuid) return out;
  var F = Array.isArray(D.fatture) ? D.fatture : [];
  F.forEach(function(f){
    if(!f) return;
    var voci = Array.isArray(f.voci) ? f.voci : [];
    var targheVoci = voci.map(function(v){ return v && v._provUuid; }).filter(Boolean);
    var mieVoci = voci.filter(function(v){ return v && v._provUuid === uuid; });
    var intera = (f._provUuid === uuid) && !targheVoci.some(function(t){ return t !== uuid; });
    if(!intera && !mieVoci.length) return;
    out.trovate = true;
    var sommaVoci = voci.reduce(function(t, v){ return t + _ceN(v && v.imp); }, 0);
    var quota = intera ? (sommaVoci || _ceN(f.imponibile) || _ceN(f.totale))
                       : mieVoci.reduce(function(t, v){ return t + _ceN(v.imp); }, 0);
    var pag = Array.isArray(f.pagamenti) ? f.pagamenti : [];
    var pagTot = pag.reduce(function(t, x){ return t + _ceN(x && x.importo); }, 0);
    var mio;
    var distinte = {}; targheVoci.forEach(function(t){ distinte[t] = 1; });
    if(f._provUuid) distinte[f._provUuid] = 1;
    if(intera || Object.keys(distinte).length <= 1){
      mio = Math.min(pagTot, quota);
    } else if(pagTot >= (_ceN(f.totale) || sommaVoci) - 0.01){
      mio = quota;
    } else {
      mio = 0; var senza = 0;
      pag.forEach(function(x){
        if(!x) return;
        if(x.provUuid === uuid) mio += _ceN(x.importo);
        else if(!x.provUuid) senza += _ceN(x.importo);
      });
      mio = Math.min(mio, quota);
      if(senza > 0.009){ out.nonAttribuito += senza; out.numeriNonAttr.push(f.numero || '?'); }
    }
    mio = _ceArr(mio);
    out.pagato = _ceArr(out.pagato + mio);
    out.righe.push({et:'Fattura ' + (f.numero || '?') + (mio < quota - 0.009
                      ? ' — pagati ' + _ceE(mio) + ' su ' + _ceE(quota) : ''),
                    imp:mio, mod:'fattura ' + (f.numero || '')});
  });
  return out;
}
function _ceProvDiAgente(p, ag){
  if(!ag) return true;
  var a = null;
  try{ if(typeof window._agenteDi === 'function') a = window._agenteDi(p); }catch(e){}
  if(a && a.uuid) return a.uuid === ag;
  var def = _ceAgenteDefault();
  return !def || ag === def;
}
var _ceVista = 'effettivo';        /* effettivo | provvisorio | confronto */
var _ceDoc = 'economico';          /* economico | cassa | mensile | costi | ai */
var _ceFormSez = null;             /* sezione con il form aperto */
var _ceAperte = {};                /* righe espanse: chiave -> true */
function _ceData(v){
  var m = String(v||'').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? (m[3] + '/' + m[2] + '/' + m[1].slice(2)) : String(v||'');
}
var _ceEditId = null;

/* ── PROSPETTO A SEZIONI CONTRAPPOSTE ──────────────────────────────────
   [14 set 2026] Costi a sinistra, ricavi a destra, come chiesto da Enzo.
   È la forma classica a sezioni divise: i due lati DEVONO quadrare, e a
   pareggiare è il risultato — l'utile si iscrive fra i costi, la perdita
   fra i ricavi. Senza quella riga il prospetto non tornerebbe mai.
   I calcoli restano quelli di ceCalcola, qui si disegna soltanto. */

/* ── PROSPETTO A SEZIONI AFFIANCATE ────────────────────────────────────
   [14 set 2026 · rifatto] Ricavi a sinistra, costi a destra, come chiesto.

   PERCHÉ RIFATTO: il primo tentativo usava flex-wrap con min-width, quindi
   appena la finestra si stringeva i due lati andavano a capo e si
   impilavano. Non era affiancato davvero. Ora è una griglia a due colonne
   che resta tale fino a 760px, e i due lati chiudono alla STESSA altezza
   perché il totale è ancorato in fondo (margin-top:auto).

   Le cifre usano tabular-nums: in un prospetto le colonne di numeri devono
   incolonnarsi, altrimenti non si legge.

   La quadratura resta la regola: utile fra i costi, perdita fra i ricavi. */

var CE_CSS = ''
/* [2 ott 2026] la pagina usa tutta la larghezza (prima 1040px fissi lasciavano
   due bande vuote) e le due colonne sono schede separate alte quanto il loro
   contenuto, invece di una griglia unica dove la colonna corta restava vuota */
+ '#ce-wrap .ce-doc{max-width:none;margin:0}'
+ 'html body #ce-wrap .ce-testa{margin-bottom:14px!important;flex-wrap:wrap}'
+ '#ce-wrap .ce-kpi{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px;margin-bottom:14px}'
+ 'html body #ce-wrap .ce-card{padding:14px 16px!important;cursor:default}'
+ 'html body #ce-wrap .ce-card:hover{transform:none}'
+ '#ce-wrap .ce-kico{order:0;width:34px;height:34px;border-radius:9px;display:flex;align-items:center;justify-content:center;'
+   'background:color-mix(in srgb,currentColor 12%,transparent);margin-bottom:8px}'
+ 'html body #ce-wrap .ce-card .val{font-size:1.45rem!important}'
+ '#ce-wrap .ce-info{display:flex;align-items:flex-start;gap:9px;background:var(--bg2);border:1px solid var(--border);'
+   'border-radius:12px;padding:9px 14px;margin-bottom:14px;font-size:0.82rem;color:var(--text2);line-height:1.5}'
+ 'html body #ce-wrap .ce-doc .ce-grid{background:transparent!important;border:none!important;border-radius:0!important;'
+   'overflow:visible!important;gap:14px;align-items:start}'
+ 'html body #ce-wrap .ce-doc .ce-grid > .ce-col{background:var(--bg2);border:1px solid var(--border)!important;'
+   'border-radius:14px!important;overflow:hidden}'
+ '#ce-wrap .ce-col .ce-fine{margin-top:0}'
+ 'html body #ce-wrap .ce-doc .ce-riga{padding-top:7px!important;padding-bottom:7px!important}'
+ 'html body:not(.dark-mode) #ce-wrap{background:#F8FAFC!important}'
+ '#ce-wrap .ce-grid{display:grid;grid-template-columns:1fr 1fr;gap:0;'
+   'border:1px solid var(--border);border-radius:10px;overflow:hidden;background:var(--bg)}'
+ '#ce-wrap .ce-col{display:flex;flex-direction:column;min-width:0}'
+ '#ce-wrap .ce-col + .ce-col{border-left:1px solid var(--border)}'
+ '#ce-wrap .ce-head{padding:11px 16px;font-weight:700;font-size:0.95rem;letter-spacing:-.2px;'
+   'border-bottom:2px solid currentColor}'
+ '#ce-wrap .ce-sez{display:flex;justify-content:space-between;gap:12px;padding:9px 16px;'
+   'background:var(--bg2);border-bottom:1px solid var(--border);font-weight:700;font-size:0.84rem}'
+ '#ce-wrap .ce-riga{display:flex;justify-content:space-between;gap:12px;padding:6px 16px 6px 30px;'
+   'border-bottom:1px solid var(--border);font-size:0.86rem;align-items:baseline}'
+ '#ce-wrap .ce-riga:nth-of-type(even){background:rgba(127,127,127,.04)}'
+ '#ce-wrap .ce-num{font-variant-numeric:tabular-nums;white-space:nowrap;text-align:right}'
+ '#ce-wrap .ce-vuoto{padding:8px 16px 8px 30px;color:var(--text3);font-size:0.82rem;'
+   'border-bottom:1px solid var(--border)}'
+ '#ce-wrap .ce-prev{color:#8A6A18;font-style:italic}'
+ '#ce-wrap .ce-vuoto-prev{color:#8A6A18;font-style:italic;cursor:pointer}'
+ '#ce-wrap .ce-vuoto-prev:hover{text-decoration:underline}'
+ '#ce-wrap .ce-ris{display:flex;justify-content:space-between;gap:12px;padding:6px 11px;height:auto;min-height:0;'
+   'font-weight:700;font-size:0.9rem;border-top:1px solid var(--border)}'
+ '#ce-wrap .ce-fine{margin-top:auto;display:flex;justify-content:space-between;gap:12px;'
+   'padding:11px 16px;border-top:2px solid var(--text);font-weight:800;font-size:0.9rem}'
+ '#ce-wrap .ce-add{padding:4px 16px 10px 30px}'
+ '#ce-wrap .ce-ling{display:flex;gap:8px;flex-wrap:wrap}'
+ '#ce-wrap .ce-anno{width:auto;font-size:1.5rem;font-weight:800;letter-spacing:-.4px;'
+   'padding:0 26px 0 6px;height:auto;line-height:1;border:0;border-bottom:2px solid var(--brand);'
+   'border-radius:0;background:transparent;color:var(--brand);cursor:pointer;'
+   'appearance:none;-webkit-appearance:none;'
+   'background-image:url("data:image/svg+xml;charset=utf-8,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'14\' height=\'14\' viewBox=\'0 0 24 24\' fill=\'none\' stroke=\'%232563EB\' stroke-width=\'3\' stroke-linecap=\'round\' stroke-linejoin=\'round\'%3E%3Cpolyline points=\'6 9 12 15 18 9\'/%3E%3C/svg%3E");'
+   'background-repeat:no-repeat;background-position:right 4px center}'
+ '#ce-wrap .ce-anno:hover{background-color:rgba(37,99,235,.07)}'
+ '#ce-wrap .ce-det.liv2{padding-left:68px;font-size:0.77rem;'
+   'background:rgba(127,127,127,.03);border-bottom:1px dotted var(--border)}'
+ '#ce-wrap .ce-det.saldo{font-style:italic;font-weight:600}'
+ '#ce-wrap .ce-cmd{display:inline-flex;gap:3px;margin-right:9px;vertical-align:middle;'
+   'opacity:.45;transition:opacity .13s}'
+ '#ce-wrap .ce-riga.mano:hover .ce-cmd, #ce-wrap .ce-sez.mano:hover .ce-cmd{opacity:1}'
/* [15 set 2026] I comandi delle sezioni create da Enzo restano sempre visibili:
   nascosti finché non ci passavi sopra col mouse, non si trovavano. */
+ '#ce-wrap .ce-sez.mano .ce-cmd{opacity:.75;margin-right:0;margin-left:8px}'
+ '#ce-wrap .ce-cmd button{background:var(--bg2);border:1px solid var(--border);border-radius:6px;'
+   'padding:3px 5px;cursor:pointer;color:var(--text2);line-height:0;font-family:inherit}'
+ '#ce-wrap .ce-cmd button:hover{background:var(--bg3);color:var(--text)}'
+ '#ce-wrap .ce-riga.mano{border-left:3px solid var(--brand)}'
+ '@media (hover:none){#ce-wrap .ce-cmd{opacity:1}}'
+ '#ce-wrap .ce-l{display:inline-flex;align-items:center;gap:6px;padding:6px 12px;'
+   'border-radius:10px;border:1.5px solid var(--border);background:var(--bg);cursor:pointer;'
+   'font-family:inherit;font-size:0.81rem;font-weight:700;color:var(--text2);'
+   'transition:all .15s;line-height:1}'
+ '#ce-wrap .ce-l:hover{border-color:var(--text3);color:var(--text)}'
+ '#ce-wrap .ce-l .pall{width:7px;height:7px;border-radius:50%;background:currentColor;'
+   'opacity:.35;flex-shrink:0}'
+ '#ce-wrap .ce-l.on .pall{opacity:1}'
+ '#ce-wrap .ce-l.on{color:#fff;border-color:transparent;box-shadow:0 2px 8px rgba(0,0,0,.14)}'
+ '#ce-wrap .ce-l.on .pall{background:rgba(255,255,255,.95)}'
+ '#ce-wrap .ce-l.eff.on{background:#0F5132}'
+ '#ce-wrap .ce-l.prv.on{background:#B45309}'
+ '#ce-wrap .ce-l.cnf.on{background:#1E3A8A}'
+ '#ce-wrap .ce-l.eff{border-radius:10px 10px 10px 10px}'
+ '#ce-wrap .ce-l.prv{border-radius:10px 20px 20px 10px}'
+ '#ce-wrap .ce-l.cnf{border-radius:20px}'
+ '#ce-wrap .ce-riga.apri{cursor:pointer}'
+ '#ce-wrap .ce-riga.apri:hover{background:rgba(127,127,127,.09)}'
+ '#ce-wrap .ce-sp{display:inline-flex;align-items:center;justify-content:center;width:15px;'
+   'height:15px;border:1px solid var(--border);border-radius:4px;margin-right:7px;'
+   'font-size:11px;line-height:1;color:var(--text2);flex-shrink:0}'
+ '#ce-wrap .ce-det{display:flex;justify-content:space-between;gap:12px;'
+   'padding:4px 16px 4px 52px;font-size:0.8rem;color:var(--text2);'
+   'border-bottom:1px solid var(--border);background:rgba(127,127,127,.05)}'
+ '@media (max-width:760px){#ce-wrap .ce-grid{grid-template-columns:1fr}'
+   '#ce-wrap .ce-col + .ce-col{border-left:0;border-top:2px solid var(--border)}'
+   '#ce-wrap .ce-fine{margin-top:0}}';

var CE_TINTA = {ricavi:'#0F5132', costi:'#7F1D1D'};

/* [14 set 2026] Un'etichetta colorata sotto il titolo: la linguetta da sola
   non bastava a far capire quale conto si sta guardando, soprattutto dopo
   aver scorso la pagina. */
function _ceVal(R, sez, vista){
  var base;
  if(sez === 'diretti' && _ceDoc === 'economico'){
    base = 0;
    R.eff.diretti.righe.forEach(function(x){ base += _ceN(x.impAperto); });
    base = _ceArr(base);
  } else base = R.eff[sez].tot;
  return (vista === 'prev') ? _ceArr(base + R.prev[sez].tot) : base;
}
function _ceRigheDi(R, sez, conPrev){
  /* il campo det va riportato: senza, il dettaglio calcolato si perde qui
     e le righe non si aprirebbero mai */
  /* nel conto economico una riga di anticipo vale per la parte ancora aperta,
     e sparisce quando è tutta rientrata */
  var aperti = (sez === 'diretti' && _ceDoc === 'economico');
  var out = R.eff[sez].righe.map(function(r){
    if(aperti){
      return {et:r.et, imp:_ceN(r.impAperto), nota:r.notaAperto || r.nota,
              det:r.detAperto, voceId:r.voceId, prev:false, saltaSeZero:true};
    }
    return {et:r.et, imp:r.imp, nota:r.nota, det:r.det, voceId:r.voceId, prev:false}; })
    .filter(function(r){ return !(r.saltaSeZero && r.imp <= 0.009); });
  if(conPrev) out = out.concat(R.prev[sez].righe.map(function(r){
    return {et:r.et, imp:r.imp, nota:r.nota, det:r.det, voceId:r.voceId, prev:true}; }));
  return out;
}

function _ceColonna(R, titolo, sezioni, vista, conPrev, tinta){
  var lato = (titolo === 'Entrate') ? 'entrate' : 'uscite';
  var h = '<div class="ce-col">'
    + '<div class="ce-head" style="color:' + tinta + '">' + titolo + '</div>';
  sezioni.forEach(function(sez){
    var righe = _ceRigheDi(R, sez, conPrev);
    if(sez === 'diretti' && _ceDoc === 'economico' && !righe.length) return;
    if(sezioni.length > 1 || righe.length){
      var oSez = _ceSezioneObj(sez);
      var mieiCmd = (oSez && !oSez.fissa)
        ? '<span class="ce-cmd" style="margin-left:8px">'
          + '<button title="Rinomina la sezione" onclick="_ceRinominaSezione(\'' + sez + '\')">'
          + '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" '
          + 'stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'
          + '<path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/>'
          + '<path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></button>'
          + '<button title="Elimina la sezione" onclick="_ceEliminaSezione(\'' + sez + '\')" '
          + 'style="color:#B91C1C"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" '
          + 'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'
          + '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/>'
          + '</svg></button></span>'
        : '';
      h += '<div class="ce-sez' + (mieiCmd ? ' mano' : '') + '"><span>' + _ceNomeSez(sez)
        + mieiCmd + '</span>'
        + '<span class="ce-num">' + _ceE(_ceVal(R, sez, vista)) + '</span></div>';
    }
    /* [16 set 2026] Nella vista Effettivo le voci previste sono escluse di
       proposito, ma la sezione diceva solo "Nessuna voce registrata": una
       voce appena salvata come prevista sembrava persa. Ora lo si dice, con
       il totale, e un tocco porta al Provvisorio dove la voce si vede. */
    var nascoste = (!conPrev && _ceDoc === 'economico' && R.prev[sez])
      ? R.prev[sez].righe.filter(function(x){ return _ceN(x.imp) !== 0; }) : [];
    var avvisoPrev = '';
    if(nascoste.length){
      var totN = 0;
      nascoste.forEach(function(x){ totN += _ceN(x.imp); });
      avvisoPrev = '<div class="ce-vuoto ce-vuoto-prev" onclick="_ceVaiVista(\'provvisorio\')" '
        + 'title="Apri il conto provvisorio">'
        + (nascoste.length === 1 ? '1 voce prevista/futura' : nascoste.length + ' voci previste/future')
        + ' (' + _ceE(_ceArr(totN)) + ') — '
        + (nascoste.length === 1 ? 'visibile' : 'visibili') + ' nel Provvisorio</div>';
    }
    if(!righe.length){
      h += avvisoPrev || '<div class="ce-vuoto">Nessuna voce registrata</div>';
      avvisoPrev = '';
    }
    righe.forEach(function(r, idx){
      var chiave = sez + ':' + idx + (r.prev ? ':p' : '');
      var apribile = !!(r.det && r.det.length);
      var aperta = apribile && _ceAperte[chiave];
      var cmd = '';
      if(r.voceId){
        cmd = '<span class="ce-cmd">'
          + '<button title="Modifica questa voce" onclick="event.stopPropagation();_ceModificaVoce(\''
          + r.voceId + '\')"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" '
          + 'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'
          + '<path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/>'
          + '<path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></button>'
          + '<button title="Elimina questa voce" onclick="event.stopPropagation();_ceEliminaVoce(\''
          + r.voceId + '\')" style="color:#B91C1C"><svg width="13" height="13" viewBox="0 0 24 24" '
          + 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" '
          + 'stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/>'
          + '<path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/>'
          + '<path d="M10 11v6M14 11v6"/></svg></button></span>';
      }
      h += '<div class="ce-riga' + (apribile ? ' apri' : '') + (r.voceId ? ' mano' : '') + '"'
        + (apribile ? ' onclick="_ceApriDettaglio(\'' + chiave + '\')"'
            + ' title="Mostra le voci che compongono questo importo"' : '')
        + '>'
        + '<span' + (r.prev ? ' class="ce-prev"' : '') + '>'
        + (apribile ? '<span class="ce-sp">' + (aperta ? '−' : '+') + '</span>' : '')
        + _ceEsc(r.et)
        + (r.nota ? '<span style="display:block;font-size:0.71rem;color:var(--text3);font-style:normal">'
            + _ceEsc(r.nota) + '</span>' : '') + '</span>'
        + '<span class="ce-num' + (r.prev ? ' ce-prev' : '') + '">' + cmd + _ceE(r.imp) + '</span></div>';
      if(aperta){
        /* [15 set 2026] Nel conto economico il dettaglio dice QUALI AFFARI
           compongono la categoria. I movimenti (acconti, rimborsi, residui)
           appartengono al documento di cassa: mostrarli qui era ciò che
           rendeva il prospetto un estratto conto. */
        var righeDet = (_ceDoc === 'cassa') ? r.det : r.det.filter(function(x){ return !x.liv; });
        righeDet.forEach(function(d){
          var neg = d.imp < 0;
          var cls = 'ce-det' + (d.liv ? ' liv2' : '') + (d.saldo ? ' saldo' : '');
          var col = neg ? 'color:#B91C1C' : (d.saldo ? 'color:var(--text2)' : '');
          var notaD = (_ceDoc === 'cassa' && d.notaCassa) ? d.notaCassa : d.nota;
          h += '<div class="' + cls + '"><span style="' + col + '">'
            + (d.data ? _ceData(d.data) + ' · ' : '')
            + _ceEsc(d.et)
            + (notaD ? ' <span style="color:var(--text3)">(' + _ceEsc(notaD) + ')</span>' : '')
            + '</span><span class="ce-num" style="' + col + '">'
            + (neg ? '− ' + _ceE(-d.imp) : _ceE(d.imp)) + '</span></div>';
        });
      }
    });
    h += avvisoPrev;
    h += '<div class="ce-add"><button class="btn btn-outline btn-sm" '
      + 'onclick="_ceApriForm(\'' + sez + '\')" style="padding:2px 10px;font-size:0.73rem">'
      + 'Aggiungi voce</button></div>';
    if(_ceFormSez === sez) h += '<div style="padding:0 16px 12px 30px">' + _ceFormDiv(sez) + '</div>';
  });
  /* [15 set 2026] Creare una sezione propria. Ospita solo voci inserite a
     mano: le quattro di sistema restano perché sono i contenitori dei dati
     che il bilancio legge da solo. */
  h += '<div style="padding:6px 16px 12px;border-top:1px dashed var(--border)">'
    + '<button class="btn btn-outline btn-sm" onclick="_ceNuovaSezione(\'' + lato + '\')" '
    + 'style="padding:3px 11px;font-size:0.74rem">+ Nuova sezione fra le '
    + (lato === 'entrate' ? 'entrate' : 'uscite') + '</button></div>';
  return h;
}


/* [16 set 2026] Le righe delle voci a mano per un lato del documento di
   cassa, nell'ordine delle sezioni. Gli anticipi non stanno qui: hanno il
   loro blocco. Formato: [etichetta, importo, sottotitolo]. */
function _ceDetCassa(R, chiave){
  if(!chiave) return [];
  if(chiave.indexOf('mano:') === 0){
    var am = (R.cassa && R.cassa.aMano) || {};
    var x = am[chiave.slice(5)];
    return (x && x.det) ? x.det : [];
  }
  return (R.cassaDet && R.cassaDet[chiave]) ? R.cassaDet[chiave] : [];
}
function _ceRigheAMano(R, lato){
  var out = [];
  var am = (R.cassa && R.cassa.aMano) || {};
  var NOMI = {ricavi:'Entrate inserite a mano', struttura:'Spese di struttura inserite a mano',
              imposte:'Imposte inserite a mano'};
  _ceSezioni().forEach(function(x){
    if(x.id === 'diretti' || x.lato !== lato || !am[x.id]) return;
    out.push([NOMI[x.id] || x.nome, am[x.id].tot, am[x.id].voci.join(', '), 'mano:' + x.id]);
  });
  return out;
}

/* ── DOCUMENTO DI CASSA ────────────────────────────────────────────────
   [15 set 2026] Quanto è entrato e uscito davvero. Qui i movimenti, gli
   acconti e le partite aperte sono il contenuto, non un'intrusione. */
function _ceDocCassa(R){
  var C = R.cassa;
  var box = function(tit, righe, tot, tinta){
    var h = '<div class="ce-col" style="border:1px solid var(--border);border-radius:10px;overflow:hidden">'
      + '<div class="ce-head" style="color:' + tinta + '">' + tit + '</div>';
    righe.forEach(function(r){
      if(r[1] === null) return;
      /* [17 set 2026] il segno + come nel conto economico: apre l'elenco dei
         movimenti che compongono la riga */
      var det = _ceDetCassa(R, r[3]);
      var chiave = 'cassa:' + (r[3] || '');
      var apribile = det.length > 0;
      var aperta = apribile && _ceAperte[chiave];
      h += '<div class="ce-riga' + (apribile ? ' apri' : '') + '"'
        + (apribile ? ' onclick="_ceApriDettaglio(\'' + chiave + '\')" title="Mostra i movimenti"' : '') + '>'
        + '<span>' + (apribile ? '<span class="ce-sp">' + (aperta ? '−' : '+') + '</span>' : '') + r[0]
        + (r[2] ? '<span style="display:block;font-size:0.71rem;color:var(--text3)">' + r[2] + '</span>' : '')
        + '</span><span class="ce-num">' + _ceE(r[1]) + '</span></div>';
      if(aperta){
        det.forEach(function(d){
          h += '<div class="ce-det"><span>' + (d.data ? _ceData(d.data) + ' · ' : '') + _ceEsc(d.et)
            + (d.nota ? ' <span style="color:var(--text3)">(' + _ceEsc(d.nota) + ')</span>' : '')
            + '</span><span class="ce-num">' + _ceE(d.imp) + '</span></div>';
        });
      }
    });
    return h + '<div class="ce-fine"><span>Totale</span><span class="ce-num">'
      + _ceE(tot) + '</span></div></div>';
  };

  var tit = (R.prospettiva === 'titolare');
  var righeE = tit
    ? [['Provvigioni incassate dai clienti', C.quoteRicevute, 'quote di venditori e acquirenti segnate come pagate', 'clienti'],
       ['Altre entrate incassate', C.entrateIncassate, '', 'altreEntrate']]
    : [['Quote agente incassate (lorde)', C.quoteRicevute, R.quanteProv + ' provvigioni maturate nel ' + R.anno, 'quote'],
       ['Altre entrate incassate', C.entrateIncassate, '', 'altreEntrate']];
  var righeU = tit
    ? [['Compensi pagati agli agenti', C.pagatoAgenti, 'quote nette girate', 'agenti'],
       ['Spese di struttura pagate', C.pagatoStruttura, '', 'struttura'],
       ['F24 versati', C.pagatoImposte, '', 'imposte']]
    : [['Trattenute ufficio', C.trattenute, 'trattenute dall\'ufficio prima di pagarti', 'trattenute'],
       ['Spese di struttura pagate', C.pagatoStruttura, '', 'struttura'],
       ['F24 versati', C.pagatoImposte, '', 'imposte']];
  var h = '<div class="ce-grid">'
    + box('Entrato', righeE.concat(_ceRigheAMano(R, 'entrate')), C.incassato, CE_TINTA.ricavi)
    + box('Uscito', righeU.concat(_ceRigheAMano(R, 'uscite')), C.uscito, CE_TINTA.costi)
    + '</div>';
  if(C.aMano && Object.keys(C.aMano).length){
    h += '<div style="font-size:0.74rem;color:var(--text3);margin-top:6px">'
      + 'Le voci inserite a mano come "già registrata" sono contate come pagate o incassate; '
      + 'quelle "previste" restano fuori da questo documento.</div>';
  }

  var colS = C.saldo >= 0 ? CE_TINTA.ricavi : CE_TINTA.costi;
  h += '<div style="margin-top:12px;border:1px solid var(--border);border-radius:10px;padding:7px 11px;'
    + 'display:flex;justify-content:space-between;align-items:center;background:var(--bg2)">'
    + '<span style="font-weight:800">Saldo dei movimenti</span>'
    + '<span class="ce-num" style="font-size:1.3rem;font-weight:800;color:' + colS + '">'
    + _ceE(C.saldo) + '</span></div>';

  /* partite aperte */
  h += '<div style="margin-top:16px"><div style="font-weight:800;font-size:0.9rem;margin-bottom:8px">'
    + 'Partite aperte</div>'
    + '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px">'
    + [['Da incassare', R.daIncassare, tit ? 'provvigioni non ancora pagate dai clienti'
                                          : 'quote agente maturate e non ancora ricevute'],
       ['Da pagare', R.daPagare, tit ? 'compensi agenti, spese e F24 non ancora pagati'
                                    : 'spese di struttura e F24 non ancora versati'],
       ['Da recuperare', R.daRecuperare, 'anticipi per il cliente non rimborsati']]
      .map(function(x){
        return '<div style="border:1px solid var(--border);border-radius:10px;padding:11px 14px">'
          + '<div style="font-size:0.78rem;color:var(--text2);font-weight:600">' + x[0] + '</div>'
          + '<div class="ce-num" style="font-size:1.25rem;font-weight:800;margin-top:0;line-height:1.25;text-align:left">'
          + _ceE(x[1]) + '</div>'
          + '<div style="font-size:0.72rem;color:var(--text3)">' + x[2] + '</div></div>';
      }).join('') + '</div></div>';

  /* gli affari uno per uno, coi loro movimenti: è il contenuto proprio di
     questo documento, non un'aggiunta */
  h += _ceBloccoMovimenti(R, 'ricavi', 'mov-q', 'Entrate e loro incassi',
        'Incassato nel ' + R.anno, R.cassa.incassato, 'maturato nel ' + R.anno);
  if(C.anticipati > 0){
    h += _ceBloccoMovimenti(R, 'diretti', 'mov-a', 'Anticipi per il cliente',
          'Anticipati ' + _ceE(C.anticipati) + ', recuperati ' + _ceE(C.recuperati),
          _ceArr(C.anticipati - C.recuperati), 'ancora da recuperare', true)
      + '<div style="font-size:0.76rem;color:var(--text3);margin-top:8px;line-height:1.6">'
      + 'Gli anticipi non entrano nel conto economico: non sono un tuo guadagno né una tua spesa, '
      + 'sono soldi che anticipi e che il cliente ti restituisce.</div>';
  }
  return h;
}

/* [15 set 2026] etTestata dice COSA È il numero in cima, e netto chiede di
   mostrare il saldo invece del lordo. Senza, in una colonna con movimenti
   negativi il totale in testa sembrava una somma sbagliata: sugli anticipi
   si leggeva 650 sopra righe che facevano 500. */
function _ceBloccoMovimenti(R, sez, pref, titolo, etTot, valTot, etTestata, netto){
  var righe = R.eff[sez].righe;
  if(!righe.length) return '';
  var valTestata = R.eff[sez].tot;
  if(netto){
    valTestata = 0;
    righe.forEach(function(r){
      valTestata += _ceN(r.imp);
      (r.det || []).forEach(function(d){ if(d.imp < 0) valTestata += _ceN(d.imp); });
    });
    valTestata = _ceArr(valTestata);
  }
  var h = '<div style="margin-top:16px;border:1px solid var(--border);border-radius:10px;overflow:hidden">'
    + '<div class="ce-sez"><span>' + titolo
    + (etTestata ? '<span style="display:block;font-size:0.71rem;color:var(--text3);'
        + 'font-weight:600">' + etTestata + '</span>' : '')
    + '</span><span class="ce-num">' + _ceE(valTestata) + '</span></div>';
  righe.forEach(function(r, idx){
    var chiave = pref + ':' + idx;
    var ha = !!(r.det && r.det.length);
    var aperta = ha && _ceAperte[chiave];
    var nota = r.notaCassa || r.nota;
    var impRiga = _ceN(r.imp);
    if(netto){
      (r.det || []).forEach(function(d){ if(d.imp < 0) impRiga += _ceN(d.imp); });
      impRiga = _ceArr(impRiga);
    }
    h += '<div class="ce-riga' + (ha ? ' apri' : '') + '"'
      + (ha ? ' onclick="_ceApriDettaglio(\'' + chiave + '\')"' : '') + '>'
      + '<span>' + (ha ? '<span class="ce-sp">' + (aperta ? '−' : '+') + '</span>' : '')
      + _ceEsc(r.et)
      + (nota ? '<span style="display:block;font-size:0.71rem;color:var(--text3)">'
          + _ceEsc(nota) + '</span>' : '')
      + '</span><span class="ce-num">' + _ceE(impRiga) + '</span></div>';
    if(aperta){
      r.det.forEach(function(d){
        var neg = d.imp < 0;
        var nd = d.notaCassa || d.nota;
        h += '<div class="ce-det' + (d.liv ? ' liv2' : '') + (d.saldo ? ' saldo' : '') + '">'
          + '<span style="' + (neg ? 'color:#B91C1C' : '') + '">'
          + (d.data ? _ceData(d.data) + ' · ' : '') + _ceEsc(d.et)
          + (nd ? ' <span style="color:var(--text3)">(' + _ceEsc(nd) + ')</span>' : '')
          + '</span><span class="ce-num" style="' + (neg ? 'color:#B91C1C' : '') + '">'
          + (neg ? '− ' + _ceE(-d.imp) : _ceE(d.imp)) + '</span></div>';
      });
    }
  });
  return h + '<div class="ce-fine"><span>' + etTot + '</span><span class="ce-num">'
    + _ceE(valTot) + '</span></div></div>';
}

function _ceProspetto(R){
  var conPrev = (_ceVista !== 'effettivo');
  var vista = conPrev ? 'prev' : 'eff';
  var T = conPrev ? R.totPrev : R.totEff;
  /* [17 set 2026] tutte le sezioni del lato uscite, comprese quelle create a
     mano e i compensi agenti: prima si sommavano solo le tre fisse, e il
     totale a pareggio non tornava appena esisteva una sezione nuova */
  var costi = _ceArr(T.costi);
  var utile = T.utile;
  var pareggio = _ceArr(utile >= 0 ? costi + utile : T.ricavi - utile);

  var idDi = function(lato){ return _ceSezioniDi(lato).map(function(x){ return x.id; }); };
  var sx = _ceColonna(R, 'Entrate', idDi('entrate'), vista, conPrev, CE_TINTA.ricavi);
  var dx = _ceColonna(R, 'Uscite',  idDi('uscite'),  vista, conPrev, CE_TINTA.costi);

  var ris = function(et, val, col){
    return '<div class="ce-ris" style="color:' + col + '"><span>' + et + '</span>'
      + '<span class="ce-num">' + _ceE(val) + '</span></div>';
  };
  if(utile >= 0) dx += ris('Utile d\'esercizio', utile, CE_TINTA.ricavi);
  else           sx += ris('Perdita d\'esercizio', -utile, CE_TINTA.costi);

  var fine = '<div class="ce-fine"><span>Totale a pareggio</span>'
    + '<span class="ce-num">' + _ceE(pareggio) + '</span></div></div>';

  return '<div class="ce-grid">' + sx + fine + dx + fine + '</div>'
    + '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));'
    + 'gap:10px;margin-top:12px">'
    + [['Margine lordo', T.margine, 'entrate meno uscite dirette', 'var(--text)'],
       ['Reddito ante imposte', T.anteImposte, 'meno le spese di struttura', 'var(--text)'],
       [utile >= 0 ? 'Utile netto' : 'Perdita netta', Math.abs(utile), 'dopo imposte e contributi',
        utile >= 0 ? CE_TINTA.ricavi : CE_TINTA.costi]]
      .map(function(x){
        return '<div style="border:1px solid var(--border);border-radius:10px;padding:11px 14px">'
          + '<div style="font-size:0.78rem;color:var(--text2);font-weight:600">' + x[0] + '</div>'
          + '<div class="ce-num" style="font-size:1.3rem;font-weight:800;color:' + x[3]
          + ';margin-top:0;line-height:1.25;text-align:left">' + _ceE(x[1]) + '</div>'
          + '<div style="font-size:0.72rem;color:var(--text3)">' + x[2] + '</div></div>';
      }).join('') + '</div>';
}

/* ── stampa ────────────────────────────────────────────────────────────── */

/* [15 set 2026] Il documento di cassa in stampa: entrato contro uscito,
   partite aperte, e con l'analitico anche i movimenti affare per affare. */
function _ceStampaCassa(R, conDettaglio){
  var C = R.cassa;
  var col = function(tit, righe, etTot, tot, tinta){
    var h = '<td class="lato"><div class="tit" style="color:' + tinta + '">' + tit + '</div>'
      + '<table class="int">';
    righe.forEach(function(r){
      h += '<tr><td class="v">' + _ceEsc(r[0]) + '</td><td class="n">' + _ceE(r[1]) + '</td></tr>';
      /* [17 set 2026] nell'analitico, i movimenti di ogni riga — comprese le
         voci inserite a mano, che prima comparivano solo come totale */
      if(conDettaglio){
        _ceDetCassa(R, r[2]).forEach(function(d){
          h += '<tr class="det"><td class="d">' + (d.data ? _ceData(d.data) + ' &nbsp;' : '')
            + _ceEsc(d.et) + (d.nota ? ' (' + _ceEsc(d.nota) + ')' : '')
            + '</td><td class="n">' + _ceE(d.imp) + '</td></tr>';
        });
      }
    });
    return h + '<tr class="fine"><td>' + etTot + '</td><td class="n">' + _ceE(tot)
      + '</td></tr></table></td>';
  };
  var h = '<table class="out"><tr>'
    + col('Entrato', (R.prospettiva === 'titolare'
                      ? [['Provvigioni incassate dai clienti', C.quoteRicevute, 'clienti']]
                      : [['Quote agente incassate (lorde)', C.quoteRicevute, 'quote']])
                      .concat([['Altre entrate incassate', C.entrateIncassate, 'altreEntrate']])
                      .concat(_ceRigheAMano(R, 'entrate').map(function(x){ return [x[0], x[1], x[3]]; })),
          'Totale entrato', C.incassato, CE_TINTA.ricavi)
    + col('Uscito', (R.prospettiva === 'titolare'
                     ? [['Compensi pagati agli agenti', C.pagatoAgenti, 'agenti']]
                     : [['Trattenute ufficio', C.trattenute, 'trattenute']])
                     .concat([['Spese di struttura pagate', C.pagatoStruttura, 'struttura'],
                              ['F24 versati', C.pagatoImposte, 'imposte']])
                     .concat(_ceRigheAMano(R, 'uscite').map(function(x){ return [x[0], x[1], x[3]]; })),
          'Totale uscito', C.uscito, CE_TINTA.costi)
    + '</tr></table>';

  h += '<table class="int" style="margin-top:12px"><tr class="sez">'
    + '<td colspan="2">Partite aperte</td></tr>'
    + '<tr><td class="v">Da incassare — quote agente non ancora ricevute</td>'
    + '<td class="n">' + _ceE(R.daIncassare) + '</td></tr>'
    + '<tr><td class="v">Da pagare — spese di struttura e F24</td>'
    + '<td class="n">' + _ceE(R.daPagare) + '</td></tr>'
    + '<tr><td class="v">Da recuperare — anticipi per il cliente</td>'
    + '<td class="n">' + _ceE(R.daRecuperare) + '</td></tr></table>';

  if(conDettaglio){
    [['ricavi', 'Entrate e loro incassi'], ['diretti', 'Anticipi per il cliente']].forEach(function(x){
      var righe = R.eff[x[0]].righe;
      if(!righe.length) return;
      h += '<table class="int" style="margin-top:12px"><tr class="sez"><td colspan="2">'
        + x[1] + '</td></tr>';
      righe.forEach(function(r){
        h += '<tr><td class="v">' + _ceEsc(r.et) + '</td><td class="n">' + _ceE(r.imp) + '</td></tr>';
        (r.det || []).forEach(function(d){
          var neg = d.imp < 0;
          h += '<tr class="det"><td class="d">' + (d.data ? _ceData(d.data) + ' ' : '')
            + _ceEsc(d.et) + ((d.notaCassa || d.nota) ? ' (' + _ceEsc(d.notaCassa || d.nota) + ')' : '')
            + '</td><td class="n">' + (neg ? '&minus; ' + _ceE(-d.imp) : _ceE(d.imp)) + '</td></tr>';
        });
      });
      h += '</table>';
    });
  }
  return h;
}

window.ceStampa = function(){
  /* [14 set 2026] Prima di stampare si sceglie: solo i totali per voce
     (sintetico) oppure ogni riga che li compone (analitico). */
  var chiedi = (typeof dlgConfirm === 'function')
    ? dlgConfirm('Vuoi includere il dettaglio di ogni voce?\n\nSì stampa l\'analitico, con tutte le righe che compongono ogni importo. No stampa solo i totali.', '', 'Stampa bilancio agenzia')
    : Promise.resolve(window.confirm('Includere il dettaglio di ogni voce?'));
  Promise.resolve(chiedi).then(function(conDettaglio){ _ceStampaOra(!!conDettaglio); });
};
/* [2 ott 2026] con la linguetta Mese per mese aperta, stampa ed Excel
   riguardano la tabella dei mesi */
var _ceStampaBase = window.ceStampa;
window.ceStampa = function(){ if(_ceDoc === 'mensile') return _ceMeseStampa(); return _ceStampaBase(); };

function _ceStampaOra(conDettaglio){
  var R;
  try{ R = ceCalcola(_ceAnnoSel); }catch(e){ return; }
  var conPrev = (_ceVista !== 'effettivo');
  var T = conPrev ? R.totPrev : R.totEff;
  /* [17 set 2026] tutte le sezioni del lato uscite, comprese quelle create a
     mano e i compensi agenti: prima si sommavano solo le tre fisse, e il
     totale a pareggio non tornava appena esisteva una sezione nuova */
  var costi = _ceArr(T.costi);
  var utile = T.utile;
  var pareggio = _ceArr(utile >= 0 ? costi + utile : T.ricavi - utile);
  var nome = '';
  try{ if(typeof getNomeAgenzia === 'function') nome = getNomeAgenzia() || ''; }catch(e){}

  /* [15 set 2026] La stampa segue il documento scelto: il conto economico
     senza anticipi (partite di giro), la cassa con movimenti e partite
     aperte. Prima esportava sempre la struttura vecchia. */
  var lato = function(tit, sezioni, tinta, extra){
    var h = '<td class="lato"><div class="tit" style="color:' + tinta + '">' + tit + '</div><table class="int">';
    sezioni.forEach(function(sez){
      var righe = _ceRigheDi(R, sez, conPrev);
      /* niente anticipi se sono tutti rientrati: la sezione non esiste */
      if(sez === 'diretti' && _ceDoc === 'economico' && !righe.length) return;
      h += '<tr class="sez"><td>' + _ceNomeSez(sez) + '</td><td class="n">'
        + _ceE(_ceVal(R, sez, conPrev ? 'prev' : 'eff')) + '</td></tr>';
      if(!righe.length) h += '<tr><td colspan="2" class="vuoto">Nessuna voce</td></tr>';
      righe.forEach(function(r){
        h += '<tr><td class="v">' + _ceEsc(r.et) + (r.prev ? ' (prevista)' : '')
          + '</td><td class="n">' + _ceE(r.imp) + '</td></tr>';
        if(conDettaglio && r.det && r.det.length){
          r.det.forEach(function(d){
            h += '<tr class="det"><td class="d">' + (d.data ? _ceData(d.data) + ' &nbsp;' : '')
              + _ceEsc(d.et) + (d.nota ? ' (' + _ceEsc(d.nota) + ')' : '')
              + '</td><td class="n">' + _ceE(d.imp) + '</td></tr>';
          });
        }
      });
    });
    if(extra) h += '<tr class="ris"><td>' + extra[0] + '</td><td class="n">' + _ceE(extra[1]) + '</td></tr>';
    h += '<tr class="fine"><td>Totale a pareggio</td><td class="n">' + _ceE(pareggio) + '</td></tr>';
    return h + '</table></td>';
  };

  var doc = '<!doctype html><html lang="it"><head><meta charset="utf-8">'
    + '<title>Bilancio agenzia ' + R.anno
    + ' — ' + (_ceDoc === 'cassa' ? 'incassi e pagamenti' : 'conto economico') + '</title><style>'
    + '@page{size:A4 landscape;margin:14mm}'
    + 'body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#1A1D21;margin:0}'
    + 'h1{font-size:20pt;margin:0 0 2px;letter-spacing:-.4px}'
    + '.sub{font-size:10pt;color:#555;margin-bottom:2px}'
    + '.meta{font-size:8.5pt;color:#777;margin-bottom:14px;padding-bottom:8px;border-bottom:2px solid #1A1D21}'
    + 'table.out{width:100%;border-collapse:collapse;table-layout:fixed}'
    + 'td.lato{vertical-align:top;width:50%;padding:0 10px;border-left:1px solid #ccc}'
    + 'td.lato:first-child{border-left:0;padding-left:0}'
    + '.tit{font-size:12pt;font-weight:700;padding-bottom:5px;border-bottom:1.5pt solid currentColor;margin-bottom:5px}'
    + 'table.int{width:100%;border-collapse:collapse;font-size:9.5pt}'
    + 'table.int td{padding:3.5px 4px;border-bottom:.5pt solid #ddd}'
    + '.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;width:33%}'
    + 'tr.sez td{font-weight:700;background:#F2F2F2}'
    + 'td.v{padding-left:14px}'
    + '.vuoto{color:#999;font-style:italic;padding-left:14px}'
    + 'tr.det td{font-size:8pt;color:#555;border-bottom:.3pt dotted #ddd}'
    + 'td.d{padding-left:26px}'
    + 'tr.ris td{font-weight:700;border-top:1pt solid #1A1D21}'
    + 'tr.fine td{font-weight:800;border-top:1.5pt solid #1A1D21;border-bottom:none}'
    + '.piede{margin-top:16px;font-size:8pt;color:#777;line-height:1.5}'
    + '@media print{.noprint{display:none}}'
    + '.noprint{text-align:center;margin:18px 0}'
    + '.noprint button{padding:9px 22px;background:#1A1D21;color:#fff;border:0;border-radius:7px;'
    + 'font-weight:600;cursor:pointer;font-size:11pt}'
    + '</style></head><body>'
    + '<h1>Bilancio agenzia ' + R.anno + '</h1>'
    + (nome ? '<div class="sub">' + _ceEsc(nome) + '</div>' : '')
    + '<div class="meta">'
    + (_ceDoc === 'cassa' ? 'Incassi e pagamenti: solo il denaro che si è mosso'
       : (_ceVista === 'effettivo' ? 'Conto economico per competenza, solo voci registrate'
          : 'Conto economico per competenza, comprese proposte e voci previste'))
    + ' &nbsp;—&nbsp; ' + (conDettaglio ? 'analitico, con il dettaglio delle voci' : 'sintetico')
    + ' &nbsp;—&nbsp; stampato il ' + new Date().toLocaleDateString('it-IT') + '</div>'
    + (_ceDoc === 'cassa' ? _ceStampaCassa(R, conDettaglio)
       : '<table class="out"><tr>'
         + lato('Entrate', _ceSezioniDi('entrate').map(function(x){ return x.id; }), CE_TINTA.ricavi,
                utile < 0 ? ['Perdita d\'esercizio', -utile] : null)
         + lato('Uscite', _ceSezioniDi('uscite').map(function(x){ return x.id; }), CE_TINTA.costi,
                utile >= 0 ? ['Utile d\'esercizio', utile] : null)
         + '</tr></table>')
    + '<div class="piede">'
    + (_ceDoc === 'cassa'
        ? 'Entrato ' + _ceE(R.cassa.incassato) + ' &nbsp;·&nbsp; Uscito ' + _ceE(R.cassa.uscito)
          + ' &nbsp;·&nbsp; Saldo ' + _ceE(R.cassa.saldo)
        : 'Risultato ante imposte ' + _ceE(T.anteImposte)
          + ' &nbsp;·&nbsp; ' + (utile >= 0 ? 'Utile netto ' : 'Perdita netta ') + _ceE(Math.abs(utile)))
    + '<br>' + (R.prospettiva === 'titolare'
        ? 'Vista del titolare: le entrate sono le provvigioni intere, il costo degli agenti è la loro quota netta. '
        : 'Le entrate sono le quote agente sulle provvigioni. ')
    + 'Fatture e incassi non fatturati non '
    + 'compaiono: documentano le stesse provvigioni e sommarli conterebbe due volte gli stessi importi.'
    + (_ceDoc === 'cassa' ? ''
       : '<br>Conto economico per competenza. Gli anticipi per il cliente non vi compaiono: sono '
         + 'partite di giro, si trovano nel documento Incassi e pagamenti.')
    + '</div>'
    + '<div class="noprint"><button onclick="window.print()">Stampa o salva in PDF</button></div>'
    + '</body></html>';

  var w = window.open('', '_blank');
  if(!w){ try{ dlgAlert('Il browser ha bloccato la finestra di stampa. Consenti i popup per questo sito.',''); }catch(e){} return; }
  w.document.write(doc); w.document.close();
}

/* ── esportazione in Excel ─────────────────────────────────────────────── */

window.ceEsportaExcel = function(){
  if(typeof XLSX === 'undefined'){
    try{ dlgAlert('La libreria per i fogli di calcolo non è disponibile in questo momento.',''); }catch(e){}
    return;
  }
  var chiedi = (typeof dlgConfirm === 'function')
    ? dlgConfirm('Vuoi includere il dettaglio di ogni voce?\n\nSì esporta l\'analitico, No solo i totali.', '', 'Esporta in Excel')
    : Promise.resolve(window.confirm('Includere il dettaglio di ogni voce?'));
  Promise.resolve(chiedi).then(function(conDettaglio){ _ceExcelOra(!!conDettaglio); });
};
var _ceExcelBase = window.ceEsportaExcel;
window.ceEsportaExcel = function(){ if(_ceDoc === 'mensile' && typeof XLSX !== 'undefined') return _ceMeseExcel(); return _ceExcelBase(); };

function _ceExcelOra(conDettaglio){
  var R;
  try{ R = ceCalcola(_ceAnnoSel); }catch(e){ return; }
  var conPrev = (_ceVista !== 'effettivo');
  var T = conPrev ? R.totPrev : R.totEff;
  /* [17 set 2026] tutte le sezioni del lato uscite, comprese quelle create a
     mano e i compensi agenti: prima si sommavano solo le tre fisse, e il
     totale a pareggio non tornava appena esisteva una sezione nuova */
  var costi = _ceArr(T.costi);
  var utile = T.utile;
  var pareggio = _ceArr(utile >= 0 ? costi + utile : T.ricavi - utile);
  var nome = '';
  try{ if(typeof getNomeAgenzia === 'function') nome = getNomeAgenzia() || ''; }catch(e){}

  /* i due lati affiancati anche nel foglio: colonne A-B e D-E */
  var sx = [], dx = [];
  var riempi = function(arr, sezioni){
    sezioni.forEach(function(sez){
      var righe = _ceRigheDi(R, sez, conPrev);
      if(sez === 'diretti' && _ceDoc === 'economico' && !righe.length) return;
      arr.push([_ceNomeSez(sez), _ceVal(R, sez, conPrev ? 'prev' : 'eff')]);
      if(!righe.length) arr.push(['   nessuna voce', null]);
      righe.forEach(function(r){
        arr.push(['   ' + r.et + (r.prev ? ' (prevista)' : ''), r.imp]);
        if(conDettaglio && r.det && r.det.length){
          r.det.forEach(function(d){
            arr.push(['      ' + (d.data ? _ceData(d.data) + ' ' : '') + d.et
              + (d.nota ? ' (' + d.nota + ')' : ''), d.imp]);
          });
        }
      });
    });
  };
  /* [15 set 2026] Anche il foglio segue il documento: nel conto economico gli
     anticipi restano fuori, sono partite di giro. */
  riempi(sx, _ceSezioniDi('entrate').map(function(x){ return x.id; }));
  riempi(dx, _ceSezioniDi('uscite').map(function(x){ return x.id; }));
  if(utile >= 0) dx.push(['Utile d\'esercizio', utile]);
  else           sx.push(['Perdita d\'esercizio', -utile]);
  while(sx.length < dx.length) sx.push(['', null]);
  while(dx.length < sx.length) dx.push(['', null]);
  sx.push(['Totale a pareggio', pareggio]);
  dx.push(['Totale a pareggio', pareggio]);

  var aoa = [
    [(_ceDoc === 'cassa' ? 'Incassi e pagamenti ' : 'Conto economico ') + R.anno],
    [nome],
    [(_ceDoc === 'cassa'
        ? 'Solo il denaro che si è mosso nel periodo'
        : (conPrev ? 'Per competenza, comprese proposte in corso e voci previste'
                   : 'Per competenza, solo voci registrate'))
      + (conDettaglio ? ' — analitico' : ' — sintetico')],
    ['Esportato il ' + new Date().toLocaleDateString('it-IT')],
    [],
    ['ENTRATE', null, null, 'USCITE', null]
  ];
  for(var i=0;i<sx.length;i++) aoa.push([sx[i][0], sx[i][1], null, dx[i][0], dx[i][1]]);
  aoa.push([]);
  aoa.push(['Risultato ante imposte', T.anteImposte]);
  aoa.push([utile >= 0 ? 'Utile netto' : 'Perdita netta', Math.abs(utile)]);
  aoa.push([]);
  aoa.push(['Volume generato per l\'agenzia', R.gci]);
  aoa.push([R.prospettiva === 'titolare' ? 'Di cui quote nette agli agenti' : 'Di cui quota agente',
            R.quoteAgente]);
  aoa.push([]);
  aoa.push(['CASSA E PARTITE APERTE']);
  aoa.push(['Entrato nel periodo', R.cassa.incassato]);
  aoa.push(['Uscito nel periodo', R.cassa.uscito]);
  aoa.push(['Saldo dei movimenti', R.cassa.saldo]);
  aoa.push(['Da incassare', R.daIncassare]);
  aoa.push(['Da pagare', R.daPagare]);
  aoa.push(['Da recuperare (anticipi)', R.daRecuperare]);
  if(R.cassa.anticipati > 0){
    aoa.push([]);
    aoa.push(['ANTICIPI PER IL CLIENTE — fuori dal conto economico']);
    aoa.push(['Anticipati', R.cassa.anticipati]);
    aoa.push(['Recuperati', R.cassa.recuperati]);
    R.eff.diretti.righe.forEach(function(r){
      aoa.push(['   ' + r.et, r.imp]);
      if(conDettaglio){
        (r.det || []).forEach(function(d){
          aoa.push(['      ' + (d.data ? _ceData(d.data) + ' ' : '') + d.et
            + ((d.notaCassa || d.nota) ? ' (' + (d.notaCassa || d.nota) + ')' : ''), d.imp]);
        });
      }
    });
  }

  var ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [{wch:38},{wch:15},{wch:3},{wch:38},{wch:15}];
  ws['!merges'] = [{s:{r:0,c:0},e:{r:0,c:4}}, {s:{r:1,c:0},e:{r:1,c:4}},
                   {s:{r:2,c:0},e:{r:2,c:4}}, {s:{r:3,c:0},e:{r:3,c:4}}];
  /* formato contabile sulle celle numeriche, altrimenti Excel mostra numeri nudi */
  Object.keys(ws).forEach(function(k){
    if(k[0] === '!') return;
    if(ws[k] && typeof ws[k].v === 'number'){ ws[k].t = 'n'; ws[k].z = '#,##0.00\\ "€"'; }
  });
  var wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, _ceDoc === 'cassa' ? 'Incassi e pagamenti' : 'Conto economico');
  try{
    XLSX.writeFile(wb, (_ceDoc === 'cassa' ? 'cassa-' : 'conto-economico-') + R.anno
      + (conDettaglio ? '-analitico' : '') + '.xlsx');
  }catch(e){
    console.warn('[Bilancio agenzia] esportazione KO:', e);
    try{ dlgAlert('Non sono riuscito a creare il file.',''); }catch(e2){}
  }
}

function _ceConfronto(R){
  /* nel confronto i due prospetti non stanno affiancati due volte: una sola
     tabella con le due colonne di importi, altrimenti diventa illeggibile */
  var riga = function(et, e, p, opt){
    opt = opt || {};
    var peso = opt.forte ? '800' : '600';
    var col = opt.colore || 'var(--text)';
    var d = _ceArr(p - e);
    return '<tr style="' + (opt.sfondo ? 'background:' + opt.sfondo + ';' : '')
      + (opt.sopra ? 'border-top:2px solid var(--border);' : 'border-bottom:1px solid var(--border);') + '">'
      + '<td style="padding:8px 14px;' + (opt.rientro ? 'padding-left:30px;' : '')
      + 'font-weight:' + peso + ';color:' + col + '">' + et + '</td>'
      + '<td style="padding:8px 14px;text-align:right;font-weight:' + peso + ';color:' + col + '">'
      + _ceE(e) + '</td>'
      + '<td style="padding:8px 14px;text-align:right;font-weight:' + peso + ';color:' + col + '">'
      + _ceE(p) + '</td>'
      + '<td style="padding:8px 14px;text-align:right;font-weight:' + peso + ';color:'
      + (d > 0 ? '#15803D' : (d < 0 ? '#B91C1C' : 'var(--text3)')) + '">'
      + (d > 0 ? '+' : '') + _ceE(d) + '</td></tr>';
  };
  var h = '<div style="overflow:auto;border:1px solid var(--border);border-radius:12px">'
    + '<table style="width:100%;border-collapse:collapse;font-size:0.87rem"><thead>'
    + '<tr style="background:var(--bg2)">'
    + ['Voce','Effettivo','Provvisorio','Differenza'].map(function(t, i){
        return '<th style="padding:9px 14px;text-align:' + (i ? 'right' : 'left')
          + ';font-size:0.72rem;text-transform:uppercase;letter-spacing:.4px;color:var(--text2);'
          + 'border-bottom:1px solid var(--border)">' + t + '</th>'; }).join('')
    + '</tr></thead><tbody>';
  h += riga('ENTRATE', R.totEff.ricavi, R.totPrev.ricavi, {forte:true, sfondo:'var(--bg2)'});
  ['diretti','struttura','imposte'].forEach(function(s){
    h += riga(_ceNomeSez(s), R.totEff[s], R.totPrev[s], {rientro:true});
  });
  h += riga('Totale uscite',
        _ceArr(R.totEff.diretti + R.totEff.struttura + R.totEff.imposte),
        _ceArr(R.totPrev.diretti + R.totPrev.struttura + R.totPrev.imposte), {forte:true});
  h += riga('Margine lordo', R.totEff.margine, R.totPrev.margine, {rientro:true});
  h += riga('Reddito ante imposte', R.totEff.anteImposte, R.totPrev.anteImposte, {rientro:true});
  var c = R.totEff.utile >= 0 ? '#15803D' : '#B91C1C';
  h += riga('RISULTATO', R.totEff.utile, R.totPrev.utile, {forte:true, sopra:true, colore:c});
  return h + '</tbody></table></div>';
}

function _ceFormDiv(sez){
  var v = null;
  if(_ceEditId){
    var tutte = _ceVoci();
    for(var i=0;i<tutte.length;i++) if(tutte[i] && tutte[i].id === _ceEditId) v = tutte[i];
  }
  var _oggiCe = new Date();
  var dataVal = v ? String(v.data || '').slice(0,10)
    : _oggiCe.getFullYear()+'-'+String(_oggiCe.getMonth()+1).padStart(2,'0')+'-'+String(_oggiCe.getDate()).padStart(2,'0');
  return '<div style="padding:10px 12px;background:var(--bg2);border:1px solid var(--border);border-radius:8px">'
    + '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end">'
    + '<div style="flex:2;min-width:170px"><label class="flabel">Descrizione</label>'
    + '<input class="finput" id="ce-f-et" value="' + _ceEsc(v ? v.etichetta : '') + '" placeholder="Es. Assicurazione auto"></div>'
    + '<div style="flex:1;min-width:110px"><label class="flabel">Importo (€)</label>'
    + '<input class="finput" id="ce-f-imp" type="number" step="any" value="' + (v ? v.importo : '') + '"></div>'
    + '<div style="flex:1;min-width:145px"><label class="flabel">Data</label>'
    + '<input class="finput" id="ce-f-data" type="date" value="' + _ceEsc(dataVal) + '"></div>'
    + '<div style="flex:1;min-width:140px"><label class="flabel">Natura</label>'
    + '<select class="fselect" id="ce-f-nat">'
    + '<option value="effettivo"' + (v && v.natura === 'effettivo' ? ' selected' : '') + '>Già registrata</option>'
    + '<option value="previsto"' + (!v || v.natura === 'previsto' ? ' selected' : '') + '>Prevista</option>'
    + '</select></div>'
    /* [15 set 2026] La sezione si sceglie qui: prima la decideva il pulsante
       premuto, e una voce finita nel posto sbagliato non si poteva spostare
       se non cancellandola. */
    + '<div style="flex:1;min-width:160px"><label class="flabel">Sezione</label>'
    + '<select class="fselect" id="ce-f-sez">'
    + _ceSezioni().map(function(x){
        var scelta = v ? (v.sezione || 'struttura') : sez;
        return '<option value="' + x.id + '"' + (scelta === x.id ? ' selected' : '') + '>'
          + _ceEsc(x.nome) + (x.lato === 'entrate' ? ' (entrate)' : '') + '</option>';
      }).join('')
    + '</select></div>'
    /* [17 set 2026] di chi è la voce: una nuova nasce di chi si sta guardando */
    + (typeof window._spesaDiOpzioni === 'function'
        ? '<div style="flex:1;min-width:170px"><label class="flabel">Di chi è</label>'
          + '<select class="fselect" id="ce-f-chi">'
          + window._spesaDiOpzioni(v || {spesaDi: (_ceProsEff() === 'titolare'
                                     ? 'agenzia' : 'agente:' + _ceAgenteEff())})
          + '</select></div>'
        : '')
    + '<div style="flex:1;min-width:140px"><label class="flabel">Ambito</label><select class="fselect" id="ce-f-ambito"><option value="agenzia"' + ((v && v.ambito==='agenzia') ? ' selected' : '') + '>Agenzia</option><option value="personale"' + ((v && v.ambito==='personale') ? ' selected' : '') + '>Personale</option></select></div>'
    + '<div style="flex:1;min-width:150px"><label class="flabel">Categoria spesa</label><select class="fselect" id="ce-f-catspesa">' + [['agenzia','Agenzia'],['business','Business'],['personali','Personali'],['struttura','Struttura'],['marketing','Marketing'],['portali','Portali'],['auto','Auto'],['formazione','Formazione'],['imposte','Imposte'],['altro','Altro']].map(function(c){return '<option value="'+c[0]+'"'+((v&&v.categoriaSpesa===c[0])?' selected':'')+'>'+c[1]+'</option>';}).join('') + '</select></div>'
    + '<div style="flex:1;min-width:140px"><label class="flabel">Ricorrenza</label><select class="fselect" id="ce-f-ricorrenza">' + [['unica','Una volta'],['mensile','Ogni mese'],['bimestrale','Ogni 2 mesi'],['trimestrale','Ogni 3 mesi'],['semestrale','Ogni 6 mesi'],['annuale','Ogni anno']].map(function(c){return '<option value="'+c[0]+'"'+((v&&v.ricorrenza===c[0])?' selected':'')+'>'+c[1]+'</option>';}).join('') + '</select></div>'
    + '<button class="btn btn-primary btn-sm" onclick="_ceSalvaVoce(\'' + sez + '\')">Salva</button>'
    + '<button class="btn btn-outline btn-sm" onclick="_ceChiudiForm()">Annulla</button>'
    + '</div>'
    + '<div style="font-size:0.73rem;color:var(--text3);margin-top:6px">'
    + '"Prevista" compare solo nel conto provvisorio; "già registrata" con data futura resta solo nel Provvisorio finché la data non arriva, poi in tutti e due e, '
    + 'come pagata o incassata, anche in Incassi e pagamenti. '
    + 'La data decide anno e mese; lasciala vuota solo per una voce annuale senza mese.</div>'
    + _ceElencoVoci(sez)
    + '</div>';
}

function _ceChiEtichetta(rec){
  var c = null;
  try{ if(typeof window._spesaDiChi === 'function') c = window._spesaDiChi(rec); }catch(e){}
  if(!c) return 'agente';
  if(c.tipo === 'agenzia') return 'agenzia';
  var nome = '';
  _ceAgentiTutti().forEach(function(a){ if(a.uuid === c.agenteUuid) nome = a.nome || ''; });
  return 'agente' + (nome ? ' ' + nome : '');
}
function _ceElencoVoci(sez){
  var mie = _ceVociAnno(_ceAnnoSel);
  if(!mie.length) return '';
  return '<div style="margin-top:10px;font-size:0.8rem">'
    + '<div style="font-weight:700;color:var(--text2);margin-bottom:4px">'
    + 'Tutte le voci inserite a mano nel ' + _ceAnnoSel + '</div>'
    + mie.map(function(v){
        return '<div style="display:flex;align-items:center;gap:8px;padding:3px 0">'
          + '<span style="flex:1">' + (v.data ? _ceData(v.data) + ' · ' : '') + _ceEsc(v.etichetta) + ' — ' + _ceE(_ceN(v.importo))
          + ' <span style="color:var(--text3)">in ' + _ceEsc(_ceNomeSez(v.sezione||'struttura')) + '</span>'
          + (v.natura === 'previsto' ? ' <span style="color:#A16207">(prevista)</span>'
             : (_ceFutura(v.data) ? ' <span style="color:#A16207">(futura · solo Provvisorio)</span>' : ''))
          + ' <span style="color:var(--text3)">· ' + _ceEsc(_ceChiEtichetta(v)) + '</span>' + '</span>'
          + '<button class="btn btn-outline btn-sm" style="padding:1px 8px;font-size:0.72rem" '
          + 'onclick="_ceModificaVoce(\'' + v.id + '\')">Modifica</button>'
          + '<button class="btn btn-outline btn-sm" style="padding:1px 8px;font-size:0.72rem;color:#B91C1C" '
          + 'onclick="_ceEliminaVoce(\'' + v.id + '\')">Elimina</button></div>';
      }).join('')
    + '</div>';
}

window._ceApriForm = function(s){ _ceFormSez = s; _ceEditId = null; ceDisegna(); };
window._ceApriDettaglio = function(k){
  if(_ceAperte[k]) delete _ceAperte[k]; else _ceAperte[k] = true;
  ceDisegna();
};
window._ceChiudiForm = function(){ _ceFormSez = null; _ceEditId = null; ceDisegna(); };
window._ceModificaVoce = function(id){
  var tutte = _ceVoci();
  for(var i=0;i<tutte.length;i++) if(tutte[i] && tutte[i].id === id){
    _ceEditId = id; _ceFormSez = tutte[i].sezione || 'struttura'; break;
  }
  ceDisegna();
};
window._ceSalvaVoce = function(sez){
  var et = (document.getElementById('ce-f-et')||{}).value || '';
  var imp = _ceN((document.getElementById('ce-f-imp')||{}).value);
  var nat = (document.getElementById('ce-f-nat')||{}).value || 'previsto';
  var selSez = (document.getElementById('ce-f-sez')||{}).value;
  var chi = (document.getElementById('ce-f-chi')||{}).value || '';
  var data = String((document.getElementById('ce-f-data')||{}).value || '').trim();
  if(selSez) sez = selSez;
  if(!et.trim()){ try{ dlgAlert('Serve una descrizione per la voce.',''); }catch(e){} return; }
  if(!imp){ try{ dlgAlert('Serve un importo diverso da zero.',''); }catch(e){} return; }
  if(data && !/^\d{4}-\d{2}-\d{2}$/.test(data)){ try{ dlgAlert('La data non è valida.',''); }catch(e){} return; }
  var annoVoce = data ? +data.slice(0,4) : _ceAnnoSel;
  var arr = _ceVoci(), fatto = false;
  if(_ceEditId){
    for(var i=0;i<arr.length;i++) if(arr[i] && arr[i].id === _ceEditId){
      var nuovo = {etichetta:et.trim(), importo:imp, natura:nat, sezione:sez, anno:annoVoce, data:data};
      if(chi) nuovo.spesaDi = chi;
      /* [15 set 2026] aggiornaRecord restituisce una COPIA aggiornata e non
         tocca l'originale: senza riassegnare, la modifica spariva — compreso
         il cambio di sezione. */
      if(typeof aggiornaRecord === 'function') arr[i] = aggiornaRecord(arr[i], nuovo);
      else Object.keys(nuovo).forEach(function(k){ arr[i][k] = nuovo[k]; });
      fatto = true; break;
    }
  }
  if(!fatto){
    var nv = {id:'ce_' + Date.now().toString(36) + Math.random().toString(36).slice(2,7),
      anno:annoVoce, data:data, sezione:sez, etichetta:et.trim(), importo:imp, natura:nat,
      _creato:new Date().toISOString()};
    if(chi) nv.spesaDi = chi;
    arr.push(nv);
  }
  try{ saveD(); }catch(e){ console.warn('[Bilancio agenzia] saveD KO:', e); }
  _ceFormSez = null; _ceEditId = null;
  ceDisegna();
};
window._ceEliminaVoce = function(id){
  if(!window.confirm('Eliminare questa voce?')) return;
  D.ceVoci = _ceVoci().filter(function(v){ return !v || v.id !== id; });
  try{ saveD(); }catch(e){}
  _ceEditId = null;
  ceDisegna();
};
window._ceCambiaAnno = function(a){ _ceAnnoSel = +a; _ceFormSez = null; _ceEditId = null; ceDisegna(); };
window._ceVaiVista = function(v){ _ceVista = v; ceDisegna(); };
window._ceVaiPros = function(v){
  _cePros = (v === 'titolare') ? 'titolare' : 'agente';
  _ceFormSez = null; _ceEditId = null; _ceAperte = {};
  ceDisegna();
};
window._ceScegliAgente = function(u){
  _ceAgenteSel = u || '';
  _ceFormSez = null; _ceEditId = null; _ceAperte = {};
  ceDisegna();
};
/* ── sezioni create da Enzo ────────────────────────────────────────────── */

window._ceNuovaSezione = function(lato){
  var nome = window.prompt('Nome della nuova sezione fra le '
    + (lato === 'entrate' ? 'entrate' : 'uscite') + ':', '');
  if(nome === null) return;
  nome = String(nome).trim();
  if(!nome){ try{ dlgAlert('Serve un nome per la sezione.',''); }catch(e){} return; }
  if(!Array.isArray(D.ceSezioni)) D.ceSezioni = [];
  var esiste = _ceSezioni().some(function(x){
    return x.nome.toLowerCase() === nome.toLowerCase(); });
  if(esiste){ try{ dlgAlert('Esiste già una sezione con questo nome.',''); }catch(e){} return; }
  D.ceSezioni.push({
    id: 'sez_' + Date.now().toString(36) + Math.random().toString(36).slice(2,6),
    nome: nome, lato: (lato === 'entrate' ? 'entrate' : 'uscite'),
    _creato: new Date().toISOString()
  });
  try{ saveD(); }catch(e){ console.warn('[Bilancio agenzia] saveD KO:', e); }
  ceDisegna();
};

window._ceRinominaSezione = function(id){
  var o = _ceSezioneObj(id);
  if(!o || o.fissa) return;
  var nome = window.prompt('Nuovo nome della sezione:', o.nome);
  if(nome === null) return;
  nome = String(nome).trim();
  if(!nome) return;
  var arr = Array.isArray(D.ceSezioni) ? D.ceSezioni : [];
  for(var i=0;i<arr.length;i++){
    if(arr[i] && arr[i].id === id){
      /* aggiornaRecord restituisce una copia: il ritorno va riassegnato */
      if(typeof aggiornaRecord === 'function') arr[i] = aggiornaRecord(arr[i], {nome:nome});
      else arr[i].nome = nome;
      break;
    }
  }
  try{ saveD(); }catch(e){}
  ceDisegna();
};

window._ceEliminaSezione = function(id){
  var o = _ceSezioneObj(id);
  if(!o || o.fissa) return;
  var dentro = _ceVoci().filter(function(v){ return v && v.sezione === id; });
  /* una sezione con voci dentro non si cancella in silenzio: o le sposti o
     non se ne fa nulla. Cancellarle insieme farebbe sparire importi veri. */
  if(dentro.length){
    var ok = window.confirm('La sezione "' + o.nome + '" contiene ' + dentro.length
      + (dentro.length === 1 ? ' voce.' : ' voci.')
      + '\n\nPremendo OK le voci vengono spostate in "Spese di struttura" e la sezione '
      + 'viene eliminata. Le voci NON vengono cancellate.');
    if(!ok) return;
    var arrV = _ceVoci();
    for(var j=0;j<arrV.length;j++){
      if(arrV[j] && arrV[j].sezione === id){
        if(typeof aggiornaRecord === 'function') arrV[j] = aggiornaRecord(arrV[j], {sezione:'struttura'});
        else arrV[j].sezione = 'struttura';
      }
    }
  } else {
    if(!window.confirm('Eliminare la sezione "' + o.nome + '"?')) return;
  }
  D.ceSezioni = (Array.isArray(D.ceSezioni) ? D.ceSezioni : [])
    .filter(function(x){ return !x || x.id !== id; });
  try{ saveD(); }catch(e){}
  _ceFormSez = null; _ceEditId = null;
  ceDisegna();
};

window._ceVaiDoc = function(d){ _ceDoc = d; _ceFormSez = null; _ceEditId = null; ceDisegna(); };
window.ceDisegnaPub = function(){ ceDisegna(); };
window.chiudiContoEconomico = function(){
  var w = document.getElementById('ce-wrap'); if(w) w.remove();
};

function ceDisegna(){
  var corpo = document.getElementById('ce-corpo');
  if(!corpo) return;
  var R;
  try{ R = ceCalcola(_ceAnnoSel); }
  catch(e){
    console.warn('[Bilancio agenzia] KO:', e);
    corpo.innerHTML = '<div style="padding:20px;color:var(--text2)">Non sono riuscito a calcolare i numeri.</div>';
    return;
  }
  var ac = new Date().getFullYear(), anni = [];
  for(var a = ac-3; a <= ac+1; a++) anni.push(a);

  var _nomeAg = '';
  try{ if(typeof getNomeAgenzia === 'function') _nomeAg = getNomeAgenzia() || ''; }catch(e){}

  /* [15 set 2026] TESTATA IN UNA RIGA. Prima il titolo, il selettore
     dell'anno, le linguette e il badge stavano su quattro righe diverse e
     metà larghezza restava vuota. Ora l'anno è dentro al titolo — è lì che
     lo si cerca — e tutti i comandi gli stanno a fianco. Questa pagina non
     è pensata per il telefono, quindi la riga può usare tutto lo spazio. */
  var _sottoDoc = (_ceDoc === 'costi') ? 'costi che si ripetono e scadenze già note'
    : (_ceDoc === 'ai') ? 'analisi dei numeri con l\'intelligenza artificiale'
    : (_ceDoc === 'mensile')
    ? (_ceMeseBase === 'cassa' ? 'mese per mese, denaro che si è mosso' : 'mese per mese, per competenza')
    : (_ceDoc === 'cassa')
    ? 'solo il denaro che si è mosso'
    : (_ceVista === 'effettivo' ? 'per competenza, solo voci registrate'
       : (_ceVista === 'provvisorio' ? 'per competenza, con proposte e previsioni'
          : 'effettivo e provvisorio a confronto'));

  /* [17 set 2026] PROSPETTIVA: agente o titolare (solo admin e manager),
     e con più agenti la scelta dell'agente da guardare */
  var _tit = (R.prospettiva === 'titolare');
  var _agenti = _ceAgentiTutti();
  var _barraPros = '';
  /* la scelta dell'agente è anch'essa riservata ad admin e manager: finché un
     utente dell'app non è legato alla sua scheda agente, un agente semplice
     potrebbe altrimenti aprire i numeri di un collega */
  if(false){   /* [2 ott 2026] i comandi sono passati nella testata */
    _barraPros = '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:-4px 0 12px">';
    if(_cePuoTitolare()){
      _barraPros += '<span style="font-size:0.74rem;font-weight:700;color:var(--text3);text-transform:uppercase;'
        + 'letter-spacing:.4px">Punto di vista</span>'
        + '<div class="ce-ling" style="flex-wrap:nowrap">'
        + [['agente','Agente'],['titolare','Titolare']].map(function(v){
            return '<button class="ce-l cnf' + (R.prospettiva === v[0] ? ' on' : '') + '" '
              + 'style="padding:5px 12px;font-size:0.78rem" onclick="_ceVaiPros(\'' + v[0] + '\')">'
              + v[1] + '</button>';
          }).join('') + '</div>';
    }
    if(!_tit && _agenti.length > 1){
      _barraPros += '<select class="fselect" style="width:auto;padding:5px 10px;font-size:0.8rem" '
        + 'onchange="_ceScegliAgente(this.value)">'
        + _agenti.map(function(a){
            return '<option value="' + _ceEsc(a.uuid) + '"' + (a.uuid === R.agenteUuid ? ' selected' : '') + '>'
              + _ceEsc(a.nome || 'agente senza nome') + '</option>';
          }).join('') + '</select>';
    }
    _barraPros += '<span style="font-size:0.76rem;color:var(--text3)">'
      + (_tit ? 'l\'agenzia: provvigioni intere come ricavo, quote nette degli agenti come costo'
              : 'l\'agente' + (R.agenteNome ? ' ' + _ceEsc(R.agenteNome) : '') + ': la sua quota come ricavo')
      + '</span></div>';
  }

  /* [2 ott 2026] TESTATA IN STILE "STATISTICHE & ANALYTICS", richiesta di
     Enzo: troppo spazio vuoto e scritte grandi. Ora: riquadro-icona e titolo
     normale (le classi ce-testa / ce-tit / ce-ling le colora il tema comune
     GX_TEMA_STAT), una riga di comandi e una riga sola di riepilogo. */
  var _segm = function(voci, attiva, fn, piccolo){
    return '<div class="ce-ling" style="flex-wrap:nowrap">' + voci.map(function(v){
      return '<button class="ce-l cnf' + (attiva === v[0] ? ' on' : '') + '"'
        + (piccolo ? ' style="padding:6px 12px!important;font-size:0.78rem!important"' : '')
        + ' onclick="' + fn + '(\'' + v[0] + '\')">' + v[1] + '</button>';
    }).join('') + '</div>';
  };
  var h = '<div class="ce-testa">'
    + '<div style="min-width:0"><div class="ce-tit">Bilancio Agenzia</div>'
    + '<div style="font-size:0.8rem;color:var(--text3);margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">'
    + (_nomeAg ? _ceEsc(_nomeAg) + ' · ' : '') + _sottoDoc + ' · aggiornato al ' + new Date().toLocaleDateString('it-IT') + '</div></div>'
    + '<div style="margin-left:auto;display:flex;align-items:center;gap:10px;flex-wrap:wrap;justify-content:flex-end">'
    + (_cePuoTitolare() ? _segm([['agente','Agente'],['titolare','Titolare']], R.prospettiva, '_ceVaiPros', true) : '')
    + ((_cePuoTitolare() && !_tit && _agenti.length > 1)
        ? '<select class="fselect" style="width:auto;padding:7px 10px;font-size:0.82rem" onchange="_ceScegliAgente(this.value)">'
          + _agenti.map(function(a){ return '<option value="' + _ceEsc(a.uuid) + '"' + (a.uuid === R.agenteUuid ? ' selected' : '') + '>' + _ceEsc(a.nome || 'agente senza nome') + '</option>'; }).join('')
          + '</select>' : '')
    + '<select class="fselect" title="Anno" style="width:auto;padding:7px 30px 7px 12px;font-size:0.9rem;font-weight:700" onchange="_ceCambiaAnno(this.value)">'
    + anni.map(function(x){ return '<option value="'+x+'"'+(x===_ceAnnoSel?' selected':'')+'>'+x+'</option>'; }).join('')
    + '</select></div></div>'
    + '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:14px">'
    + _segm([['economico','Conto economico'],['cassa','Incassi e pagamenti'],['mensile','Mese per mese'],['costi','Costi fissi'],['ai','Assistente AI']], _ceDoc, '_ceVaiDoc')
    + (_ceDoc === 'economico' ? '<div style="margin-left:auto">' + _segm([['effettivo','Effettivo'],['provvisorio','Provvisorio'],['confronto','Confronto']], _ceVista, '_ceVaiVista', true) + '</div>' : '')
    + '</div>';
  h += '<div class="ce-info">'
    + '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;color:var(--brand)"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg><span>'
    + (_tit
      ? 'Volume dell\'agenzia nel ' + R.anno + ': <b style="color:var(--text)">' + _ceE(R.gci)
        + '</b> su ' + R.quanteProv + ' provvigioni — agli agenti <b style="color:var(--text)">'
        + _ceE(R.quoteAgente) + '</b> netti'
        + (R.percDaStorico ? ', il ' + R.percAgente + '% del volume' : '')
        + ', all\'agenzia <b style="color:var(--text)">' + _ceE(_ceArr(R.gci - R.quoteAgente)) + '</b> prima delle spese.'
      : 'Volume generato per l\'agenzia nel ' + R.anno + ': <b style="color:var(--text)">' + _ceE(R.gci)
        + '</b> su ' + R.quanteProv + ' provvigioni — di cui a te <b style="color:var(--text)">'
        + _ceE(R.quoteAgente) + '</b>'
        + (R.percDaStorico ? ', il ' + R.percAgente + '% (calcolato sui tuoi affari di quest\'anno)' : '')
        + '.')
    + '</span></div>';

  /* [2 ott 2026] riquadri come Statistiche & Analytics: striscia colorata in
     alto, icona, numero grande e etichetta sotto. col = colore della
     striscia; il numero resta scuro, tranne utile e saldo (verde o rosso). */
  var CE_ICO_K = {
    su:'<polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/>',
    giu:'<polyline points="23 18 13.5 8.5 8.5 13.5 1 6"/><polyline points="17 18 23 18 23 12"/>',
    bil:'<line x1="12" y1="3" x2="12" y2="21"/><path d="M5 7h14M5 7l-3 7a3 3 0 006 0zM19 7l-3 7a3 3 0 006 0z"/>',
    eur:'<path d="M18 7a7 7 0 100 10"/><line x1="4" y1="10" x2="13" y2="10"/><line x1="4" y1="14" x2="13" y2="14"/>'
  };
  var card = function(tit, val, sot, col, ico, colVal){
    return '<div class="ce-card" style="color:' + col + '">'
      + '<div class="ce-kico">' + _ceIco(CE_ICO_K[ico || 'eur'], 18) + '</div>'
      + '<div class="val" style="color:' + (colVal || 'var(--text)') + '">€ ' + _ceE(val) + '</div>'
      + '<div class="et">' + tit + '</div>'
      + '<div class="sot">' + sot + '</div></div>';
  };
  var cE = R.totEff.utile >= 0 ? '#15803D' : '#B91C1C';
  var cP = R.totPrev.utile >= 0 ? '#15803D' : '#B91C1C';
  /* [15 set 2026] Nel conto economico i riquadri parlano di RISULTATO, non
     di saldi: "da incassare" è una partita aperta e sta nella cassa. */
  if(_ceDoc === 'mensile' || _ceDoc === 'costi' || _ceDoc === 'ai'){
    /* [2 ott 2026] queste linguette disegnano i loro riquadri */
  } else if(_ceDoc === 'economico'){
    /* [15 set 2026] I riquadri devono seguire la linguetta: prima mostravano
       sempre i totali dell'effettivo, quindi cambiando vista non si muoveva
       nulla e sembrava che il provvisorio non funzionasse. */
    var Tv = (_ceVista === 'provvisorio') ? R.totPrev : R.totEff;
    var sotto = (_ceVista === 'provvisorio')
      ? 'comprese proposte e previsioni' : 'solo voci registrate';
    if(_ceVista === 'confronto'){
      h += '<div class="ce-kpi">'
        + card('Entrate effettive', R.totEff.ricavi, 'solo voci registrate', '#16A34A', 'su')
        + card('Entrate provvisorie', R.totPrev.ricavi, 'con proposte e previsioni', '#D97706', 'su')
        + card('Utile effettivo', R.totEff.utile, 'solo voci registrate', '#2563EB', 'eur', cE)
        + card('Utile provvisorio', R.totPrev.utile, 'con proposte e previsioni', '#7C3AED', 'eur', cP)
        + '</div>';
    } else {
      h += '<div class="ce-kpi">'
        + card('Entrate', Tv.ricavi, (_tit ? 'provvigioni e altre entrate' : 'quote agente e altre entrate') + ' · ' + sotto, '#16A34A', 'su')
        + card('Uscite', Tv.costi, 'spese di struttura e imposte · ' + sotto, '#DC2626', 'giu')
        + card('Risultato ante imposte', Tv.anteImposte, 'entrate meno spese di struttura', '#D97706', 'bil')
        + card(_ceVista === 'provvisorio' ? 'Utile provvisorio' : 'Utile effettivo',
               Tv.utile, sotto, '#2563EB', 'eur', Tv.utile >= 0 ? '#15803D' : '#B91C1C')
        + '</div>';
    }
  } else {
    h += '<div class="ce-kpi">'
      + card('Entrato', R.cassa.incassato, 'incassato davvero nel ' + R.anno, '#16A34A', 'su')
      + card('Uscito', R.cassa.uscito, 'pagato davvero nel ' + R.anno, '#DC2626', 'giu')
      + card('Saldo', R.cassa.saldo, 'differenza fra i due', '#2563EB', 'eur',
             R.cassa.saldo >= 0 ? '#15803D' : '#B91C1C')
      + card('Da incassare', R.daIncassare, 'partite ancora aperte', '#D97706', 'bil')
      + '</div>';
  }

  h += (_ceDoc === 'costi') ? _ceCostiFissi(R)
       : (_ceDoc === 'ai') ? _ceAssistente(R)
       : (_ceDoc === 'mensile') ? _ceMensile(R)
       : (_ceDoc === 'cassa') ? _ceDocCassa(R)
       : ((_ceVista === 'confronto') ? _ceConfronto(R) : _ceProspetto(R));

  if(R.pipeline && (_ceDoc === 'economico' || _ceDoc === 'cassa')){
    h += '<div style="font-size:0.77rem;color:var(--text3);margin-top:10px;line-height:1.6">'
      + (R.prospettiva === 'titolare'
          ? 'Nel provvisorio, proposte e trattative entrano per la provvigione intera, e il costo degli '
            + 'agenti è stimato al ' + R.percAgente + '% del volume, come nelle provvigioni di quest\'anno'
          : 'Nel provvisorio, proposte e trattative sono convertite nella tua quota al '
            + R.percAgente + '%' + (R.percDaStorico ? ', percentuale ricavata dalle provvigioni di quest\'anno' : ''))
      + '. Il portafoglio senza proposte resta fuori: non si vende tutto.</div>';
  }
  if(R.avvisi.length){
    h += '<div style="margin-top:12px;background:#FEF9C3;border:1px solid #FDE68A;border-radius:12px;'
      + 'padding:11px 14px;font-size:0.81rem;color:#A16207;line-height:1.6">'
      + '<b>Cosa manca perché questo conto sia attendibile</b><br>'
      + R.avvisi.slice(0,6).map(function(x){ return '· ' + _ceEsc(x); }).join('<br>') + '</div>';
  }
  /* [15 set 2026] I controlli sono un'altra cosa dagli avvisi: non dicono che
     manca un dato, dicono che un dato NON TORNA. Riquadro rosso, apribile,
     assente quando è tutto in ordine. */
  if(R.controlli.length){
    h += '<details style="margin-top:12px;background:#FEE2E2;border:1px solid #FECACA;'
      + 'border-radius:12px;padding:11px 14px">'
      + '<summary style="cursor:pointer;font-size:0.84rem;font-weight:800;color:#B91C1C">'
      + R.controlli.length + (R.controlli.length === 1 ? ' dato da controllare' : ' dati da controllare')
      + '</summary>'
      + '<div style="margin-top:8px;font-size:0.81rem;color:#B91C1C;line-height:1.7">'
      + R.controlli.slice(0,20).map(function(c){
          return '· <b>' + _ceEsc(c.et) + '</b> — ' + _ceEsc(c.msg);
        }).join('<br>')
      + (R.controlli.length > 20 ? '<br><i>e altri ' + (R.controlli.length-20) + '</i>' : '')
      + '<div style="margin-top:8px;font-size:0.77rem;opacity:.85">'
      + 'Il bilancio si protegge da solo da queste anomalie, ma i dati restano storti '
      + 'nelle schede: conviene correggerli lì.</div></div></details>';
  }
  h += '<div style="font-size:0.76rem;color:var(--text3);margin-top:12px;line-height:1.6">'
    + (_ceDoc === 'costi'
        ? 'Costi fissi: ogni voce è una regola, i mesi si calcolano da lì. Agenzia e Business entrano nelle spese di struttura '
          + '(scadenze passate nell\'Effettivo, quelle future nel Provvisorio); i Personali restano fuori dall\'utile. '
        : _ceDoc === 'ai'
        ? 'L\'assistente riceve i totali del Bilancio, i mesi, i costi fissi e i dati da controllare: non riceve telefoni né indirizzi. '
        : _ceDoc === 'mensile'
        ? 'Mese per mese: gli stessi conti di "' + (_ceMeseBase === 'cassa' ? 'Incassi e pagamenti' : 'Conto economico (effettivo)')
          + '" divisi per la data di ogni voce; il totale dell\'anno è lo stesso. '
        : _ceDoc === 'economico'
        ? 'Conto economico per competenza: un affare conta nell\'anno in cui matura, anche se i '
          + 'soldi si muovono dopo. Gli incassi e i pagamenti stanno in "Incassi e pagamenti". '
          + 'Gli anticipi per il cliente pesano solo finché non vengono rimborsati: quando il '
          + 'cliente restituisce, la voce si azzera e sparisce da qui. '
        : 'Documento di cassa: conta solo il denaro che si è mosso davvero nel periodo. ')
    + 'Fatture e Incassi NF non compaiono: sono la forma documentale delle stesse provvigioni, '
    + 'contarle sarebbe contare due volte gli stessi soldi.</div>';

  corpo.innerHTML = h;
  try{ if(typeof window.__ceRedesignRender === 'function') window.__ceRedesignRender(); else if(typeof window.__ceAfterRender === 'function') window.__ceAfterRender(); }catch(e){ console.warn('[lead-bilancio-patch] after ceDisegna', e); }
}

window.apriContoEconomico = function(){
  chiudiContoEconomico();
  _ceAnnoSel = new Date().getFullYear();
  _ceCFMese = new Date().getMonth(); /* v251: a gennaio non riaprire Costi fissi su dicembre */
  try{ if(typeof window.__ceRegistroReset === 'function') window.__ceRegistroReset(); }catch(e){}
  _ceFormSez = null; _ceEditId = null;
  var w = document.createElement('div');
  w.id = 'ce-wrap';
  w.className='ce-rd-shell'; w.dataset.ceRedesign='224'; w.style.cssText = 'position:fixed;top:0;right:0;bottom:0;left:0!important;width:100%;max-width:100vw;box-sizing:border-box;z-index:9000;background:var(--bg);'
    + 'display:flex;flex-direction:column;overflow:hidden;transition:left .25s cubic-bezier(.4,0,.2,1)';
  w.innerHTML = '<div style="display:flex;align-items:center;gap:10px;padding:10px 14px;'
    + 'background:var(--bg2);border-bottom:1px solid var(--border);flex-shrink:0">'
    + '<button onclick="chiudiContoEconomico()" class="btn btn-outline btn-sm" '
    + 'style="display:inline-flex;align-items:center;gap:6px">'
    + '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" '
    + 'stroke-linecap="round" stroke-linejoin="round"><line x1="19" y1="12" x2="5" y2="12"/>'
    + '<polyline points="12 19 5 12 12 5"/></svg> Chiudi</button>'
    + '<div style="font-weight:800;color:var(--text);font-size:0.95rem">Bilancio Agenzia</div>'
    + '<div style="margin-left:auto;display:flex;gap:8px">'
    + '<button class="btn btn-outline btn-sm" onclick="ceStampa()" '
    + 'style="display:inline-flex;align-items:center;gap:6px">'
    + '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" '
    + 'stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 6 2 18 2 18 9"/>'
    + '<path d="M6 18H4a2 2 0 01-2-2v-5a2 2 0 012-2h16a2 2 0 012 2v5a2 2 0 01-2 2h-2"/>'
    + '<rect x="6" y="14" width="12" height="8"/></svg> Stampa</button>'
    + '<button class="btn btn-outline btn-sm" onclick="ceEsportaExcel()" '
    + 'style="display:inline-flex;align-items:center;gap:6px">'
    + '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" '
    + 'stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/>'
    + '<polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg> Excel</button>'
    + '</div></div>'
    + '<style>' + CE_CSS + '</style>'
    + '<div class="ce-rd-scroll" style="flex:1;overflow:auto;overflow-x:hidden;padding:8px 12px;box-sizing:border-box"><div id="ce-corpo" class="ce-doc"></div></div>';
  document.body.appendChild(w);
  /* [15 set 2026] _ceSeguiMenu vive nel monolite, non qui. Chiamarla per nome
     nudo funziona finché esiste come globale, ma se mancasse sarebbe un
     ReferenceError e la finestra non si aprirebbe proprio. Meglio il controllo,
     come fa già il modulo Obiettivi: al massimo il riquadro copre il menu. */
  try{ if(typeof window._ceSeguiMenu === 'function') window._ceSeguiMenu(w); }catch(e){}
  ceDisegna();
};


/* ════════════════════════════════════════════════════════════════════════
   MESE PER MESE                                               [2 ott 2026]
   ------------------------------------------------------------------------
   Richiesta di Enzo: ricavi e costi di ogni mese, come nel programma
   concorrente, col confronto con l'anno prima.
   Scelte di Enzo: interruttore Competenza / Cassa, terza linguetta, clic su
   un mese = le voci di quel mese.
   NESSUN CONTO NUOVO: si parte dal risultato di ceCalcola (lo stesso delle
   altre due linguette) e si divide ogni voce per la sua data. Così il totale
   dell'anno qui è per costruzione quello del Conto economico o di Incassi e
   pagamenti. Ciò che non ha un mese (le voci a mano hanno solo l'anno) va
   nella riga "Senza mese" invece di essere spalmato a caso; se qualcosa non
   quadrasse, la differenza finisce lì con la sua etichetta, mai nascosta.
   ════════════════════════════════════════════════════════════════════════ */
var _ceMeseBase = 'competenza';     /* competenza | cassa */
var _ceMeseAperto = -1;             /* mese con le voci aperte (0-11, 12 = senza mese) */
var CE_MESI = ['Gennaio','Febbraio','Marzo','Aprile','Maggio','Giugno','Luglio','Agosto','Settembre','Ottobre','Novembre','Dicembre'];
var CE_COL_RIC = '#16A34A', CE_COL_COS = '#DC2626', CE_COL_UT = '#2563EB';

function _ceMeseDati(R, base){
  var M = [];
  for(var i = 0; i < 13; i++) M.push({ric:0, cos:0, voci:[]});
  var metti = function(lato, data, imp, voce){
    imp = _ceN(imp);
    if(Math.abs(imp) < 0.005) return;
    var d = objCeData(data);
    var k = (d && d.anno === R.anno && d.mese >= 1 && d.mese <= 12) ? d.mese - 1 : 12;
    if(k === 12 && d && d.anno !== R.anno && !voce.nota) voce.nota = 'data del ' + d.anno;
    M[k][lato] = _ceArr(M[k][lato] + imp);
    voce.lato = lato; voce.imp = _ceArr(imp); voce.data = data || '';
    M[k].voci.push(voce);
  };
  var attesi = {ric:0, cos:0};
  if(base === 'cassa'){
    var C = R.cassaDet || {}, tit = (R.prospettiva === 'titolare');
    var lista = function(arr, lato, sezNome){
      (arr || []).forEach(function(x){ if(x) metti(lato, x.data, x.imp, {et:x.et, sez:sezNome, nota:x.nota || ''}); });
    };
    if(tit) lista(C.clienti, 'ric', 'Provvigioni incassate dai clienti');
    else lista(C.quote, 'ric', 'Quote agente incassate');
    lista(C.altreEntrate, 'ric', 'Altre entrate');
    lista(C.trattenute, 'cos', 'Trattenute ufficio');
    lista(C.agenti, 'cos', 'Compensi agli agenti');
    lista(C.struttura, 'cos', 'Spese di struttura');
    lista(C.imposte, 'cos', 'F24 versati');
    var aM = (R.cassa && R.cassa.aMano) || {};
    Object.keys(aM).forEach(function(sez){
      if(sez === 'diretti') return;            /* anticipi: fuori da entrato e uscito */
      var o = null; (R.sezioni || []).forEach(function(x){ if(x.id === sez) o = x; });
      var lato = (o && o.lato === 'entrate') ? 'ric' : 'cos';
      (aM[sez].det || []).forEach(function(d){
        metti(lato, d.data || '', d.imp, {et:d.et, sez:(o ? o.nome || o.titolo || sez : sez), nota:(d.data ? 'voce inserita a mano' : 'voce a mano: ha solo l\'anno')});
      });
    });
    attesi.ric = _ceN(R.cassa && R.cassa.incassato);
    attesi.cos = _ceN(R.cassa && R.cassa.uscito);
  } else {
    (R.sezioni || []).forEach(function(x){
      var lato = (x.lato === 'entrate') ? 'ric' : 'cos';
      var sezNome = (typeof _ceNomeSez === 'function') ? _ceNomeSez(x.id) : (x.nome || x.id);
      ((R.eff[x.id] || {}).righe || []).forEach(function(r){
        var dir = (x.id === 'diretti');
        var val = dir ? _ceN(r.impAperto) : _ceN(r.imp);
        if(Math.abs(val) < 0.005) return;
        var det = (dir ? r.detAperto : r.det) || [];
        var top = det.filter(function(d){ return d && !d.liv && !d.saldo; });
        var somma = 0; top.forEach(function(d){ somma += _ceN(d.imp); });
        if(top.length && Math.abs(somma - val) < 0.02){
          top.forEach(function(d){
            metti(lato, d.data, d.imp, {et:d.et, sez:sezNome, voce:r.et, nota:d.nota || ''});
          });
        } else {
          metti(lato, '', val, {et:r.et, sez:sezNome, nota:(r.voceId ? 'voce a mano senza data' : 'senza data')});
        }
      });
    });
    attesi.ric = _ceN(R.totEff && R.totEff.ricavi);
    attesi.cos = _ceN(R.totEff && R.totEff.costi);
  }
  var tot = {ric:0, cos:0};
  M.forEach(function(m){ tot.ric += m.ric; tot.cos += m.cos; });
  ['ric', 'cos'].forEach(function(l){
    var diff = _ceArr(attesi[l] - tot[l]);
    if(Math.abs(diff) > 0.009){
      M[12][l] = _ceArr(M[12][l] + diff);
      M[12].voci.push({lato:l, imp:diff, data:'', et:'Differenza non attribuibile a un mese', sez:'', nota:'controllo dei totali'});
      tot[l] += diff;
    }
  });
  M.forEach(function(m){ m.ut = _ceArr(m.ric - m.cos); });
  return {mesi:M, ric:_ceArr(tot.ric), cos:_ceArr(tot.cos), ut:_ceArr(tot.ric - tot.cos)};
}

function _ceMesePerc(a, b){        /* variazione % di a rispetto a b */
  if(!b || Math.abs(b) < 0.005) return null;
  return Math.round((a - b) / Math.abs(b) * 1000) / 10;
}
function _ceMeseVar(a, b, inverti){
  var p = _ceMesePerc(a, b);
  if(p === null) return '<span style="color:var(--text3)">—</span>';
  var buono = inverti ? p <= 0 : p >= 0;
  var col = (p === 0) ? 'var(--text3)' : (buono ? '#15803D' : '#B91C1C');
  return '<span style="color:' + col + ';font-weight:700">' + (p > 0 ? '+' : '') + String(p).replace('.', ',') + '%</span>';
}

var CE_MESE_CSS = ''
  + '#ce-wrap .cm-kpi{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-bottom:14px}'
  + '#ce-wrap .cm-k{background:#fff;border:1px solid var(--border);border-radius:12px;padding:9px 12px;height:auto;min-height:0;position:relative;overflow:hidden}'
  + '#ce-wrap .cm-k::before{content:"";position:absolute;top:0;left:0;right:0;height:3px;background:var(--c)}'
  + '#ce-wrap .cm-k .v{font-size:1.5rem;font-weight:800;letter-spacing:-.04em;line-height:1.1;color:var(--text);font-variant-numeric:tabular-nums}'
  + '#ce-wrap .cm-k .e{font-size:0.78rem;font-weight:600;color:var(--text2);margin-top:4px}'
  + '#ce-wrap .cm-k .s{font-size:0.72rem;color:var(--text3);margin-top:0;line-height:1.25}'
  + '#ce-wrap .cm-box{background:#fff;border:1px solid var(--border);border-radius:14px;overflow:hidden;margin-bottom:14px}'
  + '#ce-wrap .cm-hd{display:flex;align-items:center;gap:10px;padding:13px 18px;border-bottom:1px solid var(--border);font-size:0.95rem;font-weight:700;color:var(--text);flex-wrap:wrap}'
  + '#ce-wrap .cm-hd .pt{width:9px;height:9px;border-radius:50%;background:var(--c,#2563EB)}'
  + '#ce-wrap .cm-leg{margin-left:auto;display:flex;gap:14px;font-size:0.76rem;font-weight:600;color:var(--text2)}'
  + '#ce-wrap .cm-leg i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:5px;vertical-align:-1px}'
  + '#ce-wrap .cm-tab{width:100%;border-collapse:collapse;font-size:0.86rem}'
  + '#ce-wrap .cm-tab th{font-size:0.74rem;font-weight:600;color:var(--text2);text-align:right;padding:10px 14px;border-bottom:1px solid var(--border);background:#F8FAFC;white-space:nowrap}'
  + '#ce-wrap .cm-tab th:first-child,#ce-wrap .cm-tab td:first-child{text-align:left}'
  + '#ce-wrap .cm-tab td{padding:10px 14px;border-bottom:1px solid var(--border);text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}'
  + '#ce-wrap .cm-tab tr.m{cursor:pointer}'
  + '#ce-wrap .cm-tab tr.m:hover td{background:#FAFBFF}'
  + '#ce-wrap .cm-tab tr.m.on td{background:#EFF6FF}'
  + '#ce-wrap .cm-tab tr.fut td{color:var(--text3)}'
  + '#ce-wrap .cm-tab tr.tot td{font-weight:800;background:#F8FAFC;border-bottom:none}'
  + '#ce-wrap .cm-tab .zero{color:var(--text4,#CBD5E1)}'
  + '#ce-wrap .cm-tab .fr{display:inline-block;width:14px;color:var(--text3);font-size:0.7rem}'
  + '#ce-wrap .cm-voci td{background:#FBFCFE;padding:0 14px 12px}'
  + '#ce-wrap .cm-v{display:grid;grid-template-columns:1fr 1fr;gap:12px;padding-top:10px}'
  + '#ce-wrap .cm-v h5{margin:0 0 6px;font-size:0.78rem;font-weight:700}'
  + '#ce-wrap .cm-vr{display:flex;justify-content:space-between;gap:10px;padding:5px 0;border-bottom:1px dotted var(--border);font-size:0.8rem;white-space:normal;text-align:left}'
  + '#ce-wrap .cm-vr small{display:block;color:var(--text3);font-size:0.72rem}'
  + '#ce-wrap .cm-vr b{white-space:nowrap;font-variant-numeric:tabular-nums}'
  + '#ce-wrap .cm-sw{display:inline-flex;background:#F1F5F9;border-radius:10px;padding:4px;gap:2px}'
  + '#ce-wrap .cm-sw button{border:none;background:transparent;border-radius:7px;padding:7px 14px;font-size:0.82rem;font-weight:600;color:var(--text3);cursor:pointer;font-family:inherit}'
  + '#ce-wrap .cm-sw button.on{background:#fff;color:var(--brand-dark,#1D4ED8);box-shadow:0 1px 3px rgba(15,23,42,.10)}'
  + '#ce-wrap .cm-scroll{overflow-x:auto}'
  + 'body.dark-mode #ce-wrap .cm-k,body.dark-mode #ce-wrap .cm-box{background:var(--bg2)}'
  + 'body.dark-mode #ce-wrap .cm-tab th,body.dark-mode #ce-wrap .cm-tab tr.tot td,body.dark-mode #ce-wrap .cm-voci td{background:rgba(255,255,255,.04)}'
  + 'body.dark-mode #ce-wrap .cm-sw{background:rgba(255,255,255,.06)}'
  + 'body.dark-mode #ce-wrap .cm-sw button.on{background:rgba(255,255,255,.12);color:#93C5FD}'
  + '@media(max-width:820px){#ce-wrap .cm-kpi{grid-template-columns:repeat(2,minmax(0,1fr))}#ce-wrap .cm-v{grid-template-columns:1fr}}';

/* grafico a barre: ricavi e costi affiancati, utile come punto */
function _ceMeseGrafico(A, P, anno, prevCos){
  var W = 960, H = 260, sx = 64, dx = 12, top = 16, bot = 30;
  var max = 0, min = 0;
  for(var i = 0; i < 12; i++){
    var m = A.mesi[i];
    max = Math.max(max, m.ric, m.cos, m.ut, (prevCos ? prevCos[i] : 0)); min = Math.min(min, m.ut);
  }
  if(max <= 0 && min >= 0) return '<div style="padding:38px 18px;text-align:center;color:var(--text3);font-size:0.86rem">Nessun movimento con una data nel ' + anno + '.</div>';
  var passo = function(v){ var p = Math.pow(10, Math.floor(Math.log10(v || 1))); var n = v / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p; };
  var tick = passo((max - min) / 4);
  max = Math.ceil(max / tick) * tick; min = Math.floor(min / tick) * tick;
  if(max === min) max = min + tick;
  var y = function(v){ return top + (H - top - bot) * (max - v) / (max - min); };
  var gw = (W - sx - dx) / 12, bw = Math.min(22, gw * 0.3);
  var s = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" style="display:block;max-height:300px" font-family="inherit">';
  for(var t = min; t <= max + 0.001; t += tick){
    var yy = y(t);
    s += '<line x1="' + sx + '" x2="' + (W - dx) + '" y1="' + yy + '" y2="' + yy + '" stroke="' + (t === 0 ? '#94A3B8' : '#E2E8F0') + '" stroke-width="1"/>'
      + '<text x="' + (sx - 8) + '" y="' + (yy + 4) + '" text-anchor="end" font-size="11" fill="#64748B">'
      + (Math.abs(t) >= 1000 ? (t / 1000).toLocaleString('it-IT', {maximumFractionDigits:1}) + 'k' : Math.round(t)) + '</text>';
  }
  var pts = [];
  for(var k = 0; k < 12; k++){
    var M = A.mesi[k], cx = sx + gw * k + gw / 2, y0 = y(0);
    var bar = function(x, v, col, et){
      if(v <= 0) return '';
      return '<rect x="' + x + '" y="' + y(v) + '" width="' + bw + '" height="' + Math.max(1, y0 - y(v)) + '" rx="3" fill="' + col + '"><title>' + et + ' ' + CE_MESI[k] + ': ' + _ceE(v) + '</title></rect>';
    };
    s += bar(cx - bw - 1, M.ric, CE_COL_RIC, 'Ricavi') + bar(cx + 1, M.cos, CE_COL_COS, 'Costi');
    /* [2 ott 2026] costi fissi già previsti nei mesi che verranno: barra chiara */
    if(prevCos && prevCos[k] > 0 && !M.cos){
      s += '<rect x="' + (cx + 1) + '" y="' + y(prevCos[k]) + '" width="' + bw + '" height="' + Math.max(1, y0 - y(prevCos[k])) + '" rx="3" fill="' + CE_COL_COS + '" opacity=".22" stroke="' + CE_COL_COS + '" stroke-dasharray="3 2"><title>Costi fissi previsti ' + CE_MESI[k] + ': ' + _ceE(prevCos[k]) + '</title></rect>';
    }
    if(P){
      var pu = P.mesi[k].ut;
      if(Math.abs(pu) > 0.005) s += '<line x1="' + (cx - bw - 4) + '" x2="' + (cx + bw + 4) + '" y1="' + y(pu) + '" y2="' + y(pu) + '" stroke="#94A3B8" stroke-width="2" stroke-dasharray="3 2"><title>Utile ' + CE_MESI[k] + ' ' + (anno - 1) + ': ' + _ceE(pu) + '</title></line>';
    }
    if(M.ric || M.cos) pts.push([cx, y(M.ut), M.ut, k]);
    s += '<text x="' + cx + '" y="' + (H - 10) + '" text-anchor="middle" font-size="11" fill="#64748B">' + CE_MESI[k].slice(0, 3) + '</text>';
  }
  if(pts.length > 1) s += '<polyline points="' + pts.map(function(p){ return p[0] + ',' + p[1]; }).join(' ') + '" fill="none" stroke="' + CE_COL_UT + '" stroke-width="1.5" opacity=".5"/>';
  pts.forEach(function(p){
    s += '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="4" fill="#fff" stroke="' + CE_COL_UT + '" stroke-width="2"><title>Utile ' + CE_MESI[p[3]] + ': ' + _ceE(p[2]) + '</title></circle>';
  });
  return s + '</svg>';
}

function _ceMensile(R){
  var A = _ceMeseDati(R, _ceMeseBase);
  var P = null;
  try{ P = _ceMeseDati(ceCalcola(R.anno - 1), _ceMeseBase); }catch(e){ console.warn('[Bilancio] anno prima KO:', e); }
  var cassa = (_ceMeseBase === 'cassa'), ap = R.anno - 1;
  var etR = cassa ? 'Entrato' : 'Ricavi', etC = cassa ? 'Uscito' : 'Costi', etU = cassa ? 'Saldo' : 'Utile';
  var oggi = new Date(), meseOggi = (oggi.getFullYear() === R.anno) ? oggi.getMonth() : (oggi.getFullYear() > R.anno ? 11 : -1);

  var h = '<style>' + CE_MESE_CSS + '</style>';
  h += '<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px">'
    + '<div class="cm-sw">'
    + [['competenza', 'Competenza'], ['cassa', 'Cassa']].map(function(v){
        return '<button class="' + (_ceMeseBase === v[0] ? 'on' : '') + '" onclick="_ceMeseVaiBase(\'' + v[0] + '\')">' + v[1] + '</button>';
      }).join('') + '</div>'
    + '<span style="font-size:0.78rem;color:var(--text3)">'
    + (cassa ? 'il denaro entrato e uscito, mese per mese' : 'ogni affare e ogni spesa nel mese della sua data, anche se non ancora pagati')
    + '</span></div>';

  var prevTot = 0; (R.cfPrevMesi || []).forEach(function(v){ prevTot += v; }); prevTot = _ceArr(prevTot);
  var PE = R.personali || {voci:0}, conPers = PE.voci > 0;
  var persMesi = conPers ? (cassa ? PE.mesiCassa : PE.mesi) : null;
  var persTot = 0; (persMesi || []).forEach(function(v){ persTot += v; }); persTot = _ceArr(persTot);
  var marg = (A.ric > 0.005) ? Math.round(A.ut / A.ric * 1000) / 10 : null;
  var margP = (P && P.ric > 0.005) ? Math.round(P.ut / P.ric * 1000) / 10 : null;
  var k = function(et, val, col, sotto){
    return '<div class="cm-k" style="--c:' + col + '"><div class="v"' + (col === '#B91C1C' ? ' style="color:#B91C1C"' : '') + '>' + val + '</div><div class="e">' + et + '</div><div class="s">' + sotto + '</div></div>';
  };
  var vs = function(a, b, inv){ return P ? 'vs ' + ap + ': ' + _ceMeseVar(a, b, inv) + ' <span style="color:var(--text3)">(' + _ceE(b) + ')</span>' : '&nbsp;'; };
  h += '<div class="cm-kpi">'
    + k(etR, '€ ' + _ceE(A.ric), CE_COL_RIC, vs(A.ric, P && P.ric))
    + k(etC, '€ ' + _ceE(A.cos), CE_COL_COS, vs(A.cos, P && P.cos, true)
        + (prevTot > 0 ? '<br>+ € ' + _ceE(prevTot) + ' di costi fissi già previsti' : ''))
    + k(etU, '€ ' + _ceE(A.ut), A.ut >= 0 ? CE_COL_UT : '#B91C1C', vs(A.ut, P && P.ut))
    + k('Margine %', marg === null ? '—' : String(marg).replace('.', ',') + '%', '#7C3AED',
        margP === null ? (cassa ? 'saldo su entrato' : 'utile sui ricavi') : ap + ': ' + String(margP).replace('.', ',') + '%')
    + '</div>';
  /* [2 ott 2026] spese personali: fuori dall'utile, ma accanto */
  if(conPers){
    var resta = _ceArr(A.ut - persTot), mesiPass = Math.max(1, Math.min(12, (meseOggi < 0 ? 12 : meseOggi + 1)));
    var persAnno = _ceArr(PE.eff + PE.prev);
    h += '<div class="cm-box" style="padding:12px 18px;display:flex;flex-wrap:wrap;gap:8px 26px;font-size:0.84rem;color:var(--text2)">'
      + '<span><b style="color:#7C3AED">Spese personali</b> ' + (cassa ? 'pagate' : 'fino a oggi') + ': <b style="color:var(--text)">€ ' + _ceE(persTot) + '</b></span>'
      + '<span>Ti resta dopo le spese personali: <b style="color:' + (resta >= 0 ? '#15803D' : '#B91C1C') + '">€ ' + _ceE(resta) + '</b></span>'
      + '<span>Per coprirle ti servono in media <b style="color:var(--text)">€ ' + _ceE(_ceArr(persAnno / 12)) + '</b> di ' + etU.toLowerCase() + ' al mese</span>'
      + '</div>';
  }

  h += '<div class="cm-box"><div class="cm-hd"><span class="pt" style="--c:' + CE_COL_UT + '"></span>' + etR + ' e ' + etC.toLowerCase() + ' per mese'
    + '<div class="cm-leg"><span><i style="background:' + CE_COL_RIC + '"></i>' + etR + '</span><span><i style="background:' + CE_COL_COS + '"></i>' + etC + '</span>'
    + '<span><i style="background:#fff;border:2px solid ' + CE_COL_UT + ';border-radius:50%;width:8px;height:8px"></i>' + etU + '</span>'
    + (P ? '<span><i style="background:repeating-linear-gradient(90deg,#94A3B8 0 3px,transparent 3px 5px);height:3px;vertical-align:2px"></i>' + etU + ' ' + ap + '</span>' : '')
    + (prevTot > 0 ? '<span><i style="background:' + CE_COL_COS + ';opacity:.25"></i>Costi previsti</span>' : '')
    + '</div></div><div style="padding:12px 14px 6px">' + _ceMeseGrafico(A, P, R.anno, prevTot > 0 ? R.cfPrevMesi : null) + '</div></div>';

  var cella = function(v, col){ return Math.abs(v) < 0.005 ? '<span class="zero">—</span>' : '<span' + (col ? ' style="color:' + col + '"' : '') + '>' + _ceE(v) + '</span>'; };
  var righe = '';
  var cumU = 0;
  for(var i = 0; i < 13; i++){
    var M = A.mesi[i];
    if(i === 12 && !M.voci.length) continue;
    var Pm = P ? P.mesi[i] : null;
    var fut = (i < 12 && i > meseOggi && !M.ric && !M.cos);
    var aperto = (_ceMeseAperto === i);
    var mm = (M.ric > 0.005) ? String(Math.round(M.ut / M.ric * 1000) / 10).replace('.', ',') + '%' : '<span class="zero">—</span>';
    if(i < 12) cumU = _ceArr(cumU + M.ut);
    righe += '<tr class="m' + (aperto ? ' on' : '') + (fut ? ' fut' : '') + '" onclick="_ceMeseApri(' + i + ')">'
      + '<td><span class="fr">' + (M.voci.length ? (aperto ? '▾' : '▸') : '') + '</span>' + (i === 12 ? 'Senza mese' : CE_MESI[i]) + '</td>'
      + '<td>' + cella(M.ric, CE_COL_RIC) + '</td>'
      + '<td>' + ((i < 12 && !M.cos && R.cfPrevMesi && R.cfPrevMesi[i] > 0)
            ? '<span style="color:var(--text3);font-style:italic" title="costi fissi previsti">prev. ' + _ceE(R.cfPrevMesi[i]) + '</span>'
            : cella(M.cos, CE_COL_COS)) + '</td>'
      + '<td style="font-weight:700">' + cella(M.ut, M.ut < 0 ? '#B91C1C' : '') + '</td>'
      + '<td>' + mm + '</td>'
      + '<td>' + (i < 12 && !fut ? cella(cumU) : '') + '</td>'
      /* un mese che deve ancora venire non si confronta: sarebbe un -100% finto */
      + (conPers ? (i < 12
            ? '<td>' + ((!persMesi[i] && PE.mesiPrev[i] > 0) ? '<span style="color:var(--text3);font-style:italic">prev. ' + _ceE(PE.mesiPrev[i]) + '</span>' : cella(persMesi[i], '#7C3AED')) + '</td>'
              + '<td>' + (fut ? '' : cella(_ceArr(M.ut - persMesi[i]), (M.ut - persMesi[i]) < 0 ? '#B91C1C' : '')) + '</td>'
            : '<td></td><td></td>') : '')
      + (P ? '<td>' + cella(Pm.ut) + '</td><td>' + (fut || (Math.abs(M.ut) < 0.005 && Math.abs(Pm.ut) < 0.005) ? '<span class="zero">—</span>' : _ceMeseVar(M.ut, Pm.ut)) + '</td>' : '')
      + '</tr>';
    if(aperto) righe += '<tr class="cm-voci"><td colspan="' + ((P ? 8 : 6) + (conPers ? 2 : 0)) + '">' + _ceMeseVoci(M, etR, etC) + '</td></tr>';
  }
  righe += '<tr class="tot"><td>Totale ' + R.anno + '</td><td>' + _ceE(A.ric) + '</td><td>' + _ceE(A.cos) + '</td><td>' + _ceE(A.ut) + '</td>'
    + '<td>' + (marg === null ? '—' : String(marg).replace('.', ',') + '%') + '</td><td></td>'
    + (conPers ? '<td>' + _ceE(persTot) + '</td><td>' + _ceE(_ceArr(A.ut - persTot)) + '</td>' : '')
    + (P ? '<td>' + _ceE(P.ut) + '</td><td>' + _ceMeseVar(A.ut, P.ut) + '</td>' : '') + '</tr>';
  h += '<div class="cm-box"><div class="cm-hd"><span class="pt" style="--c:#0F172A"></span>Il ' + R.anno + ' mese per mese'
    + '<span style="margin-left:auto;font-size:0.76rem;font-weight:500;color:var(--text3)">clicca un mese per vedere le voci</span></div>'
    + '<div class="cm-scroll"><table class="cm-tab"><thead><tr><th>Mese</th><th>' + etR + '</th><th>' + etC + '</th><th>' + etU + '</th><th>Margine</th><th>' + etU + ' progressivo</th>'
    + (conPers ? '<th>Personali</th><th>Ti resta</th>' : '')
    + (P ? '<th>' + etU + ' ' + ap + '</th><th>vs ' + ap + '</th>' : '') + '</tr></thead><tbody>' + righe + '</tbody></table></div></div>';

  var nota = [];
  if(A.mesi[12].voci.length) nota.push('"Senza mese" raccoglie le voci che hanno solo l\'anno (quelle inserite a mano nel Bilancio) o una data fuori dal ' + R.anno + ': contano nel totale ma non in un mese.');
  if(cassa) nota.push(R.prospettiva === 'titolare'
    ? 'In cassa le provvigioni pagate dai clienti stanno nel mese della data della provvigione: è la data che usa anche "Incassi e pagamenti".'
    : 'In cassa le tue quote stanno nel mese della data della provvigione (rogito o proposta): il gestionale non registra il giorno in cui l\'agenzia ti paga.');
  else nota.push('Competenza, solo voci registrate (come "Effettivo"): proposte e trattative in corso non hanno un mese e restano nel Provvisorio del Conto economico.');
  h += '<div style="font-size:0.76rem;color:var(--text3);line-height:1.6">' + nota.join(' ') + '</div>';
  return h;
}

function _ceMeseVoci(M, etR, etC){
  var col = function(lato, tit, colr){
    var V = M.voci.filter(function(v){ return v.lato === lato; })
      .sort(function(a, b){ return String(a.data || '').localeCompare(String(b.data || '')) || (b.imp - a.imp); });
    if(!V.length) return '<div><h5 style="color:' + colr + '">' + tit + '</h5><div style="font-size:0.8rem;color:var(--text3)">nessuna voce</div></div>';
    return '<div><h5 style="color:' + colr + '">' + tit + '</h5>' + V.map(function(v){
      var sotto = [v.data ? _ceData(v.data) : '', v.sez, v.voce && v.voce !== v.et && v.voce !== v.sez ? v.voce : '', v.nota].filter(Boolean).join(' · ');
      return '<div class="cm-vr"><span>' + _ceEsc(v.et) + (sotto ? '<small>' + _ceEsc(sotto) + '</small>' : '') + '</span><b>' + _ceE(v.imp) + '</b></div>';
    }).join('') + '</div>';
  };
  return '<div class="cm-v">' + col('ric', etR, CE_COL_RIC) + col('cos', etC, CE_COL_COS) + '</div>';
}

window._ceMeseVaiBase = function(b){ _ceMeseBase = b; _ceMeseAperto = -1; ceDisegna(); };
window._ceMeseApri = function(i){ _ceMeseAperto = (_ceMeseAperto === i) ? -1 : i; ceDisegna(); };

/* righe per Excel e stampa: le stesse cifre della tabella */
function _ceMeseRighe(){
  var R = ceCalcola(_ceAnnoSel), A = _ceMeseDati(R, _ceMeseBase), P = null;
  try{ P = _ceMeseDati(ceCalcola(_ceAnnoSel - 1), _ceMeseBase); }catch(e){}
  var out = [];
  for(var i = 0; i < 13; i++){
    var M = A.mesi[i]; if(i === 12 && !M.voci.length) continue;
    out.push({mese:(i === 12 ? 'Senza mese' : CE_MESI[i]), ric:M.ric, cos:M.cos, ut:M.ut, utP:(P ? P.mesi[i].ut : null)});
  }
  return {R:R, A:A, P:P, righe:out};
}
function _ceMeseExcel(){
  var X = _ceMeseRighe(), cassa = (_ceMeseBase === 'cassa'), ap = _ceAnnoSel - 1;
  var head = ['Mese', cassa ? 'Entrato' : 'Ricavi', cassa ? 'Uscito' : 'Costi', cassa ? 'Saldo' : 'Utile'].concat(X.P ? [(cassa ? 'Saldo ' : 'Utile ') + ap] : []);
  var aoa = [['Bilancio ' + _ceAnnoSel + ' — mese per mese (' + (cassa ? 'cassa' : 'competenza') + ')'], [], head];
  X.righe.forEach(function(r){ aoa.push([r.mese, r.ric, r.cos, r.ut].concat(X.P ? [r.utP] : [])); });
  aoa.push(['Totale', X.A.ric, X.A.cos, X.A.ut].concat(X.P ? [X.P.ut] : []));
  var wb = XLSX.utils.book_new(), ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [{wch:14}, {wch:14}, {wch:14}, {wch:14}, {wch:14}];
  XLSX.utils.book_append_sheet(wb, ws, 'Mese per mese');
  try{ XLSX.writeFile(wb, 'bilancio-mensile-' + _ceAnnoSel + '.xlsx'); }catch(e){ console.warn('[Bilancio] Excel KO:', e); }
}
function _ceMeseStampa(){
  var X = _ceMeseRighe(), cassa = (_ceMeseBase === 'cassa'), ap = _ceAnnoSel - 1;
  var e = function(v){ return v === null ? '' : _ceE(v); };
  var th = '<th>Mese</th><th>' + (cassa ? 'Entrato' : 'Ricavi') + '</th><th>' + (cassa ? 'Uscito' : 'Costi') + '</th><th>' + (cassa ? 'Saldo' : 'Utile') + '</th>' + (X.P ? '<th>' + ap + '</th>' : '');
  var tb = X.righe.map(function(r){ return '<tr><td>' + r.mese + '</td><td>' + e(r.ric) + '</td><td>' + e(r.cos) + '</td><td>' + e(r.ut) + '</td>' + (X.P ? '<td>' + e(r.utP) + '</td>' : '') + '</tr>'; }).join('')
    + '<tr class="t"><td>Totale</td><td>' + e(X.A.ric) + '</td><td>' + e(X.A.cos) + '</td><td>' + e(X.A.ut) + '</td>' + (X.P ? '<td>' + e(X.P.ut) + '</td>' : '') + '</tr>';
  var w = window.open('', '_blank');
  if(!w){ try{ dlgAlert('Il browser ha bloccato la finestra di stampa.', ''); }catch(err){} return; }
  w.document.write('<!doctype html><html><head><meta charset="utf-8"><title>Bilancio ' + _ceAnnoSel + ' mese per mese</title><style>'
    + 'body{font-family:system-ui,sans-serif;margin:28px;color:#0F172A}h1{font-size:18px;margin:0 0 4px}p{color:#64748B;font-size:12px;margin:0 0 14px}'
    + 'table{width:100%;border-collapse:collapse;font-size:12px}th,td{padding:7px 10px;border-bottom:1px solid #E2E8F0;text-align:right}th:first-child,td:first-child{text-align:left}'
    + 'th{background:#F1F5F9}tr.t td{font-weight:800;border-top:2px solid #0F172A}</style></head><body>'
    + '<h1>Bilancio ' + _ceAnnoSel + ' — mese per mese</h1><p>' + (cassa ? 'Cassa: denaro entrato e uscito' : 'Competenza: voci registrate') + ' · stampato il ' + new Date().toLocaleDateString('it-IT') + '</p>'
    + '<table><thead><tr>' + th + '</tr></thead><tbody>' + tb + '</tbody></table></body></html>');
  w.document.close();
  setTimeout(function(){ try{ w.print(); }catch(err){} }, 300);
}

/* ════════════════════════════════════════════════════════════════════════
   COSTI FISSI — la linguetta                                  [2 ott 2026]
   Come il programma concorrente (Agenzia / Business / Personali, mese
   scelto in alto, riquadri per categoria), ma ogni voce è una regola:
   niente "copia dal mese precedente", i mesi si calcolano da soli.
   ════════════════════════════════════════════════════════════════════════ */
var _ceCFMese = new Date().getMonth();      /* mese guardato (0-11) dell'anno scelto */
var _ceCFCat = 'tutti';
var _ceCFForm = null;                       /* null | 'nuovo' | id della voce in modifica */
var _ceCFEcc = null;                        /* id della voce con l'eccezione del mese aperta */
var _ceCFPreset = null;
var CE_CF_COMUNI = {
  agenzia:['Canone locazione ufficio', 'Energia elettrica', 'Acqua', 'Gas / riscaldamento', 'Internet e telefono fisso',
           'Commercialista', 'Consulente del lavoro', 'Assistente / segreteria', 'Pulizie ufficio', 'Cartoleria e stampe',
           'Software gestionale', 'Assicurazione RC professionale', 'Royalty franchising', 'Spese condominiali ufficio'],
  business:['Portali immobiliari', 'Pubblicità social', 'Servizi fotografici', 'Telefono cellulare', 'Carburante',
            'Rata auto / noleggio', 'Assicurazione auto', 'Formazione', 'Abbonamenti e software', 'Iscrizione CCIAA / ruolo'],
  personali:['Affitto o mutuo casa', 'Bollette casa', 'Spesa alimentare', 'Auto privata', 'Assicurazioni personali',
             'Scuola e figli', 'Abbonamenti personali']
};
function _ceCFCatObj(id){ for(var i = 0; i < CE_CF_CAT.length; i++) if(CE_CF_CAT[i].id === id) return CE_CF_CAT[i]; return CE_CF_CAT[0]; }
function _ceCFTrova(id){ var a = _ceCFTutti(); for(var i = 0; i < a.length; i++) if(a[i] && a[i].id === id) return i; return -1; }
function _ceCFSalvaD(){ try{ if(typeof saveD === 'function') saveD(); }catch(e){ console.warn('[Costi fissi] saveD KO:', e); } }
function _ceCFMeseNome(ym){ var m = String(ym || '').match(/^(\d{4})-(\d{2})/); return m ? CE_MESI[+m[2] - 1].slice(0, 3).toLowerCase() + ' ' + m[1] : ''; }
function _ceCFRicorrenza(c){
  var f = CE_CF_FREQ_NOME[c.freq] || 'ogni mese';
  if(c.freq === 'unica') return 'una volta, ' + _ceCFMeseNome(c.dal) + (c.giorno ? ' (giorno ' + c.giorno + ')' : '');
  return f + ' dal ' + _ceCFMeseNome(c.dal) + (c.al ? ' al ' + _ceCFMeseNome(c.al) : '') + (c.giorno ? ' · giorno ' + c.giorno : '');
}

var CE_CF_CSS = ''
  + '#ce-wrap .cf-bar{display:flex;align-items:flex-end;gap:12px;flex-wrap:wrap;margin-bottom:14px}'
  + '#ce-wrap .cf-bar label{display:block;font-size:0.74rem;font-weight:600;color:var(--text2);margin-bottom:4px}'
  + '#ce-wrap .cf-pill{display:inline-flex;align-items:center;gap:7px;padding:7px 13px;border-radius:10px;border:1.5px solid var(--border);background:#fff;cursor:pointer;font:600 0.82rem inherit;font-family:inherit;color:var(--text2)}'
  + '#ce-wrap .cf-pill .pt{width:8px;height:8px;border-radius:50%}'
  + '#ce-wrap .cf-pill.on{border-color:var(--c);color:var(--c);background:color-mix(in srgb,var(--c) 8%,#fff)}'
  + '#ce-wrap .cf-pill .n{background:rgba(15,23,42,.07);border-radius:20px;padding:0 7px;font-size:0.74rem}'
  + '#ce-wrap .cf-tab td.v{white-space:normal;text-align:left}'
  + '#ce-wrap .cf-tab td .r{display:block;font-size:0.74rem;color:var(--text3);margin-top:0;line-height:1.25}'
  + '#ce-wrap .cf-bdg{display:inline-block;font-size:0.72rem;font-weight:700;border-radius:20px;padding:2px 9px;border:1px solid}'
  + '#ce-wrap .cf-az{display:inline-flex;gap:4px;justify-content:flex-end}'
  + '#ce-wrap .cf-az button{border:1px solid var(--border);background:#fff;border-radius:7px;padding:5px 7px;cursor:pointer;color:var(--text2);line-height:0}'
  + '#ce-wrap .cf-az button:hover{border-color:var(--brand);color:var(--brand)}'
  + '#ce-wrap .cf-form{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px 14px;padding:8px 12px;background:#F8FAFC;border-bottom:1px solid var(--border)}'
  + '#ce-wrap .cf-form .l2{grid-column:span 2}'
  + '#ce-wrap .cf-form label{display:block;font-size:0.74rem;font-weight:600;color:var(--text2);margin-bottom:4px}'
  + '#ce-wrap .cf-form .fine{grid-column:1/-1;display:flex;gap:8px;justify-content:flex-end;align-items:center;flex-wrap:wrap}'
  + '#ce-wrap .cf-chip{border:1px dashed var(--border);background:#fff;border-radius:20px;padding:4px 10px;font-size:0.76rem;cursor:pointer;font-family:inherit;color:var(--text2)}'
  + '#ce-wrap .cf-chip:hover{border-color:var(--brand);color:var(--brand)}'
  + 'body.dark-mode #ce-wrap .cf-pill,body.dark-mode #ce-wrap .cf-az button,body.dark-mode #ce-wrap .cf-chip{background:var(--bg2)}'
  + 'body.dark-mode #ce-wrap .cf-form{background:rgba(255,255,255,.04)}'
  + '@media(max-width:820px){#ce-wrap .cf-form{grid-template-columns:1fr 1fr}}';

function _ceIco(p, sz){ return '<svg width="' + (sz || 14) + '" height="' + (sz || 14) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + p + '</svg>'; }
var CE_ICO_MOD = '<path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.12 2.12 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/>';
var CE_ICO_DEL = '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/><path d="M10 11v6M14 11v6"/>';
var CE_ICO_CAL = '<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>';

function _ceCostiFissi(R){
  var anno = R.anno, ym = _ceYM(anno, _ceCFMese + 1), oggi = _ceOggiISO();
  var tutte = _ceCF().filter(function(c){ return _ceContaPerMe(c, R.prospettiva, R.agenteUuid); });
  /* le voci attive nel mese guardato, con la loro scadenza */
  var righe = tutte.map(function(c){
    var occ = _ceCFOccorrenze(c, anno), mio = null, annuo = 0;
    occ.forEach(function(o){ if(!o.saltato) annuo += o.imp; if(o.ym === ym) mio = o; });
    return {c:c, o:mio, annuo:_ceArr(annuo)};
  });
  var tot = {agenzia:0, business:0, personali:0}, n = {agenzia:0, business:0, personali:0, tutti:0};
  righe.forEach(function(r){
    var k = r.c.categoria || 'agenzia'; n[k] = (n[k] || 0) + 1; n.tutti++;
    if(r.o && !r.o.saltato) tot[k] = _ceArr((tot[k] || 0) + r.o.imp);
  });
  var h = '<style>' + CE_MESE_CSS + CE_CF_CSS + '</style>';
  h += '<div class="cf-bar"><div><label>Mese</label><select class="fselect" style="width:auto;min-width:170px" onchange="_ceCFVaiMese(this.value)">'
    + CE_MESI.map(function(m, i){ return '<option value="' + i + '"' + (i === _ceCFMese ? ' selected' : '') + '>' + m + ' ' + anno + '</option>'; }).join('')
    + '</select></div>'
    + '<div style="flex:1"></div>'
    + '<button class="btn btn-primary" onclick="_ceCFApri(\'nuovo\')" style="display:inline-flex;align-items:center;gap:7px">' + _ceIco('<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>', 15) + ' Nuovo costo</button></div>';
  var kk = function(et, val, col, sotto){ return '<div class="cm-k" style="--c:' + col + '"><div class="v">€ ' + _ceE(val) + '</div><div class="e">' + et + '</div><div class="s">' + sotto + '</div></div>'; };
  h += '<div class="cm-kpi">'
    + kk('Costi Agenzia', tot.agenzia, '#2563EB', n.agenzia + ' voci')
    + kk('Costi Business', tot.business, '#0E7490', n.business + ' voci')
    + kk('Costi Personali', tot.personali, '#7C3AED', 'fuori dall\'utile')
    + kk('Totale ' + CE_MESI[_ceCFMese].toLowerCase(), _ceArr(tot.agenzia + tot.business + tot.personali), '#0F172A', 'di cui lavoro € ' + _ceE(_ceArr(tot.agenzia + tot.business)))
    + '</div>';
  h += '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">'
    + [{id:'tutti', nome:'Tutti', col:'#334155'}].concat(CE_CF_CAT).map(function(c){
        return '<button class="cf-pill' + (_ceCFCat === c.id ? ' on' : '') + '" style="--c:' + c.col + '" onclick="_ceCFVaiCat(\'' + c.id + '\')"><span class="pt" style="background:' + c.col + '"></span>' + c.nome + ' <span class="n">' + (n[c.id] || 0) + '</span></button>';
      }).join('') + '</div>';

  var V = righe.filter(function(r){ return _ceCFCat === 'tutti' || (r.c.categoria || 'agenzia') === _ceCFCat; })
    .sort(function(a, b){ return (a.o ? 0 : 1) - (b.o ? 0 : 1) || String(a.c.nome || '').localeCompare(String(b.c.nome || ''), 'it'); });
  var titCat = _ceCFCat === 'tutti' ? 'Tutti i costi fissi' : 'Costi ' + _ceCFCatObj(_ceCFCat).nome;
  var totVis = 0; V.forEach(function(r){ if(r.o && !r.o.saltato) totVis += r.o.imp; });
  h += '<div class="cm-box"><div class="cm-hd"><span class="pt" style="--c:' + (_ceCFCat === 'tutti' ? '#334155' : _ceCFCatObj(_ceCFCat).col) + '"></span>' + titCat + ' (' + V.length + ' voci)'
    + '<span style="margin-left:auto;color:#DC2626">€ ' + _ceE(_ceArr(totVis)) + '</span></div>';
  if(_ceCFForm) h += _ceCFFormHTML();
  if(!V.length){
    h += '<div style="padding:26px 18px;text-align:center;color:var(--text3);font-size:0.86rem">Nessun costo fisso' + (_ceCFCat !== 'tutti' ? ' in questa categoria' : '') + '. '
      + 'Usa <b>Nuovo costo</b>: lo scrivi una volta e vale per tutti i mesi.</div></div>';
    return h;
  }
  var tr = V.map(function(r){
    var c = r.c, o = r.o, cat = _ceCFCatObj(c.categoria || 'agenzia');
    var stato, imp;
    if(!o){ stato = '<span style="color:var(--text3);font-size:0.78rem">non previsto questo mese</span>'; imp = '<span class="zero">—</span>'; }
    else if(o.saltato){ stato = '<span class="cf-bdg" style="color:#64748B;border-color:#CBD5E1;background:#F8FAFC">Saltato</span>'; imp = '<span class="zero">—</span>'; }
    else {
      var futuro = o.data > oggi;
      stato = o.pagato
        ? '<span class="cf-bdg" style="color:#15803D;border-color:#BBF7D0;background:#F0FDF4">Pagato ' + _ceData(o.dataPag) + '</span>'
        : (futuro ? '<span class="cf-bdg" style="color:#1D4ED8;border-color:#BFDBFE;background:#EFF6FF">Scade ' + _ceData(o.data) + '</span>'
                  : '<span class="cf-bdg" style="color:#B91C1C;border-color:#FECACA;background:#FEF2F2">Da pagare dal ' + _ceData(o.data) + '</span>');
      imp = '€ ' + _ceE(o.imp) + (o.eccezione && o.stato !== 'si' && o.stato !== 'no' ? ' <span title="importo cambiato solo per questo mese" style="color:#B45309">*</span>' : (o.eccezione ? ' <span title="stato cambiato a mano per questo mese" style="color:#B45309">*</span>' : ''));
    }
    var riga = '<tr><td class="v"><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:' + cat.col + ';margin-right:8px"></span><b>' + _ceEsc(c.nome || '(senza nome)') + '</b>'
      + '<span class="r">' + cat.nome + ' · ' + _ceEsc(_ceCFRicorrenza(c)) + ' · € ' + _ceE(_ceN(c.importo)) + (c.note ? ' · ' + _ceEsc(c.note) : '') + '</span></td>'
      + '<td>' + imp + '</td><td style="text-align:left">' + stato + '</td><td>€ ' + _ceE(r.annuo) + '</td>'
      + '<td><div class="cf-az">'
      + (o ? '<button title="Solo questo mese: importo, pagato, saltato" onclick="_ceCFApriEcc(\'' + _ceEsc(c.id) + '\')">' + _ceIco(CE_ICO_CAL) + '</button>' : '')
      + '<button title="Modifica la voce" onclick="_ceCFApri(\'' + _ceEsc(c.id) + '\')">' + _ceIco(CE_ICO_MOD) + '</button>'
      + '<button title="Elimina la voce" onclick="_ceCFElimina(\'' + _ceEsc(c.id) + '\')" style="color:#B91C1C">' + _ceIco(CE_ICO_DEL) + '</button>'
      + '</div></td></tr>';
    if(_ceCFEcc === c.id && o) riga += '<tr class="cm-voci"><td colspan="5">' + _ceCFEccHTML(c, o) + '</td></tr>';
    return riga;
  }).join('');
  h += '<div class="cm-scroll"><table class="cm-tab cf-tab"><thead><tr><th>Voce di costo</th><th>' + CE_MESI[_ceCFMese] + '</th><th style="text-align:left">Stato</th><th>Nel ' + anno + '</th><th></th></tr></thead><tbody>' + tr + '</tbody></table></div></div>';
  return h;
}

function _ceCFFormHTML(){
  var c = (_ceCFForm !== 'nuovo') ? (_ceCFTutti()[_ceCFTrova(_ceCFForm)] || {}) : (_ceCFPreset || {});
  var nuovo = (_ceCFForm === 'nuovo');
  var cat = c.categoria || (_ceCFCat !== 'tutti' ? _ceCFCat : 'agenzia');
  var opt = function(lista, val){ return lista.map(function(x){ return '<option value="' + x[0] + '"' + (String(val) === String(x[0]) ? ' selected' : '') + '>' + x[1] + '</option>'; }).join(''); };
  var diChi = '';
  try{ if(typeof window._spesaDiOpzioni === 'function' && Array.isArray(D.agenti) && D.agenti.length > 1) diChi = '<div><label>Di chi è</label><select class="fselect" id="cf-chi">' + window._spesaDiOpzioni(c) + '</select></div>'; }catch(e){}
  var h = '<div class="cf-form">'
    + '<div class="l2"><label>Voce di costo *</label><input class="finput" id="cf-nome" value="' + _ceEsc(c.nome || '') + '" placeholder="es. Canone locazione ufficio"></div>'
    + '<div><label>Categoria</label><select class="fselect" id="cf-cat">' + opt(CE_CF_CAT.map(function(x){ return [x.id, x.nome]; }), cat) + '</select></div>'
    + '<div><label>Importo (€) *</label><input class="finput" id="cf-imp" inputmode="decimal" value="' + (c.importo ? String(c.importo).replace('.', ',') : '') + '" placeholder="0"></div>'
    + '<div><label>Si ripete</label><select class="fselect" id="cf-freq">' + opt(Object.keys(CE_CF_FREQ_NOME).map(function(k){ return [k, CE_CF_FREQ_NOME[k].charAt(0).toUpperCase() + CE_CF_FREQ_NOME[k].slice(1)]; }), c.freq || 'mensile') + '</select></div>'
    + '<div><label>Dal mese *</label><input class="finput" type="month" id="cf-dal" value="' + _ceEsc(c.dal || _ceYM(_ceAnnoSel, _ceCFMese + 1)) + '"></div>'
    + '<div><label>Fino al mese</label><input class="finput" type="month" id="cf-al" value="' + _ceEsc(c.al || '') + '"></div>'
    + '<div><label>Giorno di pagamento</label><input class="finput" type="number" min="1" max="31" id="cf-giorno" value="' + _ceEsc(c.giorno || 1) + '"></div>'
    + diChi
    + '<div class="l2"><label>Note</label><input class="finput" id="cf-note" value="' + _ceEsc(c.note || '') + '" placeholder="facoltativo"></div>';
  if(nuovo){
    var comuni = CE_CF_COMUNI[cat] || [];
    var gia = {}; _ceCF().forEach(function(x){ gia[String(x.nome || '').toLowerCase()] = 1; });
    var liberi = comuni.filter(function(x){ return !gia[x.toLowerCase()]; });
    if(liberi.length) h += '<div style="grid-column:1/-1;display:flex;gap:6px;flex-wrap:wrap;align-items:center"><span style="font-size:0.74rem;color:var(--text3)">Voci comuni:</span>'
      + liberi.map(function(x){ return '<button type="button" class="cf-chip" onclick="_ceCFUsaComune(this.textContent)">' + _ceEsc(x) + '</button>'; }).join('') + '</div>';
  }
  h += '<div class="fine"><span id="cf-err" style="color:#B91C1C;font-size:0.8rem;margin-right:auto"></span>'
    + '<button class="btn btn-secondary" onclick="_ceCFChiudi()">Annulla</button>'
    + '<button class="btn btn-primary" onclick="_ceCFSalva()">' + (nuovo ? 'Aggiungi costo' : 'Salva modifiche') + '</button></div></div>';
  return h;
}

function _ceCFEccHTML(c, o){
  var e = (c.mesi || {})[o.ym] || {};
  var st = e.stato || '';
  return '<div style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-end;padding-top:10px">'
    + '<div style="font-size:0.8rem;color:var(--text2);flex-basis:100%">Solo per <b>' + CE_MESI[o.m] + ' ' + o.ym.slice(0, 4) + '</b>: gli altri mesi non cambiano.</div>'
    + '<div><label style="display:block;font-size:0.74rem;font-weight:600;color:var(--text2);margin-bottom:4px">Importo questo mese</label><input class="finput" id="cfe-imp" inputmode="decimal" style="width:130px" value="' + String(o.imp).replace('.', ',') + '"></div>'
    + '<div><label style="display:block;font-size:0.74rem;font-weight:600;color:var(--text2);margin-bottom:4px">Stato</label><select class="fselect" id="cfe-st" onchange="document.getElementById(\'cfe-dp-w\').style.display=this.value===\'si\'?\'\':\'none\'">'
    + [['', 'Automatico (pagato alla scadenza)'], ['si', 'Pagato il…'], ['no', 'Non ancora pagato'], ['saltato', 'Salta questo mese']].map(function(x){ return '<option value="' + x[0] + '"' + (st === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('')
    + '</select></div>'
    + '<div id="cfe-dp-w" style="' + (st === 'si' ? '' : 'display:none') + '"><label style="display:block;font-size:0.74rem;font-weight:600;color:var(--text2);margin-bottom:4px">Data pagamento</label><input class="finput" type="date" id="cfe-dp" value="' + _ceEsc(e.dataPag || o.data || '') + '"></div>'
    + '<div style="display:flex;gap:8px;margin-left:auto">'
    + (c.mesi && c.mesi[o.ym] ? '<button class="btn btn-secondary" onclick="_ceCFEccSalva(\'' + _ceEsc(c.id) + '\',\'' + o.ym + '\',true)">Ripristina regola</button>' : '')
    + '<button class="btn btn-secondary" onclick="_ceCFApriEcc(null)">Chiudi</button>'
    + '<button class="btn btn-primary" onclick="_ceCFEccSalva(\'' + _ceEsc(c.id) + '\',\'' + o.ym + '\')">Salva questo mese</button></div></div>';
}

window._ceCFVaiMese = function(m){ _ceCFMese = +m; _ceCFEcc = null; ceDisegna(); };
window._ceCFVaiCat = function(c){ _ceCFCat = c; ceDisegna(); };
window._ceCFApri = function(id){ _ceCFForm = id; _ceCFEcc = null; _ceCFPreset = null; ceDisegna(); setTimeout(function(){ var el = document.getElementById('cf-nome'); if(el) el.focus(); }, 30); };
window._ceCFChiudi = function(){ _ceCFForm = null; _ceCFPreset = null; ceDisegna(); };
window._ceCFApriEcc = function(id){ _ceCFEcc = id; _ceCFForm = null; ceDisegna(); };
window._ceCFUsaComune = function(nome){ var el = document.getElementById('cf-nome'); if(el){ el.value = nome; el.focus(); } var i = document.getElementById('cf-imp'); if(i) i.focus(); };

window._ceCFSalva = function(){
  var g = function(id){ var el = document.getElementById(id); return el ? String(el.value || '').trim() : ''; };
  var err = function(m){ var e = document.getElementById('cf-err'); if(e) e.textContent = m; };
  var nome = g('cf-nome'), imp = _ceN(g('cf-imp')), dal = g('cf-dal'), al = g('cf-al');
  if(!nome) return err('Scrivi il nome della voce.');
  if(!(imp > 0)) return err('Serve un importo maggiore di zero.');
  if(!/^\d{4}-\d{2}$/.test(dal)) return err('Indica il mese da cui parte.');
  if(al && al < dal) return err('Il mese di fine viene prima di quello di inizio.');
  var giorno = Math.min(Math.max(parseInt(g('cf-giorno'), 10) || 1, 1), 31);
  var nuovo = {nome:nome, categoria:g('cf-cat') || 'agenzia', importo:_ceArr(imp), freq:g('cf-freq') || 'mensile',
               dal:dal, al:al || '', giorno:giorno, note:g('cf-note'), _modificata:Date.now()};
  var chi = g('cf-chi'); if(chi) nuovo.spesaDi = chi;
  var arr = _ceCFTutti();
  if(_ceCFForm && _ceCFForm !== 'nuovo'){
    var i = _ceCFTrova(_ceCFForm);
    if(i < 0) return err('Questa voce non esiste più (forse cancellata su un altro dispositivo).');
    arr[i] = aggiornaRecord(arr[i], nuovo);        /* restituisce la copia */
  } else {
    nuovo.id = 'cf_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    nuovo.mesi = {}; nuovo._creato = new Date().toISOString();
    arr.push(nuovo);
  }
  _ceCFSalvaD();
  _ceCFForm = null; _ceCFPreset = null;
  ceDisegna();
};
window._ceCFEccSalva = function(id, ym, ripristina){
  var arr = _ceCFTutti(), i = _ceCFTrova(id);
  if(i < 0) return;
  var mesi = {}; Object.keys(arr[i].mesi || {}).forEach(function(k){ mesi[k] = arr[i].mesi[k]; });
  if(ripristina) delete mesi[ym];
  else {
    var imp = _ceN((document.getElementById('cfe-imp') || {}).value);
    var st = (document.getElementById('cfe-st') || {}).value || '';
    var dp = (document.getElementById('cfe-dp') || {}).value || '';
    var e = {stato:st, dataPag:(st === 'si' ? dp : '')};
    if(Math.abs(imp - _ceN(arr[i].importo)) > 0.004) e.importo = _ceArr(imp); else e.importo = '';
    if(!st && e.importo === '') delete mesi[ym]; else mesi[ym] = e;
  }
  arr[i] = aggiornaRecord(arr[i], {mesi:mesi, _modificata:Date.now()});
  _ceCFSalvaD();
  _ceCFEcc = null;
  ceDisegna();
};
window._ceCFElimina = function(id){
  var arr = _ceCFTutti(), i = _ceCFTrova(id);
  if(i < 0) return;
  var c = arr[i];
  var fai = function(){
    var j = _ceCFTrova(id); if(j < 0) return;
    arr[j] = aggiornaRecord(arr[j], {eliminata:true, _modificata:Date.now()});
    _ceCFSalvaD(); ceDisegna();
  };
  if(typeof dlgConfirm === 'function'){
    dlgConfirm('Eliminare il costo fisso <b>' + _ceEsc(c.nome || '') + '</b>?<br><br>Sparisce da tutti i mesi, anche da quelli passati. '
      + 'Se il costo è solo finito, è meglio modificarlo e indicare "Fino al mese": così i mesi passati restano nel bilancio.', '', 'Elimina costo fisso')
      .then(function(ok){ if(ok) fai(); });
  } else if(window.confirm('Eliminare il costo fisso?')) fai();
};

/* ════════════════════════════════════════════════════════════════════════
   ASSISTENTE AI                                               [2 ott 2026]
   Richiesta di Enzo: un assistente che legge i numeri del Bilancio e dice
   quali problemi ci sono. Usa il ponte che il gestionale ha già (callClaude
   → il Worker di Enzo, la chiave non sta nel browser).
   COSA RICEVE: solo numeri aggregati, etichette delle voci e i "dati da
   controllare". Niente telefoni, email, indirizzi. I nomi dei clienti
   compaiono solo dentro le etichette delle provvigioni da incassare.
   Le istruzioni stanno nel primo messaggio e non nel campo "system", perché
   non so se il Worker lo inoltra.
   ════════════════════════════════════════════════════════════════════════ */
var _ceAiChat = [];          /* [{role, content}] della conversazione in corso */
var _ceAiAnnoChat = null;    /* anno e punto di vista a cui si riferisce */
var _ceAiAttesa = false;
var _ceAiErrore = '';

function _ceAiDati(R){
  var mesi = function(M){ return M ? M.mesi.slice(0, 12).map(function(m, i){ return {mese:CE_MESI[i], entrate:m.ric, uscite:m.cos, risultato:m.ut}; }) : null; };
  var comp = _ceMeseDati(R, 'competenza'), cas = _ceMeseDati(R, 'cassa');
  var Rp = null, compP = null;
  try{ Rp = ceCalcola(R.anno - 1); compP = _ceMeseDati(Rp, 'competenza'); }catch(e){}
  var righeSez = function(vista){
    var out = [];
    (R.sezioni || []).forEach(function(x){
      ((R[vista][x.id] || {}).righe || []).forEach(function(r){
        var v = (x.id === 'diretti' && vista === 'eff') ? _ceN(r.impAperto) : _ceN(r.imp);
        if(Math.abs(v) > 0.005) out.push({sezione:_ceNomeSez(x.id), lato:x.lato, voce:r.et, importo:v, nota:r.nota || ''});
      });
    });
    return out;
  };
  var oggi = new Date(), daInc = [];
  (Array.isArray(D.provvigioni) ? D.provvigioni : []).forEach(function(p){
    if(!p || p.eliminata) return;
    if(R.prospettiva !== 'titolare' && !_ceProvDiAgente(p, R.agenteUuid)) return;
    var st = String(p.statoPag || '').toLowerCase();
    if(st === 'incassata') return;
    var d = objCeData(p.data); if(!d) return;
    var gg = Math.floor((oggi - new Date(d.anno, d.mese - 1, d.giorno)) / 86400000);
    daInc.push({voce:p.descr || 'provvigione', data:p.data, giorni:gg, totale:_ceN(p.totale), stato:p.statoPag || 'Da Incassare'});
  });
  daInc.sort(function(a, b){ return b.giorni - a.giorni; });
  return {
    oggi:_ceOggiISO(), anno:R.anno,
    puntoDiVista:(R.prospettiva === 'titolare' ? 'titolare dell\'agenzia (ricavo = provvigione intera, costo = quota agenti)' : 'agente collaboratore (ricavo = sua quota agente)'),
    volumeGeneratoPerAgenzia:R.gci, quanteProvvigioni:R.quanteProv, percentualeAgente:R.percAgente,
    contoEconomicoEffettivo:{entrate:R.totEff.ricavi, uscite:R.totEff.costi, risultatoAnteImposte:R.totEff.anteImposte, utile:R.totEff.utile},
    contoEconomicoProvvisorio:{entrate:R.totPrev.ricavi, uscite:R.totPrev.costi, utile:R.totPrev.utile},
    cassa:R.cassa ? {entrato:R.cassa.incassato, uscito:R.cassa.uscito, saldo:R.cassa.saldo} : null,
    partiteAperte:{daIncassare:R.daIncassare, daPagare:R.daPagare, anticipiDaRecuperare:R.daRecuperare},
    mesiCompetenza:mesi(comp), mesiCassa:mesi(cas),
    annoPrima:Rp ? {anno:Rp.anno, entrate:Rp.totEff.ricavi, uscite:Rp.totEff.costi, utile:Rp.totEff.utile, mesi:mesi(compP)} : null,
    vociEffettive:righeSez('eff'), vociPreviste:righeSez('prev'),
    costiFissi:_ceCF().map(function(c){ return {voce:c.nome, categoria:c.categoria, importo:_ceN(c.importo), ricorrenza:_ceCFRicorrenza(c)}; }),
    costiFissiPrevistiDaQuiAFineAnno:R.cfPrevMesi,
    spesePersonali:R.personali ? {finoAOggi:R.personali.eff, previsteDaQuiAFineAnno:R.personali.prev, voci:R.personali.voci} : null,
    provvigioniNonIncassate:daInc.slice(0, 15),
    trattativeInPipeline:R.pipeline,
    avvisi:R.avvisi.slice(0, 10), datiDaControllare:R.controlli.slice(0, 20)
  };
}

function _ceAiIstruzioni(R){
  return 'Sei il consulente finanziario di Enzo, agente immobiliare a Agropoli (Cilento) con FRIMM Capital Casa Paestum. '
    + 'Enzo non è un contabile: scrivi in italiano semplice, frasi brevi, niente gergo; quando usi un termine tecnico spiegalo in tre parole. '
    + 'Lavora come collaboratore: la sua quota agente sono i suoi soldi, il totale della provvigione è il volume che genera per l\'agenzia. '
    + 'Ragiona SOLO sui dati qui sotto (JSON estratto dal suo gestionale). Non inventare numeri: se un dato manca, dillo. '
    + 'Per ogni problema spiega prima la causa (da quale numero lo vedi), poi cosa fare. Importi in euro all\'italiana (1.234,56). '
    + 'Tieni conto che il mese in corso e quelli futuri sono incompleti. '
    + 'Formato: usa titoli che iniziano con "## " e punti elenco che iniziano con "- ", grassetto con **. Niente tabelle.\n\n'
    + 'DATI DEL BILANCIO ' + R.anno + ':\n' + JSON.stringify(_ceAiDati(R));
}

window._ceAiAnalizza = function(){
  var R; try{ R = ceCalcola(_ceAnnoSel); }catch(e){ return; }
  _ceAiChat = [{role:'user', content:_ceAiIstruzioni(R) + '\n\nFai il CHECK-UP del ' + R.anno + ' con queste sezioni:\n'
    + '## In sintesi (3 righe: come sta andando, con i numeri chiave)\n'
    + '## I problemi (dal più grave; per ognuno causa, numero, conseguenza)\n'
    + '## Cosa fare nei prossimi 30 giorni (azioni concrete, in ordine)\n'
    + '## Dati da sistemare nel gestionale (solo se ce ne sono)\n'
    + 'Massimo 450 parole.', nascosto:true}];
  _ceAiAnnoChat = _ceAnnoSel + '|' + R.prospettiva;
  _ceAiInvia();
};
window._ceAiChiedi = function(){
  var el = document.getElementById('ce-ai-dom'); var q = el ? String(el.value || '').trim() : '';
  if(!q || _ceAiAttesa) return;
  if(!_ceAiChat.length){
    var R; try{ R = ceCalcola(_ceAnnoSel); }catch(e){ return; }
    _ceAiChat = [{role:'user', content:_ceAiIstruzioni(R) + '\n\nDOMANDA DI ENZO: ' + q + '\nRispondi in modo breve e concreto (massimo 250 parole).', mostra:q}];
    _ceAiAnnoChat = _ceAnnoSel + '|' + R.prospettiva;
  } else {
    _ceAiChat.push({role:'user', content:q + '\n(Rispondi in modo breve e concreto, sugli stessi dati.)', mostra:q});
  }
  _ceAiInvia();
};
window._ceAiNuova = function(){ _ceAiChat = []; _ceAiErrore = ''; ceDisegna(); };
function _ceAiInvia(){
  if(typeof callClaude !== 'function'){ _ceAiErrore = 'Il collegamento AI del gestionale non è disponibile.'; ceDisegna(); return; }
  _ceAiAttesa = true; _ceAiErrore = ''; ceDisegna();
  var modello = 'claude-sonnet-4-6';
  try{ if(typeof aiGetConfig === 'function' && aiGetConfig().model) modello = aiGetConfig().model; }catch(e){}
  callClaude({model:modello, max_tokens:2000,
              messages:_ceAiChat.map(function(m){ return {role:m.role, content:m.content}; })})
  .then(function(data){
    var txt = ''; try{ txt = (data.content || []).map(function(b){ return b.text || ''; }).join('').trim(); }catch(e){}
    if(!txt) throw new Error('risposta vuota');
    _ceAiChat.push({role:'assistant', content:txt});
  }).catch(function(err){
    _ceAiErrore = (err && err.message) || 'riprova';
    /* la domanda senza risposta si toglie, così si può rifare */
    if(_ceAiChat.length && _ceAiChat[_ceAiChat.length - 1].role === 'user') _ceAiChat.pop();
  }).then(function(){ _ceAiAttesa = false; if(_ceDoc === 'ai') ceDisegna(); });
}

/* il testo dell'AI: titoli ##, elenchi -, grassetto ** (tutto il resto escapato) */
function _ceAiTesto(t){
  var righe = String(t || '').split('\n'), h = '', inList = false;
  var inl = function(s){ return _ceEsc(s).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>'); };
  righe.forEach(function(r){
    var x = r.trim();
    if(/^[-•*]\s+/.test(x)){ if(!inList){ h += '<ul style="margin:4px 0 8px;padding-left:20px">'; inList = true; } h += '<li style="margin:3px 0">' + inl(x.replace(/^[-•*]\s+/, '')) + '</li>'; return; }
    if(inList){ h += '</ul>'; inList = false; }
    if(/^#{1,4}\s+/.test(x)) h += '<div style="font-weight:800;font-size:0.95rem;margin:14px 0 4px;color:var(--text)">' + inl(x.replace(/^#{1,4}\s+/, '')) + '</div>';
    else if(x) h += '<p style="margin:4px 0">' + inl(x) + '</p>';
  });
  if(inList) h += '</ul>';
  return h;
}

function _ceAssistente(R){
  var h = '<style>' + CE_MESE_CSS + '</style>';
  var conf = (typeof aiConfigurato === 'function') ? aiConfigurato() : true;
  /* conversazione nata su un altro anno o punto di vista: si ricomincia */
  if(_ceAiChat.length && _ceAiAnnoChat !== (_ceAnnoSel + '|' + R.prospettiva) && !_ceAiAttesa){ _ceAiChat = []; }
  var ico = _ceIco('<path d="M12 2a4 4 0 014 4v1h1a3 3 0 013 3v3a3 3 0 01-3 3h-1v1a4 4 0 01-8 0v-1H7a3 3 0 01-3-3v-3a3 3 0 013-3h1V6a4 4 0 014-4z"/><circle cx="9.5" cy="11.5" r="1"/><circle cx="14.5" cy="11.5" r="1"/>', 20);
  h += '<div class="cm-box"><div class="cm-hd"><span style="width:36px;height:36px;border-radius:10px;background:#EEF2FF;color:#4F46E5;display:flex;align-items:center;justify-content:center">' + ico + '</span>'
    + '<div><div>Assistente del Bilancio ' + R.anno + '</div><div style="font-size:0.76rem;font-weight:500;color:var(--text3)">legge i numeri di questa pagina e ti dice cosa non va e cosa fare</div></div>'
    + '<div style="margin-left:auto;display:flex;gap:8px">'
    + (_ceAiChat.length ? '<button class="btn btn-secondary" onclick="_ceAiNuova()"' + (_ceAiAttesa ? ' disabled' : '') + '>Ricomincia</button>' : '')
    + '<button class="btn btn-primary" onclick="_ceAiAnalizza()"' + (_ceAiAttesa || !conf ? ' disabled' : '') + ' style="display:inline-flex;align-items:center;gap:7px">'
    + _ceIco('<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>', 15) + ' ' + (_ceAiChat.length ? 'Rifai il check-up' : 'Fai il check-up') + '</button></div></div>';
  h += '<div style="padding:16px 20px;font-size:0.88rem;line-height:1.6;color:var(--text2)">';
  if(!conf){
    h += '<div style="background:#FEF9C3;border:1px solid #FDE68A;border-radius:10px;padding:12px 14px;color:#854D0E">'
      + 'L\'intelligenza artificiale non è configurata su questo dispositivo: apri <b>Impostazioni AI</b> e incolla l\'indirizzo del tuo Worker, come per Analisi atti.</div>';
  } else if(!_ceAiChat.length && !_ceAiAttesa){
    h += '<div style="color:var(--text3)">Premi <b>Fai il check-up</b> per un\'analisi completa del ' + R.anno + ', oppure fai subito una domanda qui sotto. Esempi:</div>'
      + '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">'
      + ['Perché quest\'anno guadagno meno del ' + (R.anno - 1) + '?', 'Quali costi posso tagliare?', 'Quanto devo vendere per arrivare a fine anno tranquillo?', 'Quali incassi devo sollecitare?']
          .map(function(q){ return '<button class="cf-chip" style="border:1px dashed var(--border);background:#fff;border-radius:20px;padding:5px 11px;font-size:0.8rem;cursor:pointer;font-family:inherit;color:var(--text2)" onclick="var e=document.getElementById(\'ce-ai-dom\');e.value=this.textContent;e.focus()">' + _ceEsc(q) + '</button>'; }).join('')
      + '</div>';
  }
  _ceAiChat.forEach(function(m){
    if(m.role === 'user'){
      if(m.nascosto) h += '<div style="font-size:0.78rem;color:var(--text3);margin:4px 0 8px">Check-up richiesto</div>';
      else h += '<div style="display:flex;justify-content:flex-end;margin:12px 0"><div style="background:#EFF6FF;border:1px solid #BFDBFE;border-radius:12px 12px 2px 12px;padding:8px 12px;max-width:80%;color:var(--text)">' + _ceEsc(m.mostra || m.content) + '</div></div>';
    } else {
      h += '<div style="border-left:3px solid #4F46E5;padding:2px 0 2px 14px;margin:8px 0 14px;color:var(--text)">' + _ceAiTesto(m.content) + '</div>';
    }
  });
  if(_ceAiAttesa) h += '<div style="color:#4F46E5;font-weight:600;margin:10px 0">Sto leggendo i tuoi numeri…</div>';
  if(_ceAiErrore) h += '<div style="color:#B91C1C;margin:10px 0">Errore AI: ' + _ceEsc(_ceAiErrore) + '</div>';
  h += '</div>';
  if(conf){
    h += '<div style="display:flex;gap:8px;padding:12px 20px 16px;border-top:1px solid var(--border)">'
      + '<input class="finput" id="ce-ai-dom" placeholder="Fai una domanda sui tuoi numeri…" style="flex:1" onkeydown="if(event.key===\'Enter\'){_ceAiChiedi();}"' + (_ceAiAttesa ? ' disabled' : '') + '>'
      + '<button class="btn btn-primary" onclick="_ceAiChiedi()"' + (_ceAiAttesa ? ' disabled' : '') + '>Chiedi</button></div>';
  }
  h += '</div>';
  return h;
}

window.ceCalcolaContoEconomico = ceCalcola;
/* Bridge per patch runtime sotto: senza questo, _ce* sono fuori scope. */
window.__ceInternals = {
  voci:_ceVoci, vociAnno:_ceVociAnno, sezioni:_ceSezioni, nomeSez:_ceNomeSez,
  cf:_ceCF, cfTutti:_ceCFTutti, cfOccorrenze:_ceCFOccorrenze,
  n:_ceN, e:_ceE, arr:_ceArr, oggiISO:_ceOggiISO, disegna:ceDisegna,
  annoSel:function(){ return _ceAnnoSel; }, editId:function(){ return _ceEditId; },
  doc:function(){ return _ceDoc; }, vista:function(){ return _ceVista; },
  prospettiva:function(){ return _ceProsEff(); }, formSez:function(){ return _ceFormSez; },
  calcola:ceCalcola, contaPerMe:_ceContaPerMe, futura:_ceFutura, dataISO:_ceDataISO
};

})();

/* Patch runtime 23/12/2026: equivalenti delle correzioni index.html non
   pubblicabili per dimensione. Idempotente, sola UI/conteggi derivati. */
(function(){
  if(window.__gestionaleRuntimePatch20261223) return;
  window.__gestionaleRuntimePatch20261223 = true;
  var applying = false, scheduled = false;

  function setText(el, txt){ if(el && el.textContent !== String(txt)) el.textContent = String(txt); }
  function setTitle(el, txt){ if(el && el.title !== txt) el.title = txt; }
  function data(){ return window.D || {}; }
  function agenteMio(rec){
    try{ return typeof window._dashAgenteMio === 'function' ? !!window._dashAgenteMio(rec) : true; }
    catch(e){ return true; }
  }
  function statoEff(im, ix){
    try{
      return typeof window.statoImmobileEff === 'function'
        ? String(window.statoImmobileEff(im, ix) || '').toLowerCase()
        : String((im && im.stato) || '').toLowerCase();
    }catch(e){ return String((im && im.stato) || '').toLowerCase(); }
  }
  function ago(ts){
    try{ if(typeof window._agoStr === 'function') return window._agoStr(ts); }catch(e){}
    if(!ts) return '';
    var s = Math.floor((Date.now() - ts) / 1000);
    if(s < 60) return 'ora';
    if(s < 3600) return Math.floor(s / 60) + ' min fa';
    if(s < 86400) return Math.floor(s / 3600) + ' h fa';
    return Math.floor(s / 86400) + ' g fa';
  }

  if(typeof window.mobApriDesktop !== 'function'){
    window.mobApriDesktop = function(sec){
      try{ if(typeof window.mobMoreClose === 'function') window.mobMoreClose(); }catch(e){}
      document.body.classList.add('force-desktop');
      document.body.classList.remove('force-mobile');
      try{ localStorage.setItem('_mobForce', 'desktop'); }catch(e){}
      try{ if(typeof window.go === 'function') window.go(sec || 'dashboard'); }catch(e){}
    };
  }

  function kpiLabels(){
    var map = {
      'sv-cli':['Totale clienti in rubrica, archiviati inclusi','totale rubrica'],
      'sv-imm':['Immobili con stato effettivo Attivo, secondo la vista Personale/Agenzia scelta','stato attivo · vista scelta'],
      'sv-rich':['Richieste non chiuse, archiviate, annullate o concluse','non concluse'],
      'sv-prat':['Pratiche in stato Proposta, secondo la vista Personale/Agenzia scelta','in proposta · vista scelta'],
      'sv-venduti':['Immobili venduti nello storico, secondo la vista Personale/Agenzia scelta','storico · vista scelta'],
      'dh-visite':['Visite registrate nello storico, secondo la vista Personale/Agenzia scelta','storico · vista scelta'],
      'sv-prov':['Provvigioni effettivamente incassate, secondo la vista Personale/Agenzia scelta','incassate · vista scelta']
    };
    Object.keys(map).forEach(function(id){
      var val = document.getElementById(id); if(!val) return;
      var box = val.closest ? val.closest('.dt-k') : null;
      setTitle(box || val, map[id][0]);
      if(box) setText(box.querySelector('.sot'), map[id][1]);
    });
    var side = {
      clienti:'Numero totale in rubrica, archiviati inclusi',
      immobili:'Numero totale in archivio, tutti gli stati',
      richieste:'Numero totale richieste in archivio',
      pratiche:'Pratiche in stato Proposta',
      visite:'Visite totali nello storico'
    };
    Object.keys(side).forEach(function(k){
      document.querySelectorAll('.sb-item[data-go="' + k + '"]').forEach(function(el){ setTitle(el, side[k]); });
    });
  }

  function recalc(){
    var D = data();
    if(Array.isArray(D.immobili)){
      var attivi = D.immobili.filter(function(im, ix){ return statoEff(im, ix) === 'attivo' && agenteMio(im); }).length;
      setText(document.getElementById('sv-imm'), attivi);
      var attiviMobile = D.immobili.filter(function(im, ix){ return statoEff(im, ix) === 'attivo'; }).length;
      document.querySelectorAll('.mh-kpi').forEach(function(box){
        var lbl = box.querySelector('.mh-kpi-lbl'); if(!lbl) return;
        if(lbl.textContent.trim() === 'Immobili' || lbl.textContent.trim() === 'Immobili attivi'){
          setText(lbl, 'Immobili attivi'); setText(box.querySelector('.mh-kpi-num'), attiviMobile);
        }
        if((lbl.textContent.trim() === 'Clienti' || lbl.textContent.trim() === 'Clienti attivi') && Array.isArray(D.clienti)){
          setText(lbl, 'Clienti attivi');
          setText(box.querySelector('.mh-kpi-num'), D.clienti.filter(function(c){ return c && !c.archiviato; }).length);
        }
      });
      document.querySelectorAll('.mh-nav-sub').forEach(function(el){
        if(/^\d+ attivi$/.test(el.textContent.trim())) setText(el, attiviMobile + ' con stato attivo');
        if(/^\d+ in rubrica$/.test(el.textContent.trim()) && Array.isArray(D.clienti))
          setText(el, D.clienti.filter(function(c){ return c && !c.archiviato; }).length + ' attivi in rubrica');
      });
    }
    if(Array.isArray(D.richieste)){
      setText(document.getElementById('sv-rich'), D.richieste.filter(function(r){
        if(!r || r.eliminata || r.archiviata || r.archiviato) return false;
        var st = String(r.stato || '').toLowerCase();
        return !(st === 'chiusa' || st === 'archiviata' || st === 'annullata' || st === 'vendita' || st === 'conclusa');
      }).length);
    }
    if(Array.isArray(D.pratiche)){
      var n = D.pratiche.filter(function(p){ return p && p.stato === 'proposta'; }).length;
      var badge = document.getElementById('nb-prat');
      if(badge){ setText(badge, n); badge.style.display = n > 0 ? '' : 'none'; }
    }
  }

  function syncLabels(){
    var s = window._cloudSyncStatus || {state:'idle'};
    var desk = document.getElementById('cloud-sync-txt');
    var deskBtn = document.getElementById('cloud-sync-btn');
    if(desk) setText(desk, s.state === 'ok' ? ('Sincronizzato' + (s.lastOk ? ' ' + ago(s.lastOk) : ''))
      : s.state === 'syncing' ? 'Sincronizzazione…'
      : s.state === 'error' ? 'Errore — clicca per riprovare' : 'Verifica cloud');
    if(deskBtn) setTitle(deskBtn, s.state === 'error'
      ? 'Sincronizzazione non riuscita: clicca per riprovare prima di modificare i dati.'
      : 'Stato sincronizzazione cloud. Clicca per scaricare i dati più recenti prima di modificare da un altro dispositivo: evita doppioni e sovrascritture.');
    var mob = document.getElementById('mob-sync-badge');
    if(mob){
      var label = s.state === 'ok' ? ('Sincronizzato' + (s.lastOk ? ' ' + ago(s.lastOk) : ''))
        : s.state === 'syncing' ? 'Sincronizzazione…'
        : s.state === 'error' ? 'Errore sync — tocca per riprovare'
        : 'Sync da verificare — tocca per aggiornare';
      var spans = mob.querySelectorAll('span');
      if(spans.length){ setText(spans[0], label); if(spans.length > 1) setText(spans[spans.length - 1], 'AGGIORNA'); }
    }
  }

  function makeButton(section, title, label, bg, color, svg, handler){
    var b = document.createElement('button');
    b.className = 'mob-more-item'; b.type = 'button';
    b.setAttribute('data-mob-section', section); b.title = title;
    b.innerHTML = '<div class="mob-more-icon" style="background:' + bg + ';color:' + color + ';">' + svg + '</div><span>' + label + '</span>';
    b.addEventListener('click', handler);
    return b;
  }
  function mobileButtons(){
    var grid = document.querySelector('.mob-more-grid'); if(!grid) return;
    if(!grid.querySelector('[data-mob-section="bilancio"]')){
      grid.insertBefore(makeButton('bilancio','Entrate, uscite e spese','Numeri · Bilancio',
        'linear-gradient(135deg,#DCFCE7,#BBF7D0)','#15803D',
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 000 7h5a3.5 3.5 0 010 7H6"/></svg>',
        function(){
          try{ if(typeof window.mobMoreClose === 'function') window.mobMoreClose(); }catch(e){}
          if(typeof window.apriContoEconomico === 'function') window.apriContoEconomico();
          else if(typeof window.dlgAlert === 'function') window.dlgAlert('Il Bilancio non si è ancora caricato: riprova fra un istante.','','Numeri');
        }), grid.firstChild);
    }
    if(!grid.querySelector('[data-mob-section="pratiche"]')){
      grid.insertBefore(makeButton('pratiche','Proposte, rogiti e urgenze','Pratiche',
        'linear-gradient(135deg,#EDE9FE,#DDD6FE)','#7C3AED',
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>',
        function(){ window.mobApriDesktop('pratiche'); }), grid.firstChild);
    }
  }

  function wrap(name){
    var fn = window[name];
    if(typeof fn !== 'function' || fn.__runtimePatch20261223) return;
    var wrapped = function(){ var r = fn.apply(this, arguments); schedule(); return r; };
    wrapped.__runtimePatch20261223 = true;
    try{ window[name] = wrapped; }catch(e){}
  }
  function apply(){
    if(applying) return;
    applying = true;
    try{ wrap('updateBadges'); wrap('_updateSyncBadge'); kpiLabels(); recalc(); syncLabels(); mobileButtons(); }
    catch(e){ try{ console.warn('[runtime-patch] apply', e); }catch(_e){} }
    applying = false;
  }
  function schedule(){
    if(scheduled || applying) return;
    scheduled = true;
    setTimeout(function(){ scheduled = false; apply(); }, 200);
  }

  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', schedule);
  schedule();
  var tries = 0, timer = setInterval(function(){ apply(); if(++tries >= 30) clearInterval(timer); }, 1000);
  try{
    new MutationObserver(schedule).observe(document.documentElement, {childList:true, subtree:true, characterData:true});
  }catch(e){}
})();

/* ═══ Miglioramenti 23/12/2026: Lead assistiti + Bilancio separato ═══
   Runtime patch in modulo già caricato (index.html non pubblicabile).
   Lead: import testo/CSV/JSON -> leadEntra esistente, deduplica tel/email,
   coda SLA, template WhatsApp, conversione cliente+richiesta.
   Bilancio: ambito Agenzia/Personale su voci manuali, totali separati,
   categoria spesa, ricorrenza -> costo fisso, eliminazione annullabile. */
(function(){
  if(window.__leadBilancioPatch20261223) return;
  window.__leadBilancioPatch20261223 = true;
  var esc = function(s){ return String(s==null?'':s).replace(/[&<>\"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];}); };
  var Dd = function(){ return window.D || {}; };
  var tel9 = function(t){ var x=String(t||'').replace(/\D/g,''); return x.length<6?'':x.slice(-9); };
  var toast = function(m,c){ try{ if(typeof window.showToast==='function') window.showToast(m,'',c||'#15803D'); }catch(e){} };
  var LOG='[lead-bilancio-patch]';
  var CE=window.__ceInternals||{};
  var _ceVoci=CE.voci||function(){return (Dd().ceVoci||[]);};
  var _ceVociAnno=CE.vociAnno||function(a){return _ceVoci().filter(function(v){return v&&+v.anno===+a;});};
  var _ceSezioni=CE.sezioni||function(){return [];};
  var _ceNomeSez=CE.nomeSez||function(k){return k;};
  var _ceCF=CE.cf||function(){return [];};
  var _ceCFTutti=CE.cfTutti||function(){return (Dd().costiFissi||[]);};
  var _ceCFOccorrenze=CE.cfOccorrenze||function(){return [];};
  var _ceN=CE.n||function(v){return parseFloat(v)||0;};
  var _ceE=CE.e||function(v){return String(v);};
  var _ceArr=CE.arr||function(v){return Math.round(v*100)/100;};
  var _ceOggiISO=CE.oggiISO||function(){return new Date().toISOString().slice(0,10);};
  var _ceFutura=CE.futura||function(v){var d=String(v||'').slice(0,10);return /^\d{4}-\d{2}-\d{2}$/.test(d)&&d>_ceOggiISO();};
  function statoVoceBilancio(v){
    return v.natura==='previsto'?'Prevista':(_ceFutura(v.data)?'Futura':'Registrata');
  }
  var ceDisegna=CE.disegna||function(){ if(window.ceDisegnaPub) window.ceDisegnaPub(); };
  function ceAnno(){ try{return CE.annoSel?CE.annoSel():new Date().getFullYear();}catch(e){return new Date().getFullYear();} }
  function ceEditId(){ try{return CE.editId?CE.editId():null;}catch(e){return null;} }
  function ceDoc(){ try{return CE.doc?CE.doc():'economico';}catch(e){return 'economico';} }
  function ceVista(){ try{return CE.vista?CE.vista():'effettivo';}catch(e){return 'effettivo';} }
  function ceProspettiva(){ try{return CE.prospettiva?CE.prospettiva():'agente';}catch(e){return 'agente';} }
  if(!window.__ceInternals) console.warn(LOG,'__ceInternals assente: uso fallback');

  /* ---------- LEAD: parser ---------- */
  function campo(obj, nomi){
    var keys = Object.keys(obj||{});
    for(var i=0;i<keys.length;i++){
      var k = keys[i].toLowerCase().replace(/[^a-z]/g,'');
      for(var j=0;j<nomi.length;j++) if(k===nomi[j]) return String(obj[keys[i]]==null?'':obj[keys[i]]).trim();
    }
    return '';
  }
  function normalizza(o){
    o = o || {};
    return {
      nome: campo(o,['nome','name','cliente','contatto','fullname','nominativo']) || o.nome || '',
      tel: campo(o,['telefono','tel','phone','cellulare','mobile','whatsapp','numero']) || o.tel || o.telefono || '',
      email: campo(o,['email','mail','posta']) || o.email || '',
      fonte: campo(o,['fonte','source','portale','canale','utm_source','utmsource']) || o.fonte || o.utm_source || '',
      immobile_titolo: campo(o,['immobile','property','annuncio','titolo','oggetto','riferimento','ref']) || o.immobile_titolo || '',
      immobile_ref: campo(o,['immobileref','propertyid','codice','refimmobile']) || o.immobile_ref || '',
      messaggio: campo(o,['messaggio','message','note','testo','richiesta','descrizione']) || o.messaggio || o.message || '',
      data: campo(o,['data','date','createdat','ricevutoil']) || o.data || ''
    };
  }
  function parseTesto(t){
    t = String(t||'').trim(); if(!t) return [];
    /* JSON */
    if(/^[\[{]/.test(t)){
      try{
        var j = JSON.parse(t);
        var arr = Array.isArray(j) ? j : (j.leads||j.contatti||j.items||[j]);
        return arr.map(normalizza).filter(function(x){return x.nome||x.tel||x.email;});
      }catch(e){}
    }
    var righe = t.split(/\r?\n/).filter(function(r){return r.trim();});
    /* CSV/TSV con intestazione */
    if(righe.length>1 && /[,;\t]/.test(righe[0]) && /(nome|telefono|email|tel|name|phone)/i.test(righe[0])){
      var sep = righe[0].indexOf('\t')>=0 ? '\t' : (righe[0].split(';').length>righe[0].split(',').length?';':',');
      var split = function(r){
        var out=[],cur='',q=false;
        for(var i=0;i<r.length;i++){ var c=r[i];
          if(c==='"'){ if(q&&r[i+1]==='"'){cur+='"';i++;} else q=!q; }
          else if(c===sep&&!q){ out.push(cur); cur=''; } else cur+=c;
        } out.push(cur); return out.map(function(x){return x.trim();});
      };
      var head = split(righe[0]);
      return righe.slice(1).map(function(r){
        var v=split(r),o={}; head.forEach(function(h,i){o[h]=v[i]||'';}); return normalizza(o);
      }).filter(function(x){return x.nome||x.tel||x.email;});
    }
    /* Blocchi email/testo separati da riga vuota o --- */
    var blocchi = t.split(/\n\s*(?:-{3,}|={3,})\s*\n|\n{2,}/).filter(function(b){return b.trim();});
    if(blocchi.length===1 && righe.length>3 && righe.every(function(r){return /@|\+?\d[\d\s.-]{7,}/.test(r);})){
      blocchi = righe;
    }
    return blocchi.map(function(b){
      var email = (b.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)||[''])[0];
      var telM = b.match(/(?:\+39[\s.-]?)?(?:3\d{2}[\s.-]?\d{3}[\s.-]?\d{3,4}|0\d{1,3}[\s.-]?\d{5,8})/);
      var lab = function(nomi){
        var m = b.match(new RegExp('(?:'+nomi+')\\s*[:\\-]\\s*(.+)','i'));
        return m ? m[1].trim() : '';
      };
      var nome = lab('nome|cliente|contatto|da|mittente');
      if(!nome){
        var prima = b.split(/\r?\n/)[0].replace(/^(ciao|buongiorno|salve)[,\s]*/i,'').trim();
        if(prima && prima.length<60 && !/@|\d{6,}/.test(prima) && !/richiesta|info|immobile|annuncio/i.test(prima)) nome=prima;
      }
      var fonte = lab('fonte|portale|canale');
      if(!fonte){
        if(/immobiliare\.it/i.test(b)) fonte='Immobiliare.it';
        else if(/idealista/i.test(b)) fonte='Idealista';
        else if(/casa\.it/i.test(b)) fonte='Casa.it';
        else if(/subito/i.test(b)) fonte='Subito.it';
        else if(/facebook|instagram|messenger/i.test(b)) fonte='Facebook/Instagram';
        else if(/whatsapp/i.test(b)) fonte='WhatsApp';
      }
      return normalizza({
        nome:nome, tel:lab('telefono|tel|cellulare|whatsapp')||(telM?telM[0]:''), email:email,
        fonte:fonte, immobile_titolo:lab('immobile|annuncio|oggetto|riferimento|ref'),
        messaggio:lab('messaggio|richiesta|note')||b.slice(0,1200)
      });
    }).filter(function(x){return x.nome||x.tel||x.email;});
  }
  window.__leadParseAssistito = parseTesto;

  function duplicato(x, batch){
    var t=tel9(x.tel), e=String(x.email||'').toLowerCase();
    var all=(Dd().leadsWeb||[]).concat(batch||[]);
    return all.some(function(l){
      if(!l || l.convertedTo || ['convertito','chiuso','scartato'].indexOf(l.stato)>=0) return false;
      return (t && tel9(l.tel)===t) || (e && String(l.email||'').toLowerCase()===e);
    });
  }
  function importa(testo){
    var lista=parseTesto(testo), nuovi=0, doppioni=0, scartati=0, batch=[];
    if(!lista.length){ toast('Nessun lead riconosciuto nel testo/file','#DC2626'); return; }
    lista.forEach(function(x){
      if(!x.tel && !x.email){ scartati++; return; }
      if(duplicato(x,batch)){ doppioni++; return; }
      var r=null;
      try{ r = window.leadEntra ? window.leadEntra(Object.assign({},x,{tipo:'info',note:'Import assistito 23/12/2026'}),{salva:false}) : null; }catch(e){}
      if(r && r.lead){ nuovi++; batch.push(r.lead); }
      else if(r && !r.nuovo) doppioni++; else scartati++;
    });
    try{ if(typeof window.saveD==='function') window.saveD(); }catch(e){}
    try{ if(typeof window.renderLeadWeb==='function') window.renderLeadWeb(); }catch(e){}
    setTimeout(leadPanel,250);
    toast('Lead importati: '+nuovi+' · doppioni saltati: '+doppioni+(scartati?' · senza contatti: '+scartati:''));
  }
  function template(l){
    var nome=(l.nome||'').split(' ')[0];
    return 'Buongiorno'+(nome?' '+nome:'')+', sono Vincenzo Carnicelli di Frimm Capital Casa Paestum. '
      +'Ho ricevuto la sua richiesta'+(l.immobile_titolo?' per '+l.immobile_titolo:'')+'. '
      +'La richiamo volentieri per darle tutte le informazioni e fissare, se vuole, una visita. '
      +'Quando le è più comodo essere ricontattato? Grazie.';
  }
  function sla(l){
    var ms=Date.now()-new Date(l.updatedAt||l.data||Date.now()).getTime();
    var h=Math.max(0,Math.floor(ms/36e5));
    if(l.stato!=='nuovo') return {txt:'in lavorazione',col:'#64748B'};
    if(h<1) return {txt:'SLA ok · <1h',col:'#15803D'};
    if(h<4) return {txt:'SLA · '+h+'h',col:'#D97706'};
    if(h<24) return {txt:'SLA scaduta · '+h+'h',col:'#DC2626'};
    return {txt:'SLA scaduta · '+Math.floor(h/24)+'g',col:'#991B1B'};
  }
  window.__leadTemplate = template;
  window.__leadImportaAssistito = function(){
    var ta=document.getElementById('lw-import-testo'); if(ta) importa(ta.value);
  };
  window.__leadImportaFile = function(input){
    var f=input && input.files && input.files[0]; if(!f) return;
    var rd=new FileReader();
    rd.onload=function(){ importa(String(rd.result||'')); input.value=''; };
    rd.readAsText(f);
  };
  window.__leadAnteprima = function(){
    var ta=document.getElementById('lw-import-testo'), out=document.getElementById('lw-import-preview');
    if(!ta||!out) return;
    var lista=parseTesto(ta.value);
    out.innerHTML = lista.length ? lista.slice(0,20).map(function(x){
      return '<div style="padding:6px 0;border-top:1px solid var(--border)"><b>'+esc(x.nome||'(senza nome)')+'</b> · '
        +esc(x.tel||x.email||'senza contatto')+(x.fonte?' · '+esc(x.fonte):'')
        +(x.immobile_titolo?' · '+esc(x.immobile_titolo):'')
        +(duplicato(x)?' <b style="color:#DC2626">doppione</b>':'')+'</div>';
    }).join('') : '<div style="color:#DC2626">Nessun lead riconosciuto.</div>';
  };
  window.__leadAzione = function(id, azione){
    var l=(Dd().leadsWeb||[]).find(function(x){return x&&x.id===id;}); if(!l) return;
    if(azione==='copia'){
      var t=template(l);
      if(navigator.clipboard) navigator.clipboard.writeText(t).then(function(){toast('Template copiato');});
      else window.prompt('Copia il messaggio',t);
    }
    if(azione==='whatsapp'){
      var n=String(l.tel||'').replace(/\D/g,''); if(n.length===10) n='39'+n;
      if(n) window.open('https://wa.me/'+n+'?text='+encodeURIComponent(template(l)),'_blank');
    }
    if(azione==='contattato'){
      try{ if(window.leadSegnaContattato) window.leadSegnaContattato(id); }catch(e){}
      l.firstResponseAt=l.firstResponseAt||new Date().toISOString();
      try{window.saveD&&window.saveD(); window.renderLeadWeb&&window.renderLeadWeb();}catch(e){}
      setTimeout(leadPanel,250);
    }
    if(azione==='converti'){
      var r=null;
      try{ r=window.leadConvertiCliente?window.leadConvertiCliente(l):null; }catch(e){}
      if(!r){ toast('Conversione non riuscita','#DC2626'); return; }
      var D=Dd(); if(!Array.isArray(D.richieste)) D.richieste=[];
      var esiste=D.richieste.some(function(x){return x&&x.leadId===l.id;});
      if(!esiste){
        D.richieste.push({
          id:(typeof window.genUUID==='function'?window.genUUID():'riq_'+Date.now().toString(36)),
          leadId:l.id, cliRef:String(r.idx), nome:(r.c&&r.c.nome)||l.nome||'', tel:l.tel||'', email:l.email||'',
          urg:'alta', fonte:(window.leadFonte?window.leadFonte(l):l.fonte)||'', tipo:'', inc:'', statoImm:'', piano:'',
          esposizione:'', bmin:0,bmax:0,mq:'',mqmax:'',cam:'',bagni:'',comune:'',zone:'',mare:'',servizi:'',
          riscald:'',classeEn:'',mutuo:'',daVendere:'',box:false,terrazzo:false,giardino:false,ascensore:false,
          piscina:false,portineria:false,
          note:'Da lead '+(l.fonte||'')+(l.immobile_titolo?' · '+l.immobile_titolo:'')+(l.messaggio?'\n'+l.messaggio:''),
          data:new Date().toISOString().slice(0,10)
        });
      }
      l.firstResponseAt=l.firstResponseAt||new Date().toISOString();
      try{window.saveD&&window.saveD(); window.renderLeadWeb&&window.renderLeadWeb(); window.updateBadges&&window.updateBadges();}catch(e){}
      setTimeout(leadPanel,250);
      toast(esiste?'Cliente collegato, richiesta già presente':'Cliente + richiesta creati');
    }
  };
  function leadPanel(){
    var sec=document.getElementById('sec-lead-web');
    if(!sec){ console.warn(LOG,'sec-lead-web assente'); return; }
    var leads=(Dd().leadsWeb||[]).filter(function(l){return l&&!l.convertedTo&&['convertito','chiuso','scartato'].indexOf(l.stato)<0;})
      .sort(function(a,b){return String(a.updatedAt||a.data||'').localeCompare(String(b.updatedAt||b.data||''));});
    var sig=leads.map(function(l){return [l.id,l.stato,l.updatedAt||l.data].join(':');}).join('|');
    var old=document.getElementById('lw-assistito');
    if(old && old.dataset.sig===sig && sec.contains(old)) return;
    var testoPrima=old?(old.querySelector('#lw-import-testo')||{}).value||'':'';
    var previewPrima=old?(old.querySelector('#lw-import-preview')||{}).innerHTML||'':'';
    if(old) old.remove();
    var scaduti=leads.filter(function(l){return l.stato==='nuovo'&&Date.now()-new Date(l.updatedAt||l.data||0).getTime()>4*36e5;}).length;
    var div=document.createElement('div');
    div.id='lw-assistito';
    div.style.cssText='margin:0 0 8px;height:auto;min-height:0;padding:14px;border:1px solid var(--border);border-radius:14px;background:var(--bg2)';
    div.innerHTML='<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center"><b>Import lead assistito</b>'
      +'<span style="color:var(--text3);font-size:.82rem">Incolla email/testo oppure importa CSV/JSON. Deduplica telefono/email.</span>'
      +'<span style="margin-left:auto;font-weight:800;color:'+(scaduti?'#DC2626':'#15803D')+'">SLA prima risposta 4h: '+scaduti+' scaduti</span></div>'
      +'<textarea id="lw-import-testo" rows="4" placeholder="Es. Mario Rossi&#10;Telefono: 333 1234567&#10;Email: mario@email.it&#10;Fonte: Immobiliare.it&#10;Immobile: trilocale Agropoli&#10;Messaggio: vorrei informazioni" style="width:100%;margin-top:10px;padding:10px;border:1px solid var(--border);border-radius:10px;background:var(--bg);color:var(--text)"></textarea>'
      +'<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">'
      +'<button class="btn btn-outline btn-sm" onclick="__leadAnteprima()">Anteprima</button>'
      +'<button class="btn btn-primary btn-sm" onclick="__leadImportaAssistito()">Importa lead</button>'
      +'<label class="btn btn-outline btn-sm" style="cursor:pointer">Importa CSV/JSON<input type="file" accept=".csv,.json,.txt,text/csv,application/json" style="display:none" onchange="__leadImportaFile(this)"></label></div>'
      +'<div id="lw-import-preview" style="font-size:.84rem;margin-top:8px"></div>'
      +'<div style="font-weight:800;margin-top:14px">Coda priorità SLA</div>'
      +(leads.length?leads.slice(0,12).map(function(l){
          var s=sla(l);
          return '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:8px 0;border-top:1px solid var(--border)">'
            +'<span style="flex:1;min-width:190px"><b>'+esc(l.nome||'(senza nome)')+'</b> · '+esc(l.tel||l.email||'')
            +(l.fonte?' · '+esc(l.fonte):'')+(l.immobile_titolo?' · '+esc(l.immobile_titolo):'')+'</span>'
            +'<b style="color:'+s.col+'">'+s.txt+'</b>'
            +'<button class="btn btn-outline btn-sm" onclick="__leadAzione(\''+esc(l.id)+'\',\'copia\')">Copia risposta</button>'
            +(l.tel?'<button class="btn btn-outline btn-sm" onclick="__leadAzione(\''+esc(l.id)+'\',\'whatsapp\')">WhatsApp</button>':'')
            +'<button class="btn btn-outline btn-sm" onclick="__leadAzione(\''+esc(l.id)+'\',\'contattato\')">Contattato</button>'
            +'<button class="btn btn-primary btn-sm" onclick="__leadAzione(\''+esc(l.id)+'\',\'converti\')">Cliente + richiesta</button></div>';
        }).join(''):'<div style="color:var(--text3);padding:8px 0">Nessun lead aperto.</div>');
    div.dataset.sig=sig;
    var stats=document.getElementById('lw-stats');
    var pane=document.getElementById('lw-pane-leads');
    if(stats&&stats.parentNode&&sec.contains(stats)) stats.parentNode.insertBefore(div,stats.nextSibling);
    else if(pane) pane.insertBefore(div,pane.firstChild);
    else sec.insertBefore(div,sec.firstChild);
    if(testoPrima){ var ta=div.querySelector('#lw-import-testo'); if(ta) ta.value=testoPrima; }
    if(previewPrima){ var pv=div.querySelector('#lw-import-preview'); if(pv) pv.innerHTML=previewPrima; }
    console.info(LOG,'lead panel inserito',leads.length,'lead aperti');
  }

  /* ---------- BILANCIO unico v248: niente selettore Agenzia/Personale.
     L'ambito resta solo come badge sulle righe e classificazione in form. */
  var vistaBilancio='effettivo'; /* effettivo|provvisorio|registro|confronto */
  var registroFiltro={mese:'',categoria:'',q:''};
  var registroFocusQ=false;
  function ambitoVoce(v){
    if(v && v.ambito) return v.ambito;
    if(v && v.categoriaSpesa) return v.categoriaSpesa==='personali'?'personale':'agenzia';
    var sez=String((v&&v.sezione)||'');
    var nome=''; try{ nome=_ceNomeSez(sez); }catch(e){}
    if(/personali|salute|casa|viaggi/i.test(sez+' '+nome)) return 'personale';
    /* spesaDi dice Agente/Titolare, non Personale: una voce di lavoro senza
       ambito esplicito resta Agenzia, come nel dettaglio contabile. */
    return 'agenzia';
  }
  function totaliBilancio(){
    var anno=ceAnno(), vista=ceVista(), conPrev=(vista==='provvisorio');
    var t={agenzia:{entrate:0,uscite:0,n:0},personale:{entrate:0,uscite:0,n:0},unico:{entrate:0,uscite:0,n:0}};
    var sezioni={}; try{ _ceSezioni().forEach(function(s){sezioni[s.id]=s.lato;}); }catch(e){}
    var voci=[]; try{ voci=_ceVociAnno(anno).filter(function(v){return v&&!v.eliminata;}); }catch(e){}
    /* v252: registrate con data futura solo in Provvisorio */
    var inclusaVista=function(v){ return conPrev || (v.natura!=='previsto' && !_ceFutura(v.data)); };
    var latoVoce=function(v){ return sezioni[v.sezione]==='entrate'?'entrate':'uscite'; };
    /* Personale: solo voci manuali personali + costi fissi personali.
       Le scadenze future e le voci previste entrano solo in Provvisorio. */
    try{
      voci.forEach(function(v){
        if(ambitoVoce(v)!=='personale'||!inclusaVista(v)) return;
        var lato=latoVoce(v);
        t.personale[lato]=_ceArr(t.personale[lato]+Math.abs(_ceN(v.importo))); t.personale.n++;
      });
      var oggi=_ceOggiISO();
      _ceCF().forEach(function(c){
        if(c.categoria!=='personali') return;
        var conta=false;
        _ceCFOccorrenze(c,anno).forEach(function(o){
          if(o.saltato||(!conPrev&&o.data>oggi)) return;
          t.personale.uscite=_ceArr(t.personale.uscite+o.imp); conta=true;
        });
        if(conta) t.personale.n++;
      });
    }catch(e){}
    /* Agenzia: stesso calcolo del dettaglio (provvigioni, altre entrate/spese,
       F24, costi fissi, voci manuali), secondo anno, Agente/Titolare e
       Effettivo/Provvisorio. Prima le card contavano solo voci manuali e
       costi fissi: senza entrate manuali mostravano Entrate €0 anche con
       provvigioni registrate. Le voci personali incluse dal dettaglio
       vengono tolte qui per non contarle due volte in Tutti. */
    try{
      var R=(CE.calcola||window.ceCalcolaContoEconomico)(anno);
      var Tv=conPrev?R.totPrev:R.totEff;
      t.agenzia.entrate=_ceArr(Tv.ricavi); t.agenzia.uscite=_ceArr(Tv.costi);
      t.agenzia.n=R.quanteProv||0;
      voci.forEach(function(v){
        if(!inclusaVista(v)) return;
        var conta=true;
        try{ if(CE.contaPerMe) conta=CE.contaPerMe(v,R.prospettiva,R.agenteUuid); }catch(e){}
        if(!conta) return;
        if(ambitoVoce(v)==='personale'){
          var lato=latoVoce(v);
          t.agenzia[lato]=_ceArr(t.agenzia[lato]-Math.abs(_ceN(v.importo)));
        }else t.agenzia.n++;
      });
      _ceCF().forEach(function(c){
        if(c.categoria==='personali') return;
        var conta=false;
        try{ if(CE.contaPerMe) conta=CE.contaPerMe(c,R.prospettiva,R.agenteUuid); }catch(e){}
        if(conta&&_ceCFOccorrenze(c,anno).some(function(o){return !o.saltato&&(conPrev||o.data<=_ceOggiISO());})) t.agenzia.n++;
      });
    }catch(e){
      /* Fallback senza calcolo dettaglio: voci manuali Agenzia + costi fissi. */
      try{
        voci.forEach(function(v){
          if(ambitoVoce(v)!=='agenzia'||!inclusaVista(v)) return;
          var lato=latoVoce(v);
          t.agenzia[lato]=_ceArr(t.agenzia[lato]+Math.abs(_ceN(v.importo))); t.agenzia.n++;
        });
        _ceCF().forEach(function(c){
          if(c.categoria==='personali') return;
          var conta=false;
          _ceCFOccorrenze(c,anno).forEach(function(o){
            if(o.saltato||(!conPrev&&o.data>_ceOggiISO())) return;
            t.agenzia.uscite=_ceArr(t.agenzia.uscite+o.imp); conta=true;
          });
          if(conta) t.agenzia.n++;
        });
      }catch(e2){}
    }
    /* Unico: agenzia (già senza voci personali manuali) + personale
       (voci manuali personali + costi fissi personali): nessun doppio. */
    t.unico.entrate=_ceArr(t.agenzia.entrate+t.personale.entrate);
    t.unico.uscite=_ceArr(t.agenzia.uscite+t.personale.uscite);
    t.unico.n=t.agenzia.n+t.personale.n;
    return t;
  }

  /* ---------- REGISTRO CONTABILE v246 ----------
     Tutti i movimenti datati, in ordine di data, con saldo
     progressivo. Provvigioni automatiche come righe; costi fissi dalle
     occorrenze; voce manuale collegata a un costo fisso saltata per non
     contare due volte la stessa spesa. Le previste/future sono incluse e
     marcate. Il pipeline provvisorio senza data resta fuori dal registro. */
  function regDataISO(v, annoFallback){
    var x=String(v||'').trim();
    var m=x.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if(m) return m[1]+'-'+m[2].padStart(2,'0')+'-'+m[3].padStart(2,'0');
    m=x.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if(m) return m[3]+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0');
    return annoFallback ? (annoFallback+'-01-01') : '';
  }
  function regProvDiAgente(p, ag){
    if(!ag) return true;
    var a=null; try{ if(typeof window._agenteDi==='function') a=window._agenteDi(p); }catch(e){}
    if(a&&a.uuid) return a.uuid===ag;
    var def=''; try{ if(typeof window._spesaAgenteDefault==='function') def=window._spesaAgenteDefault()||''; }catch(e){}
    return !def||ag===def;
  }
  function registroMovimenti(anno){
    var rows=[], D=Dd(), oggi=_ceOggiISO();
    var sezioni={}; try{ _ceSezioni().forEach(function(x){sezioni[x.id]=x.lato;}); }catch(e){}
    var push=function(data,descrizione,categoria,entrata,uscita,stato,ambito){
      entrata=_ceArr(Math.abs(_ceN(entrata))); uscita=_ceArr(Math.abs(_ceN(uscita)));
      if(!entrata&&!uscita) return;
      rows.push({data:data||'',descrizione:String(descrizione||'(senza nome)'),
        categoria:String(categoria||'Altro'),entrata:entrata,uscita:uscita,
        stato:String(stato||''),ambito:ambito||'Agenzia',saldo:0});
    };
    var voci=[]; try{ voci=_ceVociAnno(anno).filter(function(v){return v&&!v.eliminata;}); }catch(e){}
    { /* voci personali manuali + costi fissi personali */
      voci.forEach(function(v){
        if(ambitoVoce(v)!=='personale'||v.costoFissoId) return;
        var lato=sezioni[v.sezione]==='entrate'?'entrate':'uscite';
        push(regDataISO(v.data,anno),v.etichetta,_ceNomeSez(v.sezione||'struttura'),
          lato==='entrate'?v.importo:0,lato==='uscite'?v.importo:0,
          statoVoceBilancio(v),'Personale');
      });
      _ceCF().forEach(function(c){
        if(c.categoria!=='personali') return;
        _ceCFOccorrenze(c,anno).forEach(function(o){
          if(o.saltato) return;
          push(o.data,c.nome||'Costo fisso personale','Costi fissi personali',0,o.imp,
            o.data>oggi?'Prevista':(o.pagato?'Pagato':'Da pagare'),'Personale');
        });
      });
    }
    { /* provvigioni, incassi, F24, costi fissi e voci di lavoro */
      var R=null; try{ R=(CE.calcola||window.ceCalcolaContoEconomico)(anno); }catch(e){}
      var prosp=R?R.prospettiva:ceProspettiva(), ag=R?R.agenteUuid:'';
      var conta=function(rec){ try{ return CE.contaPerMe?CE.contaPerMe(rec,prosp,ag):true; }catch(e){ return true; } };
      (Array.isArray(D.provvigioni)?D.provvigioni:[]).forEach(function(p){
        if(!p) return;
        var data=regDataISO(p.data); if(!data||+data.slice(0,4)!==+anno) return;
        var nomi=[p.acquirente,p.venditore].filter(function(x){return x&&String(x).trim();}).join(' / ');
        var et=(p.descr||'Provvigione')+(nomi?' · '+nomi:'');
        var tot=_ceN(p.totale)||(_ceN(p.quotaA)+_ceN(p.quotaV));
        var lordo=_ceN(p.quotaAgenteLordo)||_ceN(p.quotaAgente);
        var netto=_ceN(p.quotaAgenteNetto);
        var statoProv=data>oggi?'Futura':'Registrata'; /* v252 */
        if(prosp==='titolare'){
          push(data,et,'Provvigioni',tot,0,statoProv);
          push(data,et,'Compensi agenti',0,netto>0?netto:lordo,statoProv);
        }else if(regProvDiAgente(p,ag)){
          push(data,et,'Provvigioni',lordo,0,statoProv);
          if(lordo>netto&&netto>0) push(data,'Trattenuta ufficio · '+et,'Trattenute ufficio',0,lordo-netto,statoProv);
        }
      });
      (Array.isArray(D.altriIncassi)?D.altriIncassi:[]).forEach(function(a){
        if(!a||a._fonteF24||!conta(a)) return;
        var data=regDataISO(a.data); if(!data||+data.slice(0,4)!==+anno) return;
        var fatta=String(a.stato||'').trim().toLowerCase()==='incassata';
        var et=a.cliente||a.descr||a.tipo||'Voce';
        if(String(a.direzione||'')==='uscita'){
          var diretta=/ape|perizia|documenti comune|visura|catastal|ipocatastal|fotografi|planimetri|rilievo|sanatoria|pratica edilizia|consulenza tecnica|rimborso spese/i.test(String(a.tipo||''))
            && a.sezioneBil!=='struttura';
          push(data,et,a.tipo||'Spese di struttura',0,a.importo,
            diretta?(fatta?'Anticipo rimborsato':'Anticipo da recuperare'):(fatta?'Pagata':'Da pagare'));
          if(diretta&&fatta) push(data,'Rimborso anticipo · '+et,'Anticipi da recuperare',a.importo,0,'Rimborsato');
        }else{
          push(data,et,a.tipo||'Altre entrate',a.importo,0,fatta?'Incassata':'Da incassare');
        }
      });
      (Array.isArray(D.f24)?D.f24:[]).forEach(function(f){
        if(!f||!conta(f)) return;
        var data=regDataISO(f.dataPagamento||f.scadenza);
        var annoF=data?+data.slice(0,4):null;
        var scad=regDataISO(f.scadenza);
        if(!data) data=scad;
        /* v251: il Registro è per data movimento; una riga datata 2028
           non deve stare nel Registro 2027 solo perché scadeva nel 2027. */
        if(!data||+data.slice(0,4)!==+anno) return;
        var pag=String(f.stato||'')==='pagato';
        var righe=Array.isArray(f.righe)?f.righe:[];
        var somma=righe.reduce(function(t,r){return t+_ceN(r&&r.importo);},0);
        var tot=_ceN(f.totale)||somma;
        var eti=f.descrizione||'F24';
        if(righe.length&&somma>0){
          righe.forEach(function(r){
            var imp=_ceN(r&&r.importo); if(imp<=0) return;
            var cat='Altro';
            try{ var c=(r&&r.cat)||(window._f24CatTributo?window._f24CatTributo(r&&r.codice,r&&r.sezione):'altro');
              cat=window._f24CatLabel?window._f24CatLabel(c):({inps:'Contributi INPS',ritenute:'Ritenute',irpef:'IRPEF / Imposte dirette',addizionali:'Addizionali',iva:'IVA',imu:'IMU / Tributi locali'})[c]||'Altro';
            }catch(e){}
            push(data,(r.descrizione||r.codice||eti),cat,0,imp,pag?'Versato':'Da versare');
          });
          var scarto=_ceArr(tot-somma);
          if(scarto>0.009) push(data,eti+' — differenza saldo/righe','Imposte e contributi',0,scarto,pag?'Versato':'Da versare');
          else if(scarto<-0.009) push(data,eti+' — differenza saldo/righe','Imposte e contributi',-scarto,0,pag?'Versato':'Da versare');
        }else push(data,eti,'Imposte e contributi',0,tot,pag?'Versato':'Da versare');
      });
      _ceCF().forEach(function(c){
        if(c.categoria==='personali'||!conta(c)) return;
        _ceCFOccorrenze(c,anno).forEach(function(o){
          if(o.saltato) return;
          push(o.data,c.nome||'Costo fisso',c.categoria==='business'?'Costi fissi Business':'Costi fissi Agenzia',0,o.imp,
            o.data>oggi?'Prevista':(o.pagato?'Pagato':'Da pagare'));
        });
      });
      voci.forEach(function(v){
        if(ambitoVoce(v)!=='agenzia'||v.costoFissoId||!conta(v)) return;
        var lato=sezioni[v.sezione]==='entrate'?'entrate':'uscite';
        push(regDataISO(v.data,anno),v.etichetta,_ceNomeSez(v.sezione||'struttura'),
          lato==='entrate'?v.importo:0,lato==='uscite'?v.importo:0,
          statoVoceBilancio(v));
      });
    }
    rows.sort(function(a,b){
      return String(a.data).localeCompare(String(b.data))
        || ((b.entrata>0)-(a.entrata>0))
        || a.descrizione.localeCompare(b.descrizione,'it');
    });
    var saldo=0;
    rows.forEach(function(r){ saldo=_ceArr(saldo+r.entrata-r.uscita); r.saldo=saldo; });
    return rows;
  }
  function registroFiltrati(rows){
    var q=String(registroFiltro.q||'').toLowerCase().trim();
    return rows.filter(function(r){
      if(registroFiltro.mese&&String(r.data).slice(5,7)!==registroFiltro.mese) return false;
      if(registroFiltro.categoria&&r.categoria!==registroFiltro.categoria) return false;
      if(q&&(r.descrizione+' '+r.categoria+' '+r.stato+' '+r.ambito+' '+r.data).toLowerCase().indexOf(q)<0) return false;
      return true;
    });
  }
  window.__ceRegistroReset=function(){ registroFiltro={mese:'',categoria:'',q:''}; registroFocusQ=false; };
  window.__ceRegistroFiltro=function(campo,valore){
    registroFiltro[campo]=String(valore||'');
    if(campo==='q') registroFocusQ=true;
    bilancioPanel();
  };
  window.__ceRegistroCSV=function(){
    var rows=window.__ceRegistroRowsCache||[];
    var q=function(x){ return '"'+String(x==null?'':x).replace(/"/g,'""')+'"'; };
    var num=function(x){ return Number(x||0).toFixed(2).replace('.',','); };
    var csv='\ufeff'+[['Data','Descrizione','Categoria','Ambito','Stato','Entrata','Uscita','Saldo progressivo'].join(';')]
      .concat(rows.map(function(r){ return [r.data,r.descrizione,r.categoria,r.ambito,r.stato,num(r.entrata),num(r.uscita),num(r.saldo)].map(q).join(';'); })).join('\r\n');
    var a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
    a.download='registro-contabile-'+ceAnno()+'.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function(){ URL.revokeObjectURL(a.href); },1000);
  };
  window.__ceRegistroStampa=function(){
    var rows=window.__ceRegistroRowsCache||[];
    var w=window.open('','_blank'); if(!w){ toast('Consenti le finestre popup per stampare','#DC2626'); return; }
    var totE=rows.reduce(function(t,r){return t+r.entrata;},0), totU=rows.reduce(function(t,r){return t+r.uscita;},0);
    w.document.write('<!doctype html><html lang="it"><head><meta charset="utf-8"><title>Registro contabile '+ceAnno()+'</title>'
      +'<style>body{font-family:Arial,sans-serif;color:#111;margin:24px}h1{font-size:20px}table{width:100%;border-collapse:collapse;font-size:12px}th,td{border-bottom:1px solid #ddd;padding:6px;text-align:left}td.n,th.n{text-align:right;white-space:nowrap}.pos{color:#15803D;font-weight:bold}.neg{color:#B91C1C;font-weight:bold}thead th{background:#f3f4f6}tbody tr:nth-child(even){background:#f9fafb}tfoot td{font-weight:bold;border-top:2px solid #111}@media print{body{margin:10mm}}</style></head><body>'
      +'<h1>Registro contabile · '+ceAnno()+'</h1>'
      +'<table><thead><tr><th>Data</th><th>Descrizione</th><th>Categoria</th><th>Ambito</th><th>Stato</th><th class="n h-ent">Entrata</th><th class="n h-usc">Uscita</th><th class="n">Saldo</th></tr></thead><tbody>'
      +rows.map(function(r){ return '<tr><td>'+esc(r.data)+'</td><td>'+esc(r.descrizione)+'</td><td>'+esc(r.categoria)+'</td><td>'+esc(r.ambito)+'</td><td>'+esc(r.stato)+'</td><td class="n">'+(r.entrata?_ceE(r.entrata):'')+'</td><td class="n">'+(r.uscita?_ceE(r.uscita):'')+'</td><td class="n">'+_ceE(r.saldo)+'</td></tr>'; }).join('')
      +'</tbody><tfoot><tr><td colspan="5">Totali selezione</td><td class="n">'+_ceE(totE)+'</td><td class="n">'+_ceE(totU)+'</td><td class="n">'+_ceE(totE-totU)+'</td></tr></tfoot></table>'
      +'<script>window.onload=function(){window.print()}<\/script></body></html>');
    w.document.close();
  };

  window.__ceVoceRicorrente=function(id){
    var v=_ceVoci().find(function(x){return x&&x.id===id;}); if(!v) return;
    if(v.costoFissoId){ toast('Costo fisso già creato'); return; }
    var freq=v.ricorrenza&&v.ricorrenza!=='unica'?v.ricorrenza:'mensile';
    var data=String(v.data||_ceOggiISO()).slice(0,7);
    var c={id:'cf_'+Date.now().toString(36)+Math.random().toString(36).slice(2,7),
      nome:v.etichetta||'Spesa ricorrente', categoria:(ambitoVoce(v)==='personale'?'personali':'agenzia'),
      importo:Math.abs(_ceN(v.importo)), freq:freq, dal:data, al:'', giorno:parseInt(String(v.data||'').slice(8,10),10)||1,
      note:'Creato da voce bilancio', mesi:{}, _creato:new Date().toISOString(), _modificata:Date.now()};
    if(v.spesaDi) c.spesaDi=v.spesaDi;
    _ceCFTutti().push(c); v.costoFissoId=c.id; v.ricorrenza=freq;
    try{window.saveD&&window.saveD();}catch(e){}
    toast('Costo fisso '+freq+' creato'); bilancioPanel();
  };
  var ultimoEliminato=null;
  window.__ceAnnullaEliminazione=function(){
    if(!ultimoEliminato) return;
    var v=ultimoEliminato; ultimoEliminato=null;
    v.eliminata=false; v._modificata=Date.now();
    if(!_ceVoci().some(function(x){return x&&x.id===v.id;})) _ceVoci().push(v);
    try{window.saveD&&window.saveD();}catch(e){}
    try{ceDisegna();}catch(e){}
    setTimeout(bilancioPanel,200); toast('Eliminazione annullata');
  };
  /* Soft-delete annullabile: _ceVociAnno sotto filtra eliminata */
  try{
    var oldElimina=window._ceEliminaVoce;
    window._ceEliminaVoce=function(id){
      var v=_ceVoci().find(function(x){return x&&x.id===id;});
      if(!v){ if(oldElimina) oldElimina(id); return; }
      if(!window.confirm('Eliminare questa voce? Potrai annullare subito dopo.')) return;
      ultimoEliminato=v; v.eliminata=true; v._modificata=Date.now();
      try{window.saveD&&window.saveD();}catch(e){}
      try{ceDisegna();}catch(e){}
      setTimeout(bilancioPanel,200);
      toast('Voce eliminata: usa Annulla nel pannello separazione');
    };
  }catch(e){}

  /* ---------- BILANCIO redesign v220 ----------
     Solo presentazione: stessi dati, stessi calcoli, stesse funzioni.
     La shell chiarisce ambito/anno/azioni; il dettaglio contabile esistente
     resta sotto, con testata e comandi storici nelle opzioni avanzate. */
  function ceRdStyle(){
    if(document.getElementById('ce-redesign-style-v250')) return;
    var st=document.createElement('style'); st.id='ce-redesign-style-v250';
    st.textContent=[
      '#ce-wrap .ce-rd{font-family:inherit;color:var(--text);margin:0 0 8px;height:auto;min-height:0}',
      '#ce-wrap .ce-rd-head{display:flex;gap:8px;align-items:flex-start;flex-wrap:wrap;margin-bottom:7px}',
      '#ce-wrap .ce-rd-title{font-size:1.35rem;font-weight:800;letter-spacing:-.3px;line-height:1.15}',
      '#ce-wrap .ce-rd-sub{font-size:.82rem;color:var(--text3);margin-top:0;line-height:1.25;line-height:1.3;max-width:680px}',
      '#ce-wrap .ce-rd-controls{margin-left:auto;display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end}',
      '#ce-wrap .ce-rd-seg{display:inline-flex;gap:2px;padding:3px;border:1px solid var(--border);border-radius:11px;background:var(--bg2)}',
      '#ce-wrap .ce-rd-seg button{border:0;background:transparent;color:var(--text2);font:inherit;font-size:.82rem;font-weight:700;padding:5px 10px;border-radius:8px;cursor:pointer}',
      '#ce-wrap .ce-rd-seg button.on{background:var(--brand);color:#fff;box-shadow:0 2px 8px rgba(0,0,0,.14)}',
      '#ce-wrap .ce-rd-seg button.on.personale{background:#7C3AED}',
      '#ce-wrap .ce-rd-cards{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:7px 0}',
      '#ce-wrap .ce-rd-fondo{font-family:inherit;color:var(--text);margin:8px 0 0;height:auto;min-height:0}',
      '#ce-wrap .ce-rd-fondo .ce-rd-groups{margin:7px 0}',
      '#ce-wrap .ce-rd-card{background:var(--bg2);border:1px solid var(--border);border-top:3px solid var(--c);border-radius:12px;padding:9px 12px;height:auto;min-height:0;min-width:0}',
      '#ce-wrap .ce-rd-card .et{font-size:.78rem;font-weight:700;color:var(--text2)}',
      '#ce-wrap .ce-rd-card .val{font-size:1.3rem;font-weight:800;letter-spacing:-.4px;margin:1px 0;line-height:1.15;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '#ce-wrap .ce-rd-card .sot{font-size:.74rem;color:var(--text3);line-height:1.25}',
      '#ce-wrap .ce-rd-actions{display:flex;gap:6px;flex-wrap:wrap;margin:7px 0}',
      '#ce-wrap .ce-rd-actions .btn{min-height:34px;padding-top:6px;padding-bottom:6px}',
      '#ce-wrap .ce-rd-nav{display:flex;gap:4px;flex-wrap:wrap;padding:3px;border:1px solid var(--border);border-radius:11px;background:var(--bg2);margin:7px 0}',
      '#ce-wrap .ce-rd-nav button{flex:1;min-width:132px;border:0;background:transparent;color:var(--text2);font:inherit;font-size:.86rem;font-weight:700;padding:6px 9px;border-radius:9px;cursor:pointer}',
      '#ce-wrap .ce-rd-nav button.on{background:var(--bg);color:var(--brand-dark,#1D4ED8);box-shadow:0 1px 5px rgba(15,23,42,.12)}',
      '#ce-wrap .ce-rd-second{display:flex;gap:12px 44px;align-items:center;flex-wrap:wrap;margin:2px 0 9px}',
      '#ce-wrap .ce-rd-second-group{display:flex;gap:10px;align-items:center;flex-wrap:wrap;min-width:0}',
      '#ce-wrap .ce-rd-second .lab{font-size:.72rem;font-weight:800;text-transform:uppercase;letter-spacing:.4px;color:var(--text3)}',
      '#ce-wrap .ce-rd-groups{background:var(--bg2);border:1px solid var(--border);border-radius:12px;overflow:hidden;margin:7px 0;height:auto;min-height:0}',
      '#ce-wrap .ce-rd-groups-h{padding:7px 11px;border-bottom:1px solid var(--border);display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}',
      '#ce-wrap .ce-rd-groups-h b{font-size:.95rem}',
      '#ce-wrap .ce-rd-groups-h span{font-size:.78rem;color:var(--text3)}',
      '#ce-wrap .ce-rd-group{padding:6px 11px;height:auto;min-height:0;border-bottom:1px solid var(--border)}',
      '#ce-wrap .ce-rd-group:last-child{border-bottom:0}',
      '#ce-wrap .ce-rd-group-h{display:flex;justify-content:space-between;gap:8px;font-weight:800;font-size:.84rem;margin-bottom:1px;line-height:1.25;min-width:0}',
      '#ce-wrap .ce-rd-group-h span:first-child{min-width:0;overflow-wrap:anywhere;line-height:1.35}',
      '#ce-wrap .ce-rd-group-h span:last-child{flex:0 0 auto;white-space:nowrap}',
      '#ce-wrap .ce-rd-row{display:flex;align-items:center;gap:5px;flex-wrap:wrap;padding:4px 0;height:auto;min-height:0;border-top:1px dotted var(--border);font-size:.84rem}',
      '#ce-wrap .ce-rd-row:first-of-type{border-top:0}',
      '#ce-wrap .ce-rd-row .main{flex:1;min-width:210px;overflow-wrap:anywhere;line-height:1.25}',
      '#ce-wrap .ce-rd-row .btn{flex:0 0 auto}',
      '#ce-wrap .ce-rd-row .meta{display:block;color:var(--text3);font-size:.74rem;margin-top:0;line-height:1.25}',
      '#ce-wrap .ce-rd-badge{display:inline-block;padding:2px 7px;border:1px solid var(--border);border-radius:999px;font-size:.7rem;font-weight:700;color:var(--text2);background:var(--bg)}',
      '#ce-wrap .ce-rd-empty{padding:8px 11px;color:var(--text3);font-size:.85rem}',
      '#ce-wrap details.ce-rd-advanced{margin:7px 0;border:1px solid var(--border);border-radius:11px;background:var(--bg2);padding:7px 11px}',
      '#ce-wrap details.ce-rd-advanced>summary{cursor:pointer;font-weight:700;font-size:.84rem;color:var(--text2)}',
      '#ce-wrap .ce-rd-advanced-body{padding-top:7px}',
      '#ce-corpo.ce-registro-on>*:not(#ce-separato):not(#ce-bilancio-fondo-v245){display:none!important}',
      '#ce-wrap .ce-reg-tools{display:flex;gap:6px;flex-wrap:wrap;align-items:center;padding:8px 11px;border-bottom:1px solid var(--border)}',
      '#ce-wrap .ce-reg-tools .finput,#ce-wrap .ce-reg-tools .fselect{width:auto;min-width:0;padding:7px 9px}',
      '#ce-wrap .ce-reg-tools .cerca{flex:1;min-width:150px}',
      '#ce-wrap .ce-reg-scroll{overflow-x:auto}',
      '#ce-wrap table.ce-reg{width:100%;min-width:680px;border-collapse:collapse;font:inherit;font-size:.84rem}',
      '#ce-wrap table.ce-reg th,#ce-wrap table.ce-reg td{padding:6px 9px;border-bottom:1px solid var(--border);text-align:left;vertical-align:top}',
      '#ce-wrap table.ce-reg th{color:var(--text2);font-size:.74rem;text-transform:uppercase;letter-spacing:.3px;background:var(--bg)}',
      '#ce-wrap table.ce-reg td.n,#ce-wrap table.ce-reg th.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}',
      '#ce-wrap table.ce-reg tfoot td{font-weight:800;border-top:2px solid var(--text)}',
      '#ce-wrap .ce-reg-prev{color:#B45309;font-weight:700}',
      '#ce-wrap .ce-rd-form{border:1px solid var(--border)!important;border-radius:14px!important;background:var(--bg2)!important;padding:10px!important;margin:5px 0}',
      '#ce-wrap .ce-rd-form-title{font-weight:800;font-size:.95rem;margin-bottom:6px}',
      '#ce-wrap .ce-rd-form-grid{display:grid!important;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px!important;align-items:end!important}',
      '#ce-wrap .ce-rd-form-grid>div{min-width:0!important}',
      '#ce-wrap .ce-rd-form .flabel{display:block;margin-bottom:4px}',
      '#ce-wrap .ce-rd-form .finput,#ce-wrap .ce-rd-form .fselect{width:100%;max-width:100%;min-width:0;box-sizing:border-box;text-overflow:ellipsis}',
      '#ce-wrap .ce-rd-form select.fselect{position:relative;z-index:2;pointer-events:auto!important;cursor:pointer;appearance:auto;-webkit-appearance:menulist}',
      '#ce-wrap .ce-rd-form #ce-f-ambito,#ce-wrap .ce-rd-form #ce-f-catspesa,#ce-wrap .ce-rd-form #ce-f-ricorrenza{pointer-events:auto!important;cursor:pointer}',
      '#ce-wrap .ce-rd-form #ce-f-chi{padding-right:34px}',
      '#ce-wrap{left:0!important;width:100%;max-width:100vw;box-sizing:border-box;overflow-x:hidden}',
      '#ce-wrap .ce-rd-scroll{padding:8px!important;overflow-x:hidden!important}',
      '#ce-wrap .ce-rd,#ce-wrap .ce-doc{max-width:100%;box-sizing:border-box;overflow-x:hidden}',
      '#ce-wrap .ce-rd-anno{display:inline-flex;align-items:center;gap:6px;margin-top:5px;padding:5px 11px;border-radius:999px;background:var(--brand);color:#fff;font-size:.92rem;font-weight:800;letter-spacing:.2px}',
      '#ce-wrap .ce-rd-anno b{font-size:1.08rem;line-height:1}',
      '#ce-wrap .ce-rd-mostra{font-size:.78rem;font-weight:800;color:var(--text2);white-space:nowrap}',
      '#ce-wrap .ce-rd-anno-sel{width:auto!important;min-width:112px;padding:8px 34px 8px 12px!important;border:2px solid var(--brand)!important;border-radius:11px!important;background:var(--bg2)!important;color:var(--text)!important;font:inherit;font-size:1.05rem;font-weight:800!important;box-shadow:0 2px 8px rgba(0,0,0,.10)}',
      '#ce-wrap .ce-reg-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 12px;border-bottom:1px solid var(--border);background:var(--bg)}',
      '#ce-wrap .ce-reg-head .tit{font-size:1.08rem;font-weight:800}',
      '#ce-wrap .ce-reg-head .anno{padding:4px 10px;border-radius:999px;background:var(--brand);color:#fff;font-size:1rem;font-weight:800}',
      '#ce-wrap .ce-reg-head .meta{font-size:.8rem;color:var(--text3)}',
      '#ce-wrap .ce-reg-scroll{overflow:auto;max-height:72vh}',
      '#ce-wrap table.ce-reg{font-size:.88rem;line-height:1.3}',
      '#ce-wrap table.ce-reg thead th{position:sticky;top:0;z-index:2;padding:9px 10px;background:var(--bg2);color:var(--text);font-size:.76rem;border-bottom:2px solid var(--border)}',
      '#ce-wrap table.ce-reg th.h-ent{color:#15803D}#ce-wrap table.ce-reg th.h-usc{color:#B91C1C}',
      '#ce-wrap table.ce-reg tbody td{padding:7px 10px;vertical-align:middle}',
      '#ce-wrap table.ce-reg tbody tr:nth-child(even){background:rgba(100,116,139,.07)}',
      '#ce-wrap table.ce-reg tbody tr:hover{background:rgba(37,99,235,.08)}',
      '#ce-wrap table.ce-reg td.data{white-space:nowrap;color:var(--text2);font-weight:700;font-variant-numeric:tabular-nums}',
      '#ce-wrap table.ce-reg td.desc{min-width:220px}#ce-wrap table.ce-reg td.desc b{font-weight:700}',
      '#ce-wrap table.ce-reg td.cat{color:var(--text2);white-space:nowrap}',
      '#ce-wrap .ce-reg-stato{display:inline-block;margin-left:6px;padding:1px 7px;border:1px solid var(--border);border-radius:999px;background:var(--bg);color:var(--text3);font-size:.7rem;font-weight:700;white-space:nowrap}',
      '#ce-wrap .ce-reg-stato.prev{border-color:#F59E0B;color:#B45309;background:rgba(245,158,11,.10)}',
      '#ce-wrap table.ce-reg td.n{font-weight:800}',
      '#ce-wrap .ce-reg-pos{color:#15803D!important}#ce-wrap .ce-reg-neg{color:#B91C1C!important}',
      '#ce-wrap table.ce-reg td.saldo{font-weight:800}',
      '#ce-wrap table.ce-reg td.saldo span{display:inline-block;min-width:96px;padding:3px 8px;border-radius:8px;text-align:right}',
      '#ce-wrap table.ce-reg td.saldo.pos span{color:#15803D;background:rgba(22,163,74,.11)}',
      '#ce-wrap table.ce-reg td.saldo.neg span{color:#B91C1C;background:rgba(220,38,38,.11)}',
      '#ce-wrap table.ce-reg tfoot td{padding:9px 10px;background:var(--bg2)}',
      '@media(max-width:760px){#ce-wrap .ce-rd-controls{align-items:center}#ce-wrap .ce-rd-mostra{flex:0 0 auto}#ce-wrap .ce-rd-anno-sel{flex:0 0 auto}#ce-wrap table.ce-reg{min-width:620px;font-size:.84rem}#ce-wrap table.ce-reg td.desc{min-width:180px}#ce-wrap .ce-reg-scroll{max-height:68vh}}',
      '@media(max-width:760px){#ce-wrap .ce-rd-title{font-size:1.2rem}#ce-wrap .ce-rd-controls{margin-left:0;justify-content:flex-start;width:100%}#ce-wrap .ce-rd-seg{flex-wrap:wrap}#ce-wrap .ce-rd-cards{grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}#ce-wrap .ce-rd-card{padding:8px 9px}#ce-wrap .ce-rd-card .val{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:1.08rem}#ce-wrap .ce-rd-nav button{min-width:calc(50% - 6px)}#ce-wrap .ce-rd-actions .btn{flex:1 1 calc(50% - 6px)}#ce-wrap .ce-rd-form-grid{grid-template-columns:1fr!important}#ce-wrap .ce-rd-form-grid>div{min-width:0!important;width:100%}#ce-wrap .ce-rd-row .main{min-width:0;flex:1 1 100%}#ce-wrap .ce-grid{grid-template-columns:1fr!important}#ce-wrap .ce-riga,#ce-wrap .ce-sez{padding-left:12px!important;padding-right:12px!important;flex-wrap:wrap}#ce-wrap .ce-rd-second{align-items:flex-start;gap:14px 20px}#ce-wrap .ce-rd-second-group{flex:1 1 100%;align-items:center}#ce-wrap .ce-rd-second .lab{flex:0 0 104px;text-align:left}#ce-wrap .ce-rd-second .ce-rd-seg{flex:1;min-width:0}#ce-wrap .ce-rd-second .ce-rd-seg button{flex:1;padding-left:8px;padding-right:8px}#ce-wrap .ce-rd-group-h{align-items:flex-start}#ce-wrap .ce-rd-form .fselect{font-size:.92rem}}'
    ].join('\n');
    document.head.appendChild(st);
  }
  window.__ceRdVai=function(doc){ if(vistaBilancio==='registro') vistaBilancio=ceVista(); if(window._ceVaiDoc) window._ceVaiDoc(doc); };
  window.__ceVistaBilancio=function(v){
    vistaBilancio=v;
    if(ceDoc()!=='economico'&&window._ceVaiDoc){ window._ceVaiDoc('economico'); setTimeout(function(){ if(v!=='registro'&&window._ceVaiVista) window._ceVaiVista(v); bilancioPanel(); },160); }
    else if(v==='registro') bilancioPanel();
    else if(window._ceVaiVista){ window._ceVaiVista(v); setTimeout(bilancioPanel,60); }
    else bilancioPanel();
  };
  window.__ceRdApriVoce=function(lato){ if(vistaBilancio==='registro'){ vistaBilancio='effettivo'; if(window._ceVaiVista) window._ceVaiVista('effettivo'); }
    var sez=(lato==='entrate')?'ricavi':'struttura';
    var apri=function(){
      if(window._ceApriForm) window._ceApriForm(sez);
      setTimeout(function(){
        var el=document.getElementById('ce-f-et');
        if(el){ el.scrollIntoView({behavior:'smooth',block:'center'}); el.focus(); }
      },180);
    };
    if(ceDoc()!=='economico'&&window._ceVaiDoc){ window._ceVaiDoc('economico'); setTimeout(apri,160); }
    else apri();
  };
  /* v249: Modifica da Ultimi movimenti (in fondo) deve aprire il form
     della voce e portarlo in vista. Il form vive nel prospetto economico:
     da Registro/Confronto/altri documenti prima si torna lì, altrimenti
     il click sembrava non fare nulla. */
  window.__ceRdModificaVoce=function(id){
    if(!id) return;
    var mostra=function(){
      try{ bilancioPanel(); formExtra(); }catch(e){}
      var el=document.getElementById('ce-f-et');
      if(!el) return false;
      var box=el.closest?el.closest('.ce-rd-form'):null;
      (box||el).scrollIntoView({behavior:'smooth',block:'center'});
      setTimeout(function(){ try{ el.focus({preventScroll:true}); }catch(e){ el.focus(); } },350);
      return true;
    };
    var apri=function(){
      vistaBilancio='effettivo';
      if(ceVista()!=='effettivo'&&window._ceVaiVista) window._ceVaiVista('effettivo');
      if(window._ceModificaVoce) window._ceModificaVoce(id);
      setTimeout(function(){ if(!mostra()) setTimeout(mostra,240); },90);
    };
    if(ceDoc()!=='economico'&&window._ceVaiDoc){ window._ceVaiDoc('economico'); setTimeout(apri,160); }
    else apri();
  };
  window.__ceRdCostoRicorrente=function(){ if(vistaBilancio==='registro'){ vistaBilancio='effettivo'; if(window._ceVaiVista) window._ceVaiVista('effettivo'); }
    var apri=function(){ if(window._ceCFApri) window._ceCFApri('nuovo'); };
    if(ceDoc()!=='costi'&&window._ceVaiDoc){ window._ceVaiDoc('costi'); setTimeout(apri,160); }
    else apri();
  };
  function ceRdDecorateOriginal(corpo,shell){
    if(!corpo||!shell) return;
    var adv=shell.querySelector('.ce-rd-advanced-body'); if(!adv) return;
    var testa=corpo.querySelector(':scope > .ce-testa');
    if(testa&&!adv.contains(testa)) adv.appendChild(testa);
    var info=corpo.querySelector(':scope > .ce-info');
    if(info&&!adv.contains(info)) adv.appendChild(info);
    var kpi=corpo.querySelector(':scope > .ce-kpi');
    if(kpi&&!adv.contains(kpi)) adv.appendChild(kpi);
    Array.prototype.slice.call(corpo.children).forEach(function(el){
      if(el===shell||el.id==='ce-separato') return;
      var txt=(el.textContent||'');
      if(el.querySelector&&el.querySelector('.ce-ling')&&/Conto economico/.test(txt)&&/Costi fissi/.test(txt)&&!adv.contains(el)) adv.appendChild(el);
    });
  }
  function ceRdFondo(corpo,sig,html){
    if(!corpo) return;
    var fondo=document.getElementById('ce-bilancio-fondo-v245');
    if(!fondo){ fondo=document.createElement('div'); fondo.id='ce-bilancio-fondo-v245'; fondo.className='ce-rd ce-rd-fondo'; }
    if(fondo.dataset.sig!==sig){ fondo.innerHTML=html; fondo.dataset.sig=sig; }
    /* Ricerca/filtri v231 e voci manuali restano sotto il dettaglio;
       Ultimi movimenti è l'ultimo blocco del Bilancio. */
    var cerca=document.getElementById('v231-bilancio');
    if(cerca&&corpo.contains(cerca)&&cerca.nextSibling!==fondo) corpo.insertBefore(cerca,fondo.parentNode===corpo?fondo:null);
    if(corpo.lastChild!==fondo) corpo.appendChild(fondo);
    if(cerca&&corpo.contains(cerca)&&cerca.nextSibling!==fondo) corpo.insertBefore(cerca,fondo);
  }
  function bilancioPanel(){
    var corpo=document.getElementById('ce-corpo');
    if(!corpo){
      var wrap=document.getElementById('ce-wrap');
      if(!wrap) return;
      corpo=document.createElement('div'); corpo.id='ce-corpo'; corpo.className='ce-doc';
      wrap.appendChild(corpo); console.warn(LOG,'ce-corpo ricreato in ce-wrap');
    }
    ceRdStyle();
    var anno=ceAnno(), doc=ceDoc(), vista=ceVista(), prosp=ceProspettiva();
    if(vistaBilancio!=='registro') vistaBilancio=vista;
    var registroRows=(vistaBilancio==='registro')?registroMovimenti(anno):[];
    var registroRowsFiltrati=registroFiltrati(registroRows);
    if(vistaBilancio==='registro') window.__ceRegistroRowsCache=registroRowsFiltrati;
    var t; try{t=totaliBilancio();}catch(e){console.warn(LOG,'totaliBilancio',e); t={agenzia:{entrate:0,uscite:0,n:0},personale:{entrate:0,uscite:0,n:0},unico:{entrate:0,uscite:0,n:0}};}
    var sel=t.unico;
    if(vistaBilancio==='registro') sel={
      entrate:_ceArr(registroRows.reduce(function(x,r){return x+r.entrata;},0)),
      uscite:_ceArr(registroRows.reduce(function(x,r){return x+r.uscita;},0)),
      n:registroRows.length};
    var voci=[];
    try{ voci=_ceVociAnno(anno).filter(function(v){return v&&!v.eliminata;}); }catch(e){}
    var sig=['v252',anno,doc,vista,vistaBilancio,prosp,sel.entrate,sel.uscite,sel.n,registroFiltro.mese,registroFiltro.categoria,registroFiltro.q,
      registroRows.map(function(r){return [r.data,r.descrizione,r.categoria,r.entrata,r.uscita,r.saldo].join(':');}).join(','),
      voci.map(function(v){return [v.id,v.etichetta,v.importo,v.sezione,v.data,v.natura,v.ambito,v.categoriaSpesa,v.ricorrenza,v.costoFissoId].join(':');}).join(','),
      ultimoEliminato?ultimoEliminato.id:''].join('|');
    var old=document.getElementById('ce-separato');
    var fondoOld=document.getElementById('ce-bilancio-fondo-v245');
    var cercaOld=document.getElementById('v231-bilancio');
    if(old&&old.classList.contains('ce-rd')&&old.dataset.sig===sig&&corpo.contains(old)
      &&fondoOld&&corpo.lastChild===fondoOld&&(!cercaOld||cercaOld.nextSibling===fondoOld)){
      corpo.classList.toggle('ce-registro-on',vistaBilancio==='registro');
      ceRdDecorateOriginal(corpo,old); return;
    }
    if(old) old.remove();
    var vistaNome={effettivo:'Effettivo',provvisorio:'Provvisorio',registro:'Registro contabile',confronto:'Confronto'}[vistaBilancio]||vistaBilancio;
    var annoOggi=new Date().getFullYear(), anni=[];
    for(var a=annoOggi-3;a<=annoOggi+1;a++) anni.push(a);
    if(anni.indexOf(anno)<0){ anni.push(anno); anni.sort(function(x,y){return x-y;}); }
    var nav=[['economico','Riepilogo'],['cassa','Movimenti'],['costi','Costi fissi'],['mensile','Mese per mese']]
      .map(function(x){return '<button type="button" class="'+(doc===x[0]?'on':'')+'" onclick="__ceRdVai(\''+x[0]+'\')">'+x[1]+'</button>';}).join('');
    var card=function(et,val,col,sot){
      return '<div class="ce-rd-card" style="--c:'+col+'"><div class="et">'+et+'</div>'
        +'<div class="val" style="color:'+(et==='Saldo'?(val>=0?'#15803D':'#B91C1C'):'var(--text)')+'">'+_ceE(val)+'</div>'
        +'<div class="sot">'+sot+'</div></div>';
    };
    var gruppi={};
    voci.forEach(function(v){
      var k=v.sezione||'struttura';
      if(!gruppi[k]) gruppi[k]={nome:_ceNomeSez(k),tot:0,voci:[]};
      gruppi[k].tot=_ceArr(gruppi[k].tot+Math.abs(_ceN(v.importo))); gruppi[k].voci.push(v);
    });
    var gruppiHtml=Object.keys(gruppi).sort(function(a,b){return gruppi[a].nome.localeCompare(gruppi[b].nome,'it');}).map(function(k){
      var g=gruppi[k];
      return '<div class="ce-rd-group"><div class="ce-rd-group-h"><span>'+esc(g.nome)+'</span><span>'+_ceE(g.tot)+'</span></div>'
        +g.voci.map(function(v){
          var amb=ambitoVoce(v);
          return '<div class="ce-rd-row"><span class="main"><b>'+esc(v.etichetta||'(senza nome)')+'</b> · '+_ceE(Math.abs(_ceN(v.importo)))
            +'<span class="meta">'+(v.data?esc(String(v.data).slice(0,10))+' · ':'')+(v.natura==='previsto'?'Prevista':(_ceFutura(v.data)?'Registrata · futura (solo Provvisorio)':'Già registrata'))
            +(v.categoriaSpesa?' · '+esc(v.categoriaSpesa):'')+(v.ricorrenza?' · '+esc(v.ricorrenza):'')+'</span></span>'
            +'<span class="ce-rd-badge">'+(amb==='agenzia'?'Agenzia':'Personale')+'</span>'
            +(v.costoFissoId?'<span class="ce-rd-badge" style="color:#15803D">Ricorrente attiva</span>'
              :'<button class="btn btn-outline btn-sm" onclick="__ceVoceRicorrente(\''+esc(v.id)+'\')">Rendi ricorrente</button>')
            +'<button type="button" class="btn btn-outline btn-sm" data-ce-id="'+esc(v.id)+'" onclick="__ceRdModificaVoce(this.dataset.ceId)">Modifica</button>'
            +'<button class="btn btn-outline btn-sm" style="color:#B91C1C" onclick="_ceEliminaVoce(\''+esc(v.id)+'\')">Elimina</button></div>';
        }).join('')+'</div>';
    }).join('');
    var sezioniLato={}; try{ _ceSezioni().forEach(function(x){sezioniLato[x.id]=x.lato;}); }catch(e){}
    /* v252: niente movimenti anticipati in Ultimi movimenti */
    var ultimiHtml=voci.filter(function(v){return !_ceFutura(v.data);}).slice().sort(function(a,b){
      return String(b.data||'').localeCompare(String(a.data||''))
        || ((b._modificata||0)-(a._modificata||0));
    }).slice(0,8).map(function(v){
      var entrata=sezioniLato[v.sezione]==='entrate';
      var amb=ambitoVoce(v);
      return '<div class="ce-rd-row"><span class="main"><b>'+esc(v.etichetta||'(senza nome)')+'</b> · '
        +(entrata?'+':'−')+''+_ceE(Math.abs(_ceN(v.importo)))
        +'<span class="meta">'+(v.data?esc(String(v.data).slice(0,10))+' · ':'')+esc(_ceNomeSez(v.sezione||'struttura'))
        +' · '+(v.natura==='previsto'?'Prevista':'Già registrata')+'</span></span>'
        +'<span class="ce-rd-badge">'+(amb==='agenzia'?'Agenzia':'Personale')+'</span>'
        +'<button type="button" class="btn btn-outline btn-sm" data-ce-id="'+esc(v.id)+'" onclick="__ceRdModificaVoce(this.dataset.ceId)">Modifica</button></div>';
    }).join('');
    var registroHtml='';
    if(vistaBilancio==='registro'){
      var categorie=[...new Set(registroRows.map(function(r){return r.categoria;}))].sort(function(a,b){return a.localeCompare(b,'it');});
      var mesi=['Gennaio','Febbraio','Marzo','Aprile','Maggio','Giugno','Luglio','Agosto','Settembre','Ottobre','Novembre','Dicembre'];
      var totRegE=registroRowsFiltrati.reduce(function(x,r){return x+r.entrata;},0);
      var totRegU=registroRowsFiltrati.reduce(function(x,r){return x+r.uscita;},0);
      registroHtml='<div class="ce-rd-groups"><div class="ce-reg-head"><span class="tit">Registro contabile</span><span class="anno">Anno '+anno+'</span><span class="meta">'+registroRowsFiltrati.length+' movimenti · previste e future incluse e marcate, pipeline senza data escluso</span></div>'
        +'<div class="ce-reg-tools"><input id="ce-reg-q" class="finput cerca" type="search" placeholder="Cerca descrizione o categoria" value="'+esc(registroFiltro.q)+'" oninput="__ceRegistroFiltro(\'q\',this.value)">'
        +'<select class="fselect" onchange="__ceRegistroFiltro(\'mese\',this.value)"><option value="">Tutti i mesi</option>'
        +mesi.map(function(m,i){var v=String(i+1).padStart(2,'0');return '<option value="'+v+'"'+(registroFiltro.mese===v?' selected':'')+'>'+m+'</option>';}).join('')+'</select>'
        +'<select class="fselect" onchange="__ceRegistroFiltro(\'categoria\',this.value)"><option value="">Tutte le categorie</option>'
        +categorie.map(function(c){return '<option value="'+esc(c)+'"'+(registroFiltro.categoria===c?' selected':'')+'>'+esc(c)+'</option>';}).join('')+'</select>'
        +'<button class="btn btn-outline btn-sm" onclick="__ceRegistroCSV()">Export CSV</button>'
        +'<button class="btn btn-outline btn-sm" onclick="__ceRegistroStampa()">Stampa / PDF</button></div>'
        +'<div class="ce-reg-scroll"><table class="ce-reg"><thead><tr><th>Data</th><th>Descrizione</th><th>Categoria</th><th class="n h-ent">Entrata</th><th class="n h-usc">Uscita</th><th class="n">Saldo progressivo</th></tr></thead><tbody>'
        +(registroRowsFiltrati.length?registroRowsFiltrati.map(function(r){
          return '<tr><td class="data">'+esc(r.data)+'</td><td class="desc"><b>'+esc(r.descrizione)+'</b>'+'<span class="ce-reg-stato">'+esc(r.ambito)+'</span>'+(r.stato?'<span class="ce-reg-stato'+((r.stato==='Prevista'||r.stato==='Futura')?' prev':'')+'">'+esc(r.stato)+'</span>':'')+'</td><td class="cat">'+esc(r.categoria)+'</td><td class="n ce-reg-pos">'+(r.entrata?'+'+_ceE(r.entrata):'—')+'</td><td class="n ce-reg-neg">'+(r.uscita?'−'+_ceE(r.uscita):'—')+'</td><td class="n saldo '+(r.saldo>=0?'pos':'neg')+'"><span>'+(r.saldo<0?'−':'')+_ceE(Math.abs(r.saldo))+'</span></td></tr>';
        }).join(''):'<tr><td colspan="6" class="ce-rd-empty">Nessun movimento con questi filtri.</td></tr>')
        +'</tbody><tfoot><tr><td colspan="3">Totali selezione</td><td class="n">'+_ceE(totRegE)+'</td><td class="n">'+_ceE(totRegU)+'</td><td class="n">'+_ceE(totRegE-totRegU)+'</td></tr></tfoot></table></div></div>';
    }
    var fondoHtml=registroHtml+((vistaBilancio!=='registro'&&(doc==='economico'||doc==='cassa'))
        ? '<div class="ce-rd-groups"><div class="ce-rd-groups-h"><b>Voci inserite a mano</b><span>raggruppate per categoria · '+anno+'</span></div>'
          +(gruppiHtml||'<div class="ce-rd-empty">Nessuna voce manuale per il '+anno+'.</div>')+'</div>'
        : '')
      +'<div class="ce-rd-groups"><div class="ce-rd-groups-h"><b>Ultimi movimenti</b><span>'+anno+'</span></div>'
      +(ultimiHtml||'<div class="ce-rd-empty">Nessun movimento manuale per il '+anno+'.</div>')+'</div>';
    var div=document.createElement('div');
    div.id='ce-separato'; div.className='ce-rd'; div.dataset.sig=sig;
    div.innerHTML=''
      +'<div class="ce-rd-head"><div><div class="ce-rd-title">Bilancio</div><span class="ce-rd-anno">Anno contabile <b>'+anno+'</b></span></div>'
      +'<div class="ce-rd-controls">'
      +'<select class="fselect ce-rd-anno-sel" title="Anno contabile" aria-label="Anno contabile" onchange="_ceCambiaAnno(this.value)">'
      +anni.map(function(x){return '<option value="'+x+'"'+(x===anno?' selected':'')+'>'+x+'</option>';}).join('')+'</select></div></div>'
      +'<div class="ce-rd-cards">'
      +card('Entrate',sel.entrate,'#16A34A',vistaNome+' · '+anno)
      +card('Uscite',sel.uscite,'#DC2626',vistaNome+' · '+anno)
      +'</div>'
      +'<div class="ce-rd-actions">'
      +'<button class="btn btn-primary" onclick="__ceRdApriVoce(\'entrate\')">+ Aggiungi entrata</button>'
      +'<button class="btn btn-primary" onclick="__ceRdApriVoce(\'uscite\')">+ Aggiungi spesa</button>'
      +'<button class="btn btn-outline" onclick="__ceRdCostoRicorrente()">+ Costo ricorrente</button>'
      +(ultimoEliminato?'<button class="btn btn-outline" onclick="__ceAnnullaEliminazione()">Annulla eliminazione</button>':'')
      +'</div>'
      +'<div class="ce-rd-nav">'+nav+'</div>'
      +'<div class="ce-rd-second">'
      +'<div class="ce-rd-second-group"><span class="lab">Punto di vista</span><div class="ce-rd-seg">'
        +'<button type="button" class="'+(prosp==='agente'?'on':'')+'" onclick="_ceVaiPros(\'agente\')">Agente</button>'
        +'<button type="button" class="'+(prosp==='titolare'?'on':'')+'" onclick="_ceVaiPros(\'titolare\')">Titolare</button></div></div>'
      +'<div class="ce-rd-second-group"><span class="lab">Vista</span><div class="ce-rd-seg">'
        +[['effettivo','Effettivo'],['provvisorio','Provvisorio'],['registro','Registro contabile'],['confronto','Confronto']].map(function(x){
          return '<button type="button" class="'+(vistaBilancio===x[0]?'on':'')+'" onclick="__ceVistaBilancio(\''+x[0]+'\')">'+x[1]+'</button>';}).join('')+'</div></div>'
      +'</div>'
      +'<details class="ce-rd-advanced"><summary>Dettagli e opzioni avanzate</summary><div class="ce-rd-advanced-body"></div></details>';
    corpo.insertBefore(div,corpo.firstChild);
    ceRdDecorateOriginal(corpo,div);
    ceRdFondo(corpo,sig,fondoHtml);
    corpo.classList.toggle('ce-registro-on',vistaBilancio==='registro');
    if(registroFocusQ){ registroFocusQ=false; var qEl=document.getElementById('ce-reg-q');
      if(qEl){ qEl.focus(); try{qEl.setSelectionRange(qEl.value.length,qEl.value.length);}catch(e){} } }
    console.info(LOG,'bilancio v252 unico: Effettivo/Provvisorio/Registro/Confronto',doc,vistaBilancio);
  }

  /* Form voce: tutti i campi decisionali visibili in una griglia unica. */
  function formExtra(){
    var et=document.getElementById('ce-f-et'); if(!et) return;
    ceRdStyle();
    var grid=et.parentNode&&et.parentNode.parentNode;
    var outer=grid&&grid.parentNode;
    if(!grid||!outer) return;
    outer.classList.add('ce-rd-form'); grid.classList.add('ce-rd-form-grid');
    if(!outer.querySelector('.ce-rd-form-title')){
      var title=document.createElement('div'); title.className='ce-rd-form-title';
      title.textContent=ceEditId()?'Modifica voce':'Nuova voce';
      outer.insertBefore(title,grid);
    }
    var labels={ 'ce-f-et':'Descrizione','ce-f-imp':'Importo (€)','ce-f-data':'Data',
      'ce-f-nat':'Stato','ce-f-sez':'Categoria','ce-f-chi':'Di chi è' };
    Object.keys(labels).forEach(function(id){
      var el=document.getElementById(id); if(!el) return;
      var lab=el.parentNode&&el.parentNode.querySelector('label');
      if(lab) lab.textContent=labels[id];
    });
    var chiSel=document.getElementById('ce-f-chi');
    if(chiSel){
      Array.prototype.slice.call(chiSel.options).forEach(function(opt){
        var full=opt.textContent||'';
        if(!opt.title) opt.title=full;
        if(/CARNICELLI/i.test(full)) opt.textContent='Agente Vincenzo';
        else if(/SERGIO/i.test(full)&&/AGENTE/i.test(full)) opt.textContent='Agente Sergio';
      });
      chiSel.title=(chiSel.options[chiSel.selectedIndex]||{}).title||'Di chi è';
    }
    if(!document.getElementById('ce-f-chi')){
      var chiWrap=document.createElement('div');
      chiWrap.innerHTML='<label class="flabel">Di chi è</label><select class="fselect" id="ce-f-chi"><option value="">Automatico</option><option value="agenzia">Agenzia</option></select>';
      grid.appendChild(chiWrap);
    }
    var existingExtra=['ce-f-ambito','ce-f-catspesa','ce-f-ricorrenza'].map(function(id){return document.getElementById(id);}).filter(Boolean);
    existingExtra.forEach(function(el){
      /* v250: tendine sempre attive e cliccabili, desktop e mobile. */
      el.disabled=false; el.removeAttribute('disabled');
      el.style.pointerEvents='auto'; el.style.cursor='pointer';
      var lab=el.parentNode&&el.parentNode.querySelector('label');
      if(lab) lab.htmlFor=el.id;
    });
    if(existingExtra.length){
      var saveExisting=Array.prototype.slice.call(grid.querySelectorAll('button')).filter(function(b){return /Salva/.test(b.textContent||'');})[0];
      var wraps=existingExtra.map(function(el){return el.parentNode;}).filter(Boolean);
      /* v250: NON reinserire i campi se sono già in fila prima di Salva.
         apply() gira a ogni click: spostare il <select> nel DOM chiude
         subito la tendina nativa appena aperta (Ambito/Categoria spesa
         sembravano non aprirsi). Spostamento solo se serve davvero. */
      var giaInFila=!!saveExisting&&wraps.length===existingExtra.length&&wraps.every(function(w,i){
        return w.parentNode===grid&&(w.nextElementSibling===(wraps[i+1]||saveExisting));
      });
      if(saveExisting&&!giaInFila) wraps.forEach(function(wrapEl){ grid.insertBefore(wrapEl,saveExisting); });
    }
    if(!document.getElementById('ce-f-ambito')){
      var box=document.createElement('div'); box.id='ce-f-extra'; box.style.display='contents';
      box.innerHTML='<div><label class="flabel">Ambito</label><select class="fselect" id="ce-f-ambito">'
        +'<option value="agenzia">Agenzia</option><option value="personale">Personale</option></select></div>'
        +'<div><label class="flabel">Categoria spesa</label><select class="fselect" id="ce-f-catspesa">'
        +[['agenzia','Agenzia'],['business','Business'],['personali','Personali'],['struttura','Struttura'],['marketing','Marketing'],['portali','Portali'],['auto','Auto'],['formazione','Formazione'],['imposte','Imposte'],['altro','Altro']]
          .map(function(c){return '<option value="'+c[0]+'">'+c[1]+'</option>';}).join('')+'</select></div>'
        +'<div><label class="flabel">Ricorrenza</label><select class="fselect" id="ce-f-ricorrenza">'
        +'<option value="unica">Una volta</option><option value="mensile">Ogni mese</option><option value="bimestrale">Ogni 2 mesi</option>'
        +'<option value="trimestrale">Ogni 3 mesi</option><option value="semestrale">Ogni 6 mesi</option><option value="annuale">Ogni anno</option></select></div>';
      var saveBtn=Array.prototype.slice.call(grid.querySelectorAll('button')).filter(function(b){return /Salva/.test(b.textContent||'');})[0];
      if(saveBtn) grid.insertBefore(box,saveBtn); else grid.appendChild(box);
      var chi=document.getElementById('ce-f-chi');
      var voce=null, eid=ceEditId();
      if(eid) voce=_ceVoci().find(function(x){return x&&x.id===eid;})||null;
      document.getElementById('ce-f-ambito').value=voce?ambitoVoce(voce):((chi&&chi.value==='agenzia')?'agenzia':'personale');
      if(voce&&voce.categoriaSpesa) document.getElementById('ce-f-catspesa').value=voce.categoriaSpesa;
      else document.getElementById('ce-f-catspesa').value=document.getElementById('ce-f-ambito').value==='personale'?'personali':'agenzia';
      if(voce&&voce.ricorrenza) document.getElementById('ce-f-ricorrenza').value=voce.ricorrenza;
      document.getElementById('ce-f-ambito').addEventListener('change',function(){
        var cat=document.getElementById('ce-f-catspesa');
        if(cat&&(cat.value==='agenzia'||cat.value==='personali')) cat.value=this.value==='personale'?'personali':'agenzia';
        var chiEl=document.getElementById('ce-f-chi');
        if(chiEl&&this.value==='agenzia') chiEl.value='agenzia';
      });
      console.info(LOG,'form voce redesign v223',eid?'modifica':'nuova');
    }
  }
  try{
    var oldSalva=window._ceSalvaVoce;
    window._ceSalvaVoce=function(sez){
      var ambito=(document.getElementById('ce-f-ambito')||{}).value||'';
      var cat=(document.getElementById('ce-f-catspesa')||{}).value||'';
      var ric=(document.getElementById('ce-f-ricorrenza')||{}).value||'unica';
      var prima=_ceVoci().map(function(v){return v&&v.id;});
      var editId=ceEditId();
      oldSalva(sez);
      var v=editId?_ceVoci().find(function(x){return x&&x.id===editId;})
        :_ceVoci().filter(function(x){return x&&prima.indexOf(x.id)<0;})[0];
      if(v){
        if(ambito) v.ambito=ambito;
        if(cat) v.categoriaSpesa=cat;
        v.ricorrenza=ric; v._modificata=Date.now();
        try{window.saveD&&window.saveD();}catch(e){}
        if(ric!=='unica'&&!v.costoFissoId) window.__ceVoceRicorrente(v.id);
      }
      setTimeout(function(){ bilancioPanel(); formExtra(); },250);
    };
  }catch(e){}

  var scheduled=false, applying=false;
  function apply(){
    if(scheduled||applying) return; scheduled=true;
    setTimeout(function(){
      scheduled=false; applying=true;
      try{ installWraps(); }catch(e){ console.warn(LOG,'installWraps',e); }
      try{ leadPanel(); }catch(e){ console.warn(LOG,'leadPanel',e); }
      try{ bilancioPanel(); formExtra(); }catch(e){ console.warn(LOG,'bilancioPanel/formExtra',e); }
      applying=false;
    },120);
  }
  function wrapFn(name, after){
    var fn=window[name];
    if(typeof fn!=='function'||fn.__leadBilancioWrapped) return;
    var wrapped=function(){ var r=fn.apply(this,arguments); try{after&&after();}catch(e){console.warn(LOG,'after '+name,e);} apply(); return r; };
    wrapped.__leadBilancioWrapped=true; wrapped.__original=fn;
    try{ window[name]=wrapped; console.info(LOG,'wrap',name); }catch(e){ console.warn(LOG,'wrap KO',name,e); }
  }
  function installWraps(){
    wrapFn('renderLeadWeb'); wrapFn('lwSwitchTab'); wrapFn('lwRenderTable');
    wrapFn('apriContoEconomico'); wrapFn('ceDisegnaPub');
  }
  /* ceDisegna interno sovrascrive ce-corpo: hook chiamato a fine render */
  window.__ceAfterRender=function(){ apply(); };
  installWraps(); apply();
  var tries=0,timer=setInterval(function(){apply(); if(++tries>=40) clearInterval(timer);},1500);
  try{ new MutationObserver(function(muts){
    if(applying) return;
    var relevant=muts.some(function(m){
      var t=m.target;
      if(t&&t.closest&&t.closest('#lw-assistito,#ce-separato,#ce-f-extra')) return false;
      var nodes=[].concat([].slice.call(m.addedNodes||[]),[].slice.call(m.removedNodes||[]));
      if(nodes.length&&nodes.every(function(n){return n&&n.nodeType===1&&(n.id==='lw-assistito'||n.id==='ce-separato'||n.id==='ce-f-extra');})) return false;
      return !!(t&&t.closest&&t.closest('#sec-lead-web,#ce-wrap'));
    });
    if(relevant) apply();
  }).observe(document.documentElement,{childList:true,subtree:true}); }catch(e){ console.warn(LOG,'observer',e); }
  window.__ceRedesignRender=function(){ bilancioPanel(); formExtra(); }; console.info(LOG,'patch attiva v223');
})();

/* ═══ v225: fiducia dati + prossima azione + match richieste ═══
   Runtime patch in modulo già caricato. Sola lettura/segnalazione:
   nessun record cancellato o fuso automaticamente. */
(function(){
  if(window.__v225Patch) return; window.__v225Patch=true;
  var LOG='[v225]';
  function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
  function Dd(){return window.D||{};}
  function arr(k){var v=Dd()[k];return Array.isArray(v)?v:[];}
  function norm(s){return String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();}
  function tel9(t){var x=String(t||'').replace(/\D/g,'');return x.length<6?'':x.slice(-9);}
  function d10(x){if(!x)return '';var s=String(x).slice(0,10);return /^\d{4}-\d{2}-\d{2}$/.test(s)?s:'';}
  function oggi(){var d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
  function eur(n){n=Number(n)||0;return '€ '+n.toLocaleString('it-IT',{maximumFractionDigits:0});}
  function toast(m,c){try{window.showToast&&window.showToast(m,'',c||'#D97706');}catch(e){}}
  function goSec(s){try{if(window.sbGo)window.sbGo(s);else if(window.go)window.go(s);}catch(e){}}
  window.__v225Go=goSec;

  function style(){
    if(document.getElementById('v225-style'))return;
    var st=document.createElement('style');st.id='v225-style';
    st.textContent=[
      '.v225{font-family:inherit;margin:0 0 10px;padding:10px 12px;border:1px solid var(--border);border-radius:12px;background:var(--bg2);color:var(--text)}',
      '.v225 h3{margin:0 0 4px;font-size:.95rem}.v225 .sub{font-size:.78rem;color:var(--text3);margin-bottom:8px}',
      '.v225-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:8px}',
      '.v225-box{border:1px solid var(--border);border-radius:10px;padding:8px;background:var(--bg)}',
      '.v225-box b.t{display:block;font-size:.8rem;margin-bottom:4px}.v225-row{display:flex;gap:6px;align-items:center;flex-wrap:wrap;padding:4px 0;border-top:1px solid var(--border);font-size:.8rem}',
      '.v225-row:first-of-type{border-top:0}.v225-row .main{flex:1;min-width:150px}.v225 .meta{display:block;color:var(--text3);font-size:.72rem}',
      '.v225-badge{font-size:.68rem;font-weight:800;border:1px solid var(--border);border-radius:999px;padding:1px 7px;white-space:nowrap}',
      '.v225 .warn{color:#B45309}.v225 .bad{color:#B91C1C}.v225 .ok{color:#15803D}',
      '.v225-filters{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0}.v225-filters input,.v225-filters select{padding:6px 8px;border:1px solid var(--border);border-radius:8px;background:var(--bg);color:var(--text);font:inherit;font-size:.8rem}',
      '@media(max-width:640px){.v225{padding:8px}.v225-grid{grid-template-columns:1fr}}'
    ].join('');
    document.head.appendChild(st);
  }

  /* 1) Sync guard + doppioni segnalati */
  var lastWarn=0;
  function syncInfo(){
    var s=window._cloudSyncStatus||{state:'idle'};
    var label=s.state==='ok'?'Sincronizzato':s.state==='syncing'?'Sincronizzazione…':s.state==='error'?'Errore sync — aggiorna prima di modificare':'Sync da verificare';
    var cls=s.state==='ok'?'ok':s.state==='error'?'bad':'warn';
    return {s:s,label:label,cls:cls};
  }
  function dupGroups(){
    var out=[];
    function scan(list,label,keyFn,nameFn){
      var map={};
      list.forEach(function(r,i){if(!r||r.eliminata||r.archiviato)return;var k=keyFn(r);if(!k)return;(map[k]=map[k]||[]).push(nameFn(r,i));});
      Object.keys(map).forEach(function(k){if(map[k].length>1)out.push({label:label,key:k,names:map[k]});});
    }
    scan(arr('clienti'),'Clienti stesso telefono',function(c){return tel9(c.tel||c.telefono);},function(c){return c.nome||'(senza nome)';});
    scan(arr('clienti'),'Clienti stessa email',function(c){return norm(c.email);},function(c){return c.nome||'(senza nome)';});
    scan(arr('immobili'),'Immobili stesso indirizzo',function(im){var a=norm((im.indirizzo||'')+' '+(im.comune||''));return a.length>8?a:'';},function(im){return (im.ref?'Ref.'+im.ref+' ':'')+(im.indirizzo||im.tipo||'Immobile');});
    scan(arr('richieste'),'Richieste stesso contatto',function(r){var t=tel9(r.tel||r.telefono);return t?t+'|'+norm(r.comune):'';},function(r){return r.nome||r.cliente||'(senza nome)';});
    return out;
  }
  function installSyncGuard(){
    if(window.__v225SaveWrapped||typeof window.saveD!=='function')return;
    var orig=window.saveD;
    window.saveD=function(){
      var info=syncInfo();
      if(info.s.state==='error'&&Date.now()-lastWarn>60000){
        lastWarn=Date.now();
        toast('Sync in errore: salvataggio locale, aggiorna dal cloud prima di modificare da un altro dispositivo','#DC2626');
        console.warn(LOG,'saveD con sync error: nessun blocco, avviso anti-doppioni');
      }
      return orig.apply(this,arguments);
    };
    window.__v225SaveWrapped=true;
  }

  /* 2) Prossima azione */
  function nextActions(){
    var og=oggi(),items=[];
    try{
      (window.ctTutti?window.ctTutti():[]).forEach(function(v){
        if(v.stato==='scaduto'||v.stato==='oggi'||(v.prossimo&&v.prossimo.fonte==='regola'&&v.ritardo>=-2)){
          items.push({kind:'Cliente',name:v.nome,why:(v.stato==='scaduto'?'Contatto scaduto':v.stato==='oggi'?'Da contattare oggi':'Nessuna data decisa')+' · '+(v.motivo||''),tel:v.tel,idx:v.idx,uuid:v.uuid,prio:v.ritardo||0});
        }
      });
    }catch(e){}
    arr('richieste').forEach(function(r,i){
      if(!r||r.eliminata||r.archiviata||r.archiviato)return;
      var st=norm(r.stato);if(['chiusa','archiviata','annullata','vendita','conclusa'].indexOf(st)>=0)return;
      var next=d10(r.prossimaAzioneData||r.followup||r.dataFollowup||r.prossimoContatto);
      if(!next||next<=og)items.push({kind:'Richiesta',name:r.nome||r.cliente||'(senza nome)',why:(!next?'Senza prossima azione':'Prossima azione scaduta')+' · '+([r.tipo,r.comune,r.zone].filter(Boolean).join(' · ')||'richiesta aperta'),tel:r.tel||r.telefono,sec:'richieste',prio:next?10:5});
    });
    arr('pratiche').forEach(function(p){
      if(!p||p.eliminata||p.archiviato)return;
      var st=norm(p.stato);if(st!=='proposta'&&st!=='trattativa')return;
      var scad=d10(p.scadProp),rog=d10(p.drogito);
      var why=scad&&scad<og?'Scadenza proposta passata':(!rog?'Rogito da fissare':(!p.prossimaAzione?'Senza prossima azione':''));
      if(why)items.push({kind:'Pratica',name:p.acquirente||p.venditore||p.descr||'Pratica',why:why+(scad?' · scadenza '+scad:''),tel:p.telAcq||p.telefono,sec:'pratiche',prio:scad&&scad<og?20:8});
    });
    return items.sort(function(a,b){return b.prio-a.prio;});
  }
  window.__v225Cliente=function(idx,uuid){
    try{if(window.ctApri){window.ctApri(uuid||idx,'contatto');return;}}catch(e){}
    goSec('clienti');
  };

  /* 5) Sicurezza checklist */
  function securityItems(){
    var u=window._currentUser||{};
    var email=u.email||u.user||'';
    var backupTxt='';
    try{
      var el=document.querySelector('[id*="backup" i],[class*="backup" i]');
      backupTxt=el?String(el.textContent||'').trim().slice(0,80):'';
    }catch(e){}
    return [
      {ok:!!email,label:'Email account presente',note:email?'Account con email registrata':'Aggiungi email admin per recupero accesso'},
      {ok:false,label:'2FA da verificare',note:'Attiva verifica in due passaggi su account email/GitHub/Meta'},
      {ok:!!backupTxt,label:'Backup visibile',note:backupTxt||'Controlla Backup e punti di ripristino'},
      {ok:syncInfo().s.state==='ok',label:'Sync cloud',note:syncInfo().label}
    ];
  }

  /* v229: Dashboard originale ripristinata — nessun pannello iniettato qui.
     Sync guard, richieste e backup restano nelle loro sezioni. */
  function dashboardPanel(){
    var old=document.getElementById('v225-oggi');
    if(old)old.remove();
  }

  /* 3) Richieste: filtri + match */
  var reqFilter={zona:'',budget:'',fonte:'',contatto:''};
  window.__v225ReqFilter=function(k,v){reqFilter[k]=v;richiestePanel(true);};
  function immAttivi(){
    return arr('immobili').map(function(im,i){return {im:im,i:i};}).filter(function(x){
      var im=x.im;if(!im||im.eliminata)return false;
      var st='';try{st=window.statoImmobileEff?String(window.statoImmobileEff(im,x.i)).toLowerCase():String(im.stato||'').toLowerCase();}catch(e){st=String(im.stato||'').toLowerCase();}
      return st==='attivo'||st==='proposta';
    });
  }
  function matchFor(r){
    var scored=immAttivi().map(function(x){
      var im=x.im,score=0,why=[];
      var prezzo=Number(im.prezzo)||0;
      if(r.comune&&norm(im.comune)===norm(r.comune)){score+=35;why.push('comune');}
      if(r.zone&&norm((im.zona||'')+' '+(im.indirizzo||'')).indexOf(norm(r.zone).split(' ')[0])>=0){score+=20;why.push('zona');}
      if(r.tipo&&norm(im.tipo).indexOf(norm(r.tipo).split(' ')[0])>=0){score+=20;why.push('tipo');}
      if(prezzo&&(!r.bmax||prezzo<=Number(r.bmax)*1.1)&&(!r.bmin||prezzo>=Number(r.bmin)*0.8)){score+=20;why.push('budget');}
      if(r.mq&&Number(im.mq||im.superficie)>=Number(r.mq)){score+=5;why.push('mq');}
      return {im:im,score:score,why:why};
    }).filter(function(x){return x.score>=35;}).sort(function(a,b){return b.score-a.score;});
    return scored;
  }
  function lastContact(r){
    var d=d10(r.ultimoContatto||r.dataUltimoContatto||r.data);
    try{
      if(window.ctCliente&&(r.cliUuid||r.cliRef!=null)){
        var v=window.ctCliente(r.cliUuid||r.cliRef);
        if(v&&v.ultimo&&v.ultimo.data)d=v.ultimo.data;
      }
    }catch(e){}
    return d;
  }
  function richiestePanel(force){
    var sec=document.getElementById('sec-richieste');if(!sec)return;
    style();
    var old=document.getElementById('v225-richieste');
    if(old&&!force&&old.dataset.ready)return;
    var fonti=[];arr('richieste').forEach(function(r){if(r&&r.fonte&&fonti.indexOf(r.fonte)<0)fonti.push(r.fonte);});
    var list=arr('richieste').filter(function(r){
      if(!r||r.eliminata||r.archiviata||r.archiviato)return false;
      var st=norm(r.stato);if(['chiusa','archiviata','annullata','vendita','conclusa'].indexOf(st)>=0)return false;
      if(reqFilter.zona&&norm((r.comune||'')+' '+(r.zone||'')).indexOf(norm(reqFilter.zona))<0)return false;
      if(reqFilter.budget&&r.bmax&&Number(r.bmax)>Number(reqFilter.budget))return false;
      if(reqFilter.fonte&&r.fonte!==reqFilter.fonte)return false;
      if(reqFilter.contatto){var d=lastContact(r);var days=d?Math.floor((Date.parse(oggi())-Date.parse(d))/86400000):9999;if(days<Number(reqFilter.contatto))return false;}
      return true;
    });
    var html='<h3>Richieste · filtri e match immobili</h3><div class="sub">Match calcolato su comune, zona, tipo, budget e mq. Verifica sempre scheda e disponibilità.</div>'
      +'<div class="v225-filters"><input placeholder="Zona/comune" value="'+esc(reqFilter.zona)+'" oninput="__v225ReqFilter(\'zona\',this.value)">'
      +'<input type="number" placeholder="Budget max cliente" value="'+esc(reqFilter.budget)+'" onchange="__v225ReqFilter(\'budget\',this.value)">'
      +'<select onchange="__v225ReqFilter(\'fonte\',this.value)"><option value="">Tutte le fonti</option>'+fonti.map(function(f){return '<option '+(reqFilter.fonte===f?'selected':'')+' value="'+esc(f)+'">'+esc(f)+'</option>';}).join('')+'</select>'
      +'<select onchange="__v225ReqFilter(\'contatto\',this.value)"><option value="">Ultimo contatto: tutti</option><option value="7" '+(reqFilter.contatto==='7'?'selected':'')+'>Da 7+ giorni</option><option value="15" '+(reqFilter.contatto==='15'?'selected':'')+'>Da 15+ giorni</option><option value="30" '+(reqFilter.contatto==='30'?'selected':'')+'>Da 30+ giorni</option></select></div>'
      +(list.length?list.slice(0,20).map(function(r){
          var m=matchFor(r),best=m[0];
          return '<div class="v225-row"><span class="main"><b>'+esc(r.nome||r.cliente||'(senza nome)')+'</b> · '+esc([r.tipo,r.comune,r.zone].filter(Boolean).join(' · ')||'richiesta')
            +'<span class="meta">Budget '+(r.bmax?eur(r.bmax):'n.d.')+' · fonte '+esc(r.fonte||'n.d.')+' · ultimo contatto '+(lastContact(r)||'mai')+'</span>'
            +(best?'<span class="meta">Miglior match: '+esc((best.im.ref?'Ref.'+best.im.ref+' ':'')+(best.im.tipo||'Immobile')+' '+(best.im.comune||'')+' · '+eur(best.im.prezzo)+' · '+best.why.join(', '))+'</span>':'<span class="meta">Nessun match forte</span>')
            +'</span><span class="v225-badge">'+m.length+' match</span></div>';
        }).join(''):'<div class="v225-row"><span class="main">Nessuna richiesta con questi filtri</span></div>');
    if(old){old.innerHTML=html;old.dataset.ready='1';return;}
    var div=document.createElement('div');div.id='v225-richieste';div.className='v225';div.dataset.ready='1';div.innerHTML=html;
    var bar=sec.querySelector('.filter-bar');
    if(bar&&bar.parentNode)bar.parentNode.insertBefore(div,bar.nextSibling);else sec.insertBefore(div,sec.firstChild);
  }

  /* 4) Agenda: etichette chiare 31/12 */
  function agendaLabels(){
    document.querySelectorAll('body *').forEach(function(el){
      if(el.children.length||!el.textContent)return;
      if(el.closest&&el.closest('#sec-dashboard,#sec-immobili,#sec-clienti,#sec-scheda-immobile,#sec-scheda-cliente'))return;
      var t=el.textContent;
      var m=t.match(/^(\d+)\s+scadenze incarico$/i);
      if(m)el.textContent=m[1]+' incarichi in scadenza — verifica rinnovi/date reali';
      else if(/31\s*dic/i.test(t)&&/scadenz/i.test(t)&&t.indexOf('fine anno')<0&&t.length<90)
        el.textContent=t+' · fine anno: controlla se è data reale o default';
    });
  }

  function backupPanel(){
    var sec=document.getElementById('sec-backup');if(!sec||document.getElementById('v225-sicurezza'))return;
    style();
    var div=document.createElement('div');div.id='v225-sicurezza';div.className='v225';
    div.innerHTML='<h3>Checklist sicurezza</h3><div class="sub">Controllo manuale, nessuna credenziale cambiata.</div>'
      +securityItems().map(function(x){return '<div class="v225-row"><span class="main"><b class="'+(x.ok?'ok':'warn')+'">'+(x.ok?'✓ ':'! ')+esc(x.label)+'</b><span class="meta">'+esc(x.note)+'</span></span></div>';}).join('');
    sec.insertBefore(div,sec.firstChild);
  }

  var scheduled=false;
  function apply(){
    if(scheduled)return;scheduled=true;
    setTimeout(function(){
      scheduled=false;
      try{installSyncGuard();dashboardPanel();richiestePanel(false);backupPanel();agendaLabels();}catch(e){console.warn(LOG,e);}
    },250);
  }
  apply();
  var tries=0,timer=setInterval(function(){apply();if(++tries>=40)clearInterval(timer);},1500);
  try{new MutationObserver(function(muts){
    if(muts.some(function(m){return !(m.target&&m.target.closest&&m.target.closest('#v225-oggi,#v225-richieste,#v225-sicurezza')); }))apply();
  }).observe(document.documentElement,{childList:true,subtree:true});}catch(e){}
  console.info(LOG,'patch attiva v225');
})();

/* ═══ v226: qualità schede, visite, report, pubblicazione, template ═══
   Runtime patch compatta. Nessuna integrazione inventata: portali/social
   letti dal piano marketing già in scheda; template copiati/aperti e
   registrati solo in locale; doppioni solo segnalati/confrontati. */
(function(){
  if(window.__v226Patch) return; window.__v226Patch=true;
  var LOG='[v226]';
  function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
  function Dd(){return window.D||{};}
  function arr(k){var v=Dd()[k];return Array.isArray(v)?v:[];}
  function norm(s){return String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();}
  function num(x){var n=parseFloat(String(x==null?'':x).replace(/\./g,'').replace(',','.'));return isNaN(n)?0:n;}
  function eur(n){n=num(n);return n?'€ '+n.toLocaleString('it-IT',{maximumFractionDigits:0}):'prezzo n.d.';}
  function oggi(){var d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
  function toast(m,c){try{window.showToast&&window.showToast(m,'',c||'#15803D');}catch(e){}}
  function telClean(t){var x=String(t||'').replace(/\D/g,'');return x.length===10?'39'+x:x;}
  function copyText(t,msg){
    function done(){toast(msg||'Testo copiato');}
    if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(t).then(done).catch(function(){fallback();});}
    else fallback();
    function fallback(){var ta=document.createElement('textarea');ta.value=t;ta.style.cssText='position:fixed;opacity:0';document.body.appendChild(ta);ta.select();try{document.execCommand('copy');done();}catch(e){toast('Copia non riuscita','#DC2626');}ta.remove();}
  }
  function style(){
    if(document.getElementById('v226-style'))return;
    var st=document.createElement('style');st.id='v226-style';
    st.textContent=[
      '.v226{font-family:inherit;margin:0 0 10px;padding:10px 12px;border:1px solid var(--border);border-radius:12px;background:var(--bg2);color:var(--text)}',
      '.v226 h3{margin:0 0 3px;font-size:.95rem}.v226 .sub{font-size:.78rem;color:var(--text3);margin-bottom:8px}',
      '.v226-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:8px}',
      '.v226-box{border:1px solid var(--border);border-radius:10px;padding:8px;background:var(--bg);min-width:0}',
      '.v226-box b.t{display:block;font-size:.8rem;margin-bottom:4px}.v226-row{display:flex;gap:6px;align-items:center;flex-wrap:wrap;padding:4px 0;border-top:1px solid var(--border);font-size:.8rem}',
      '.v226-row .main{flex:1;min-width:150px}.v226 .meta{display:block;color:var(--text3);font-size:.72rem}',
      '.v226-badge{font-size:.68rem;font-weight:800;border:1px solid var(--border);border-radius:999px;padding:1px 7px;white-space:nowrap}',
      '.v226 .warn{color:#B45309}.v226 .bad{color:#B91C1C}.v226 .ok{color:#15803D}',
      '.v226 select,.v226 input,.v226 textarea{padding:6px 8px;border:1px solid var(--border);border-radius:8px;background:var(--bg);color:var(--text);font:inherit;font-size:.8rem;max-width:100%}',
      '.v226 textarea{width:100%;box-sizing:border-box;min-height:58px}.v226 .tools{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0}',
      '.v226 .cmp{display:grid;grid-template-columns:1fr 1fr;gap:6px}.v226 .cmp div{border:1px solid var(--border);border-radius:8px;padding:6px;font-size:.74rem;overflow-wrap:anywhere}',
      '@media(max-width:640px){.v226{padding:8px}.v226-grid{grid-template-columns:1fr}.v226 .cmp{grid-template-columns:1fr}.mob-more-grid{padding-bottom:76px}}'
    ].join('');
    document.head.appendChild(st);
  }
  function immLabel(im,i){return ((im&&im.ref)?'Ref.'+im.ref+' · ':'')+((im&&im.tipo)||'Immobile')+((im&&im.comune)?' · '+im.comune:'')+((im&&im.zona)?' · '+im.zona:'');}
  function immAttivo(im,i){
    if(!im||im.eliminata)return false;
    var st='';try{st=window.statoImmobileEff?String(window.statoImmobileEff(im,i)).toLowerCase():String(im.stato||'').toLowerCase();}catch(e){st=String(im.stato||'').toLowerCase();}
    return ['attivo','proposta','in vendita'].indexOf(st)>=0;
  }
  function docsMissing(im){
    var labels=window.DOCS_LABELS||['Atto di proprietà / Rogito','Visura catastale aggiornata','Planimetria catastale','APE — Attestato di Prestazione Energetica','Visura ipotecaria','Documenti d’identità e codice fiscale'];
    var ck=(im&&im.docsChecklist)||{};
    return labels.map(function(l,ix){return {label:l,ok:ck[ix]===true};}).filter(function(d){return !d.ok;}).map(function(d){return d.label;});
  }
  function mqInText(im){
    var txt=String((im&&im.descrizione)||'')+' '+String((im&&im.note)||'');
    var out=[],m,re=/(\d{2,4})\s*(?:m²|mq|metri quadri)/gi;
    while((m=re.exec(txt))!==null)out.push(Number(m[1]));
    return out;
  }
  function qualityIssues(im,i){
    var out=[],mq=num(im.mq||im.superficie),prezzo=num(im.prezzo),val=num(im.valutazione);
    if(!mq)out.push({lvl:'bad',txt:'Superficie mancante'});
    var mentions=mqInText(im);
    if(mq&&mentions.length&&mentions.every(function(x){return Math.abs(x-mq)>Math.max(8,mq*0.1);}))
      out.push({lvl:'warn',txt:'Mq scheda '+mq+' ≠ descrizione '+mentions.join('/')});
    if(!prezzo)out.push({lvl:'bad',txt:'Prezzo mancante'});
    if(mq&&prezzo&&(prezzo/mq<300||prezzo/mq>12000))out.push({lvl:'warn',txt:'€/m² da verificare: '+eur(prezzo/mq)+'/m²'});
    if(val>100)out.push({lvl:'bad',txt:'Valutazione fuori scala: '+val+'/100'});
    else if(val>0&&val<=10)out.push({lvl:'warn',txt:'Valutazione '+val+': sembra /10, scheda usa /100'});
    if(!im.comune)out.push({lvl:'warn',txt:'Comune mancante'});
    if(!im.indirizzo&&!im.zona)out.push({lvl:'warn',txt:'Zona/indirizzo mancanti'});
    if(!im.telefono&&!im.email)out.push({lvl:'warn',txt:'Contatto proprietario mancante'});
    var miss=docsMissing(im);
    if(miss.length)out.push({lvl:miss.length>7?'bad':'warn',txt:miss.length+' documenti mancanti'});
    return out;
  }
  var CHANNELS=[['immobiliare','Immobiliare.it'],['idealista','Idealista'],['casait','Casa.it'],['subito','Subito.it'],['trovacasa','TrovaCasa'],['tecnocasa','Sito agenzia'],['facebook','Facebook'],['instagram','Instagram'],['whatsapp','WhatsApp'],['newsletter','Newsletter'],['cartelloImm','Cartello'],['volantini','Volantini'],['openHouse','Open House']];
  function channels(im){
    var m=(im&&im.mkt)||{};
    return CHANNELS.map(function(c){return {key:c[0],label:c[1],on:m[c[0]]===true};});
  }
  function visitsFor(im,i){
    return arr('visite').filter(function(v){
      if(!v)return false;
      if(im&&im.uuid&&v.immUuid)return v.immUuid===im.uuid;
      return parseInt(v.immRef)===i;
    }).sort(function(a,b){return String(b.data||'').localeCompare(String(a.data||''));});
  }
  function outcome(v){
    var o=(v&&v.esitoStrutturato)||{},p=(v&&v.profiloAcq)||{};
    return {interesse:num(o.interesse||p.interesse),obiezioni:o.obiezioni||'',followup:o.followup||p.prossimo||'',followupData:o.followupData||p.prossimoData||''};
  }
  function ownerReport(im,i){
    var vs=visitsFor(im,i),outs=vs.map(outcome),rated=outs.filter(function(o){return o.interesse>0;});
    var avg=rated.length?(rated.reduce(function(s,o){return s+o.interesse;},0)/rated.length).toFixed(1):'n.d.';
    var feedback=vs.map(function(v){return String(v.feedback||'').trim();}).filter(Boolean).slice(0,5);
    var obiezioni=outs.map(function(o){return o.obiezioni;}).filter(Boolean).slice(0,5);
    var ch=channels(im).filter(function(c){return c.on;}).map(function(c){return c.label;});
    var miss=docsMissing(im),issues=qualityIssues(im,i);
    var days=im.dataIns?Math.max(0,Math.floor((Date.parse(oggi())-Date.parse(String(im.dataIns).slice(0,10)))/86400000)):null;
    var next=miss.length?'Completare documenti: '+miss.slice(0,3).join(', ')+'.':
      (vs.length===0?'Aumentare visibilità e fissare prime visite.':
      (rated.length&&Number(avg)<=2.5?'Valutare prezzo/presentazione: interesse medio basso.':'Richiamare i più interessati e proporre secondo appuntamento.'));
    return 'Report proprietario — '+immLabel(im,i)+'\n'+
      'Prezzo attuale: '+eur(im.prezzo)+(num(im.mq)?' · '+num(im.mq)+' m² · '+eur(num(im.prezzo)/num(im.mq))+'/m²':'')+'\n'+
      (days!==null?'Giorni in gestione: '+days+'\n':'')+
      'Visite registrate: '+vs.length+' · Interesse medio: '+avg+'/5\n'+
      'Canali attivi: '+(ch.length?ch.join(', '):'nessuno segnato in scheda')+'\n'+
      (feedback.length?'Feedback visite:\n- '+feedback.join('\n- ')+'\n':'Feedback visite: nessuno registrato.\n')+
      (obiezioni.length?'Obiezioni principali:\n- '+obiezioni.join('\n- ')+'\n':'')+
      (issues.length?'Punti da sistemare: '+issues.map(function(x){return x.txt;}).join('; ')+'.\n':'Scheda: nessun problema evidente.\n')+
      'Prossimo passo consigliato: '+next+'\nVincenzo Carnicelli · Frimm Capital Casa Paestum · 393 297 0082';
  }
  function docsRequest(im,i){
    var miss=docsMissing(im);
    return 'Buongiorno, per completare la scheda di vendita '+(im.tipo||'dell’immobile')+(im.comune?' a '+im.comune:'')+
      ' mi servono questi documenti:\n'+(miss.length?miss.map(function(d){return '- '+d;}).join('\n'):'- nessun documento mancante in checklist')+
      '\nPuò inviarmi foto leggibili o PDF qui su WhatsApp. Grazie, Vincenzo Carnicelli · Frimm Capital Casa Paestum · 393 297 0082';
  }
  function templateText(kind,im,i){
    var base=immLabel(im,i)+' · '+eur(im.prezzo);
    if(kind==='documenti')return docsRequest(im,i);
    if(kind==='report')return ownerReport(im,i);
    if(kind==='visita')return 'Buongiorno, le confermo la visita per '+base+'. Se deve spostarla mi scriva pure qui. Vincenzo Carnicelli · 393 297 0082';
    if(kind==='followup')return 'Buongiorno, ripensavo alla visita di '+base+': cosa l’ha convinta di più e cosa invece la frena? Così le propongo solo alternative in linea. Vincenzo';
    if(kind==='prezzo')return 'Buongiorno, aggiornamento su '+base+': le visite e i feedback raccolti ci aiutano a capire se prezzo e presentazione sono allineati al mercato. Ne parliamo con calma? Vincenzo Carnicelli · 393 297 0082';
    return 'Buongiorno, novità su '+base+'. Vuole che le invii dettagli e foto? Vincenzo Carnicelli · Frimm Capital Casa Paestum · 393 297 0082';
  }
  function logTemplate(kind,channel,im,i){
    try{
      var key='v226-template-log',log=JSON.parse(localStorage.getItem(key)||'[]');
      log.unshift({data:new Date().toISOString(),tipo:kind,canale:channel,immobile:immLabel(im,i)});
      localStorage.setItem(key,JSON.stringify(log.slice(0,50)));
    }catch(e){}
  }
  function templateLog(){
    try{return JSON.parse(localStorage.getItem('v226-template-log')||'[]');}catch(e){return [];}
  }
  var selectedImm=0;
  window.__v226Imm=function(v){selectedImm=Number(v)||0;immobiliPanel(true);};
  window.__v226Copy=function(kind){
    var im=arr('immobili')[selectedImm];if(!im)return;
    copyText(templateText(kind,im,selectedImm),'Template copiato');logTemplate(kind,'copia',im,selectedImm);setTimeout(function(){immobiliPanel(true);},350);
  };
  window.__v226Whats=function(kind){
    var im=arr('immobili')[selectedImm];if(!im)return;
    var tel=telClean(im.telefono),txt=encodeURIComponent(templateText(kind,im,selectedImm));
    logTemplate(kind,'whatsapp',im,selectedImm);
    window.open(tel?'https://wa.me/'+tel+'?text='+txt:'https://wa.me/?text='+txt,'_blank','noopener');
  };
  window.__v226Email=function(kind){
    var im=arr('immobili')[selectedImm];if(!im)return;
    logTemplate(kind,'email',im,selectedImm);
    location.href='mailto:'+encodeURIComponent(im.email||'')+'?subject='+encodeURIComponent('Aggiornamento immobile '+immLabel(im,selectedImm))+'&body='+encodeURIComponent(templateText(kind,im,selectedImm));
  };
  function dupCompare(){
    var groups=[];
    function scan(list,label,keyFn,fields){
      var map={};
      list.forEach(function(r,i){if(!r||r.eliminata||r.archiviato)return;var k=keyFn(r);if(!k)return;(map[k]=map[k]||[]).push({r:r,i:i});});
      Object.keys(map).forEach(function(k){if(map[k].length>1)groups.push({label:label,items:map[k].slice(0,2),fields:fields});});
    }
    scan(arr('clienti'),'Clienti stesso telefono',function(c){var t=String(c.tel||c.telefono||'').replace(/\D/g,'');return t.length>=6?t.slice(-9):'';},['nome','tel','email','comune']);
    scan(arr('immobili'),'Immobili stesso indirizzo',function(im){var a=norm((im.indirizzo||'')+' '+(im.comune||''));return a.length>8?a:'';},['ref','tipo','indirizzo','comune','prezzo','mq','stato']);
    scan(arr('visite'),'Visite stesso immobile/data/ora',function(v){return v.data&&v.ora?String(v.immRef)+'|'+v.data+'|'+v.ora:'';},['cliente','data','ora','esito','feedback']);
    return groups;
  }
  /* v230: Immobili originale ripristinata — nessun pannello iniettato
     (qualità/report/template/deduplica rimossi). Visite resta. */
  function immobiliPanel(force){
    var old=document.getElementById('v226-immobili');
    if(old)old.remove();
  }
  var selectedVisita='';
  window.__v226Visita=function(v){selectedVisita=String(v);visitePanel(true);};
  window.__v226SaveOutcome=function(){
    var idx=Number(selectedVisita),v=arr('visite')[idx];if(!v){toast('Seleziona una visita','#DC2626');return;}
    var interesse=Number((document.getElementById('v226-interesse')||{}).value)||0;
    var obiezioni=((document.getElementById('v226-obiezioni')||{}).value||'').trim();
    var followup=((document.getElementById('v226-followup')||{}).value||'').trim();
    var followupData=((document.getElementById('v226-followup-data')||{}).value||'').trim();
    v.esitoStrutturato={interesse:interesse,obiezioni:obiezioni,followup:followup,followupData:followupData,aggiornato:new Date().toISOString()};
    v.profiloAcq=Object.assign({},v.profiloAcq||{},{interesse:interesse||'',prossimo:followup,prossimoData:followupData});
    try{window.saveD&&window.saveD();}catch(e){}
    toast('Esito visita salvato');visitePanel(true);
  };
  function visitePanel(force){
    var sec=document.getElementById('sec-visite');if(!sec)return;
    style();
    var old=document.getElementById('v226-visite');
    var vs=arr('visite').map(function(v,i){return {v:v,i:i};}).filter(function(x){return x.v&&x.v.data&&x.v.data<=oggi();})
      .sort(function(a,b){return String(b.v.data).localeCompare(String(a.v.data));}).slice(0,30);
    if(!vs.length)return;
    if(selectedVisita===''||!vs.some(function(x){return String(x.i)===selectedVisita;}))selectedVisita=String(vs[0].i);
    var cur=arr('visite')[Number(selectedVisita)]||{},o=outcome(cur);
    var incomplete=vs.filter(function(x){var oo=outcome(x.v);return !oo.interesse||!oo.followup;}).length;
    var sig=vs.map(function(x){return x.i+':'+outcome(x.v).interesse;}).join('|')+'~'+selectedVisita;
    if(old&&!force&&old.dataset.sig===sig)return;
    var html='<h3>Esito visita strutturato</h3><div class="sub">'+incomplete+' visite recenti senza interesse o follow-up completo.</div>'
      +'<div class="tools"><select onchange="__v226Visita(this.value)" aria-label="Visita">'
      +vs.map(function(x){var oo=outcome(x.v);return '<option value="'+x.i+'" '+(String(x.i)===selectedVisita?'selected':'')+'>'+esc(x.v.data+' · '+(x.v.cliente||'Cliente')+' · '+(x.v.immTitolo||x.v.ref||'Immobile')+(oo.interesse?' · '+oo.interesse+'/5':' · da completare'))+'</option>';}).join('')+'</select></div>'
      +'<div class="v226-grid"><div class="v226-box"><b class="t">Interesse e obiezioni</b>'
      +'<div class="tools"><label>Interesse <select id="v226-interesse"><option value="0">—</option>'+[1,2,3,4,5].map(function(n){return '<option value="'+n+'" '+(o.interesse===n?'selected':'')+'>'+n+'/5</option>';}).join('')+'</select></label></div>'
      +'<textarea id="v226-obiezioni" placeholder="Obiezioni: prezzo, zona, lavori, tempi, mutuo…">'+esc(o.obiezioni)+'</textarea></div>'
      +'<div class="v226-box"><b class="t">Follow-up</b><div class="tools"><input id="v226-followup" placeholder="Prossima azione" value="'+esc(o.followup)+'"><input id="v226-followup-data" type="date" value="'+esc(o.followupData)+'"></div>'
      +'<div class="v226-row"><span class="main"><span class="meta">Esito attuale: '+esc(cur.esito||'IN ATTESA')+(cur.feedback?' · '+esc(cur.feedback):'')+'</span></span><button class="btn btn-primary btn-sm" onclick="__v226SaveOutcome()">Salva esito</button></div></div></div>';
    if(old){old.innerHTML=html;old.dataset.sig=sig;return;}
    var div=document.createElement('div');div.id='v226-visite';div.className='v226';div.dataset.sig=sig;div.innerHTML=html;
    sec.insertBefore(div,sec.firstChild);
  }
  /* v230: scheda immobile originale — nessuna validazione iniettata. */
  function formValidation(){}
  function mobileNav(){
    var seen={};
    document.querySelectorAll('.mob-more-item[data-mob-section]').forEach(function(el){
      var k=el.getAttribute('data-mob-section');
      if(seen[k]){el.remove();return;}seen[k]=1;
      el.setAttribute('aria-label',(el.textContent||k).trim());
    });
    var cur=String(window.curSection||'');
    document.querySelectorAll('.mob-nav-item[data-mob-section],.mob-more-item[data-mob-section]').forEach(function(el){
      el.classList.toggle('active',el.getAttribute('data-mob-section')===cur);
    });
    if(!window.__v226Esc){
      window.__v226Esc=true;
      document.addEventListener('keydown',function(e){
        if(e.key!=='Escape')return;
        try{window.mobMoreClose&&window.mobMoreClose();}catch(_e){}
      });
    }
  }
  var scheduled=false;
  function apply(){
    if(scheduled)return;scheduled=true;
    setTimeout(function(){
      scheduled=false;
      try{immobiliPanel(false);visitePanel(false);formValidation();mobileNav();}catch(e){console.warn(LOG,e);}
    },250);
  }
  apply();
  var tries=0,timer=setInterval(function(){apply();if(++tries>=40)clearInterval(timer);},1500);
  try{new MutationObserver(function(muts){
    if(muts.some(function(m){return !(m.target&&m.target.closest&&m.target.closest('#v226-immobili,#v226-visite')); }))apply();
  }).observe(document.documentElement,{childList:true,subtree:true});}catch(e){}
  console.info(LOG,'patch attiva v226');
})();

/* ═══ v227: ricerca globale, timeline cliente, rinnovi incarichi,
   checklist pratiche, accessibilità, export, avvisi privacy ═══
   Runtime patch in modulo già caricato. Sola lettura salvo azioni
   esplicite dell'utente (spunte checklist, export). */
(function(){
  if(window.__v227Patch) return; window.__v227Patch = true;
  var LOG = '[v227]';
  function Dd(){ return window.D || {}; }
  function arr(k){ var a = Dd()[k]; return Array.isArray(a) ? a : []; }
  function esc(s){ return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];}); }
  function norm(s){ return String(s||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,''); }
  function digits(s){ return String(s||'').replace(/\D/g,''); }
  function d10(s){ s=String(s||'').slice(0,10); return /^\d{4}-\d{2}-\d{2}$/.test(s)?s:''; }
  function oggi(){ var d=new Date(); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); }
  function giorni(a,b){ return Math.round((new Date(a+'T00:00:00')-new Date(b+'T00:00:00'))/86400000); }
  function fmtD(s){ s=d10(s); return s ? s.slice(8,10)+'/'+s.slice(5,7)+'/'+s.slice(0,4) : ''; }
  function toast(m,c){ try{ if(window.showToast) window.showToast(m,'',c||'#15803D'); }catch(e){} }
  function goSec(s){ try{ if(window.sbGo) window.sbGo(s); else if(window.go) window.go(s); }catch(e){} }
  function consStato(c,tipo){
    try{ if(typeof window.consDi==='function') return window.consDi(c,tipo); }catch(e){}
    var x=c&&c.consensi&&c.consensi[tipo];
    return (x&&(x.stato==='si'||x.stato==='no'))?x:{stato:'da_chiedere'};
  }

  function style(){
    if(document.getElementById('v227-style')) return;
    var st=document.createElement('style'); st.id='v227-style';
    st.textContent =
      '.v227{margin:0 0 10px;padding:10px 12px;border:1px solid var(--border);border-radius:12px;background:var(--bg2);font-size:.86rem}'
      +'.v227 h3{margin:0 0 2px;font-size:.95rem}.v227 .sub{color:var(--text3);font-size:.78rem;margin-bottom:8px}'
      +'.v227-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:8px}'
      +'.v227-box{border:1px solid var(--border);border-radius:10px;padding:8px 10px;background:var(--bg)}'
      +'.v227-box b.t{display:block;margin-bottom:4px;font-size:.84rem}'
      +'.v227-row{display:flex;gap:6px;align-items:center;flex-wrap:wrap;padding:4px 0;border-top:1px solid var(--border)}'
      +'.v227-row:first-of-type{border-top:none}'
      +'.v227 .main{flex:1;min-width:170px}.v227 .meta{display:block;color:var(--text3);font-size:.76rem}'
      +'.v227 .ok{color:#15803D}.v227 .warn{color:#B45309}.v227 .bad{color:#B91C1C}'
      +'.v227-badge{font-size:.72rem;font-weight:700;border:1px solid var(--border);border-radius:20px;padding:1px 8px;white-space:nowrap}'
      +'.v227 .tools{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0}'
      +'.v227 input,.v227 select,.v227 textarea{padding:7px 9px;border:1px solid var(--border);border-radius:8px;background:var(--bg);color:var(--text);font:inherit;font-size:.85rem}'
      +'.v227 label{font-size:.78rem;font-weight:600}'
      +'.v227 :focus-visible,#v227-search-ov :focus-visible{outline:3px solid #2563EB;outline-offset:2px}'
      +'#v227-search-ov{position:fixed;inset:0;z-index:12000;background:rgba(15,23,42,.55);display:flex;align-items:flex-start;justify-content:center;padding:8vh 12px 12px}'
      +'#v227-search-box{background:var(--bg);color:var(--text);border-radius:14px;max-width:640px;width:100%;max-height:80vh;overflow:auto;padding:12px;box-shadow:0 18px 50px rgba(0,0,0,.35)}'
      +'#v227-search-box input{width:100%;box-sizing:border-box;padding:10px 12px;font-size:1rem;border:1px solid var(--border);border-radius:10px;background:var(--bg);color:var(--text)}'
      +'.v227-res{display:flex;gap:8px;align-items:center;width:100%;text-align:left;padding:8px;border:none;border-top:1px solid var(--border);background:none;color:var(--text);cursor:pointer;font:inherit}'
      +'.v227-res:hover,.v227-res:focus-visible{background:var(--bg2)}'
      +'@media print{#v227-search-ov,#v227-bar{display:none!important}}';
    document.head.appendChild(st);
  }

  /* ── 1) Ricerca globale ── */
  function searchIndex(){
    var out=[];
    arr('clienti').forEach(function(c,i){ if(!c||c.archiviato) return;
      out.push({kind:'Cliente',idx:i,uuid:c.uuid||'',title:c.nome||'(senza nome)',
        sub:[c.tipo,c.tel,c.email,c.zona].filter(Boolean).join(' · '),
        hay:norm([c.nome,c.tel,c.email,c.zona,c.note].join(' ')), tel:digits(c.tel)});
    });
    arr('immobili').forEach(function(im,i){ if(!im) return;
      out.push({kind:'Immobile',idx:i,title:[im.tipo,im.comune,im.zona].filter(Boolean).join(' · ')||'Immobile',
        sub:[im.indirizzo,im.ref||im.codice,im.prezzo?('€ '+im.prezzo):'',im.stato].filter(Boolean).join(' · '),
        hay:norm([im.tipo,im.comune,im.zona,im.indirizzo,im.ref,im.codice,im.proprietario,im.telefono].join(' ')), tel:digits(im.telefono)});
    });
    arr('pratiche').forEach(function(p,i){ if(!p||p.eliminata) return;
      out.push({kind:'Pratica',idx:i,title:p.acquirente||p.venditore||p.descr||p.nome||'Pratica',
        sub:[p.stato,p.esitoProp,p.notaio,p.drogito?('rogito '+fmtD(p.drogito)):''].filter(Boolean).join(' · '),
        hay:norm([p.acquirente,p.venditore,p.descr,p.nome,p.notaio,p.telAcq,p.telefono].join(' ')), tel:digits(p.telAcq||p.telefono)});
    });
    arr('richieste').forEach(function(r,i){ if(!r||r.eliminata) return;
      out.push({kind:'Richiesta',idx:i,title:r.nome||r.cliente||'(senza nome)',
        sub:[r.tipo,r.comune,r.zone,r.tel||r.telefono].filter(Boolean).join(' · '),
        hay:norm([r.nome,r.cliente,r.tipo,r.comune,r.zone,r.tel,r.telefono,r.email].join(' ')), tel:digits(r.tel||r.telefono)});
    });
    return out;
  }
  window.__v227Open=function(kind,idx,uuid){
    closeSearch();
    try{
      if(kind==='Cliente'){ if(window.ctApri){ window.ctApri(uuid||idx,'contatto'); return; } goSec('clienti'); }
      else if(kind==='Immobile'){ if(typeof window.openSchedaImmobile==='function'){ window.openSchedaImmobile(idx); return; }
        if(typeof window.renderSchedaImmobile==='function'){ window.renderSchedaImmobile(idx); return; } goSec('immobili'); }
      else if(kind==='Pratica'){ if(typeof window.openPratica==='function'){ window.openPratica(idx); return; }
        if(typeof window.editPratica==='function'){ window.editPratica(idx); return; } goSec('pratiche'); }
      else goSec('richieste');
    }catch(e){ console.warn(LOG,e); }
  };
  function closeSearch(){ var ov=document.getElementById('v227-search-ov'); if(ov) ov.remove(); }
  window.__v227Search=function(){
    style(); closeSearch();
    var ov=document.createElement('div'); ov.id='v227-search-ov'; ov.setAttribute('role','dialog'); ov.setAttribute('aria-modal','true'); ov.setAttribute('aria-label','Ricerca globale');
    ov.innerHTML='<div id="v227-search-box"><label for="v227-q" style="font-weight:800;display:block;margin-bottom:6px">Cerca cliente, immobile, pratica o telefono</label>'
      +'<input id="v227-q" type="search" autocomplete="off" placeholder="Nome, zona, indirizzo, notaio, numero…">'
      +'<div id="v227-results" aria-live="polite" style="margin-top:6px"></div>'
      +'<div style="color:var(--text3);font-size:.76rem;margin-top:8px">Invio apre il primo risultato · Esc chiude · Ctrl+K riapre</div></div>';
    document.body.appendChild(ov);
    var input=document.getElementById('v227-q'), box=document.getElementById('v227-results'), idx=searchIndex();
    function render(){
      var q=norm(input.value).trim(), qd=digits(input.value);
      if(q.length<2 && qd.length<3){ box.innerHTML='<div style="padding:8px;color:var(--text3)">Scrivi almeno 2 lettere o 3 cifre del telefono.</div>'; return; }
      var res=idx.filter(function(x){ return (q && x.hay.indexOf(q)>=0) || (qd.length>=3 && x.tel && x.tel.indexOf(qd)>=0); }).slice(0,30);
      box.innerHTML=res.length?res.map(function(x){
        return '<button type="button" class="v227-res" onclick="__v227Open(\''+x.kind+'\','+x.idx+',\''+esc(x.uuid||'')+'\')">'
          +'<span class="v227-badge">'+x.kind+'</span><span style="flex:1"><b>'+esc(x.title)+'</b>'
          +(x.sub?'<span style="display:block;color:var(--text3);font-size:.78rem">'+esc(x.sub)+'</span>':'')+'</span></button>';
      }).join(''):'<div style="padding:8px;color:var(--text3)">Nessun risultato.</div>';
      box._first=res[0]||null;
    }
    input.addEventListener('input',render);
    input.addEventListener('keydown',function(e){
      if(e.key==='Enter'&&box._first){ var f=box._first; window.__v227Open(f.kind,f.idx,f.uuid); }
      if(e.key==='Escape') closeSearch();
    });
    ov.addEventListener('click',function(e){ if(e.target===ov) closeSearch(); });
    render(); input.focus();
  };
  if(!window.__v227Keys){
    window.__v227Keys=true;
    document.addEventListener('keydown',function(e){
      if((e.ctrlKey||e.metaKey)&&String(e.key).toLowerCase()==='k'){ e.preventDefault(); window.__v227Search(); }
    });
  }

  /* ── Export CSV / stampa ── */
  function csvCell(v){ v=String(v==null?'':v); return /[";\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v; }
  window.__v227Export=function(kind){
    var rows=[],name='riepilogo';
    if(kind==='clienti'){ name='clienti'; rows.push(['Nome','Tipo','Telefono','Email','Zona','Prossimo contatto','Consenso servizio','Consenso marketing']);
      arr('clienti').forEach(function(c){ if(c) rows.push([c.nome,c.tipo,c.tel,c.email,c.zona,d10(c.prossimoContatto),consStato(c,'servizio').stato,consStato(c,'marketing').stato]); }); }
    else if(kind==='immobili'){ name='immobili'; rows.push(['Tipo','Comune','Zona','Indirizzo','Prezzo','Stato','Inizio incarico','Scadenza incarico']);
      arr('immobili').forEach(function(im){ if(im) rows.push([im.tipo,im.comune,im.zona,im.indirizzo,im.prezzo,im.stato,d10(im.incInizio),d10(im.incFine)]); }); }
    else if(kind==='pratiche'){ name='pratiche'; rows.push(['Acquirente','Venditore','Stato','Esito proposta','Scadenza proposta','Rogito','Notaio']);
      arr('pratiche').forEach(function(p){ if(p) rows.push([p.acquirente,p.venditore,p.stato,p.esitoProp,d10(p.scadProp),d10(p.drogito),p.notaio]); }); }
    else { name='rinnovi-incarichi'; rows.push(['Immobile','Comune','Zona','Scadenza','Giorni','Proprietario','Telefono']);
      rinnovi().forEach(function(x){ rows.push([x.title,x.im.comune,x.im.zona,x.fine,x.gg,x.im.proprietario||'',x.im.telefono||'']); }); }
    var csv='\ufeff'+rows.map(function(r){return r.map(csvCell).join(';');}).join('\n');
    var a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
    a.download=name+'-'+oggi()+'.csv'; document.body.appendChild(a); a.click();
    setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); },500);
    toast('CSV esportato: '+name);
  };
  window.__v227Print=function(){ try{ window.print(); }catch(e){} };

  /* ── 3) Rinnovo incarichi: scadenze reali ── */
  function rinnovi(){
    var og=oggi(),out=[];
    arr('immobili').forEach(function(im,i){
      if(!im) return;
      var fine=d10(im.incFine); if(!fine) return;
      var st=norm(im.stato); if(st==='venduto'||st==='archiviato'||st==='chiuso') return;
      var gg=giorni(fine,og);
      if(gg>60) return;
      out.push({i:i,im:im,fine:fine,gg:gg,
        title:[im.tipo,im.comune,im.zona].filter(Boolean).join(' · ')||'Immobile',
        def:(fine.slice(5)==='12-31')});
    });
    return out.sort(function(a,b){return a.gg-b.gg;});
  }
  window.__v227RinnovoMsg=function(i){
    var im=arr('immobili')[i]; if(!im) return;
    var txt='Buongiorno'+(im.proprietario?' '+im.proprietario:'')+', l\'incarico per '+
      ([im.tipo,im.comune,im.zona].filter(Boolean).join(' ')||'l\'immobile')+
      ' scade il '+fmtD(im.incFine)+'. Possiamo sentirci per il rinnovo e rivedere insieme prezzo e strategia? Vincenzo Carnicelli, Frimm Capital Casa Paestum, 393 297 0082.';
    if(navigator.clipboard&&navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(function(){toast('Messaggio rinnovo copiato');});
    var tel=digits(im.telefono);
    if(tel) window.open('https://wa.me/'+(tel.length===10?'39'+tel:tel)+'?text='+encodeURIComponent(txt),'_blank','noopener');
  };

  /* ── 2+7) Timeline cliente, prossima azione, privacy ── */
  var selCli='';
  window.__v227Cli=function(v){ selCli=String(v); clientiPanel(true); };
  function clienteTimeline(c,idx){
    var ev=[];
    if(c.prossimoContatto&&d10(c.prossimoContatto)) ev.push({d:d10(c.prossimoContatto),t:'Prossimo contatto',s:c.prossimoContattoMotivo||c.motivo||''});
    ['servizio','marketing'].forEach(function(k){
      var st=consStato(c,k);
      ev.push({d:d10(st.data),t:'Consenso '+(k==='servizio'?'immobili/servizio':'marketing')+': '+(st.stato==='si'?'sì':st.stato==='no'?'no':'da chiedere'),s:st.fonte||''});
    });
    (Array.isArray(c.consensiLog)?c.consensiLog:[]).forEach(function(l){
      ev.push({d:l.ts?new Date(l.ts).toISOString().slice(0,10):d10(l.data),t:'Consenso '+(l.tipo||'')+' → '+(l.stato||''),s:l.fonte||''});
    });
    arr('visite').forEach(function(v){
      if(!v) return;
      var match=(c.uuid&&v.cliUuid===c.uuid)||(digits(c.tel)&&digits(v.tel)===digits(c.tel))||(c.nome&&norm(v.cliente)===norm(c.nome));
      if(match) ev.push({d:d10(v.data),t:'Visita '+(v.immTitolo||v.ref||''),s:v.esito||v.feedback||''});
    });
    arr('richieste').forEach(function(r){
      if(!r) return;
      var match=(c.uuid&&r.cliUuid===c.uuid)||(digits(c.tel)&&digits(r.tel||r.telefono)===digits(c.tel))||(c.nome&&norm(r.nome||r.cliente)===norm(c.nome));
      if(match) ev.push({d:d10(r.data),t:'Richiesta '+([r.tipo,r.comune,r.zone].filter(Boolean).join(' · ')),s:r.stato||''});
    });
    arr('immobili').forEach(function(im){
      if(!im) return;
      var match=(c.nome&&norm(im.proprietario)===norm(c.nome))||(digits(c.tel)&&digits(im.telefono)===digits(c.tel));
      if(match){ if(d10(im.incInizio)) ev.push({d:d10(im.incInizio),t:'Inizio incarico '+([im.tipo,im.comune].filter(Boolean).join(' · ')),s:''});
        if(d10(im.incFine)) ev.push({d:d10(im.incFine),t:'Scadenza incarico '+([im.tipo,im.comune].filter(Boolean).join(' · ')),s:''}); }
    });
    return ev.sort(function(a,b){ return String(b.d||'').localeCompare(String(a.d||'')); }).slice(0,15);
  }
  /* v230: Clienti originale ripristinata — nessun pannello iniettato
     (timeline/privacy rimossi). Pratiche resta. */
  function clientiPanel(force){
    var old=document.getElementById('v227-clienti');
    if(old)old.remove();
  }

  /* ── 4) Checklist pratica compromesso/rogito ── */
  var selPrat='';
  window.__v227Prat=function(v){ selPrat=String(v); pratichePanel(true); };
  var CHECK=[
    ['proposta','Proposta firmata'],['accettazione','Accettazione venditore'],
    ['caparra','Caparra / assegno'],['compromesso','Compromesso (preliminare)'],
    ['mutuo','Mutuo / delibera banca'],['documenti','Documenti immobile completi'],
    ['notaio','Notaio scelto'],['rogitoData','Data rogito fissata'],
    ['pagamenti','Pagamenti e provvigioni pronti'],['consegna','Consegna chiavi / verbale']
  ];
  function checkState(p){
    var saved=(p&&p.checklistV227&&typeof p.checklistV227==='object')?p.checklistV227:{};
    var auto={
      proposta:!!(p.dprop||p.dataProp||norm(p.stato)==='proposta'),
      accettazione:norm(p.esitoProp)==='accettata'||norm(p.stato)==='vendita',
      caparra:!!(p.caparra||p.assegno),
      compromesso:!!(p.dcompromesso||p.compromesso),
      mutuo:!!(p.mutuo||p.delibera),
      documenti:Array.isArray(p.documenti)&&p.documenti.length>0,
      notaio:!!p.notaio,
      rogitoData:!!d10(p.drogito),
      pagamenti:!!(p.pagamentiPronti||p.saldoPronto),
      consegna:!!(p.consegna||p.chiavi)
    };
    var out={};
    CHECK.forEach(function(x){ out[x[0]]=(x[0] in saved)?!!saved[x[0]]:!!auto[x[0]]; });
    return out;
  }
  window.__v227Check=function(key,on){
    var p=arr('pratiche')[Number(selPrat)]; if(!p) return;
    if(!p.checklistV227||typeof p.checklistV227!=='object') p.checklistV227={};
    p.checklistV227[key]=!!on; p._modificata=Date.now();
    try{ if(window.saveD) window.saveD(); }catch(e){}
    pratichePanel(true);
  };
  function pratichePanel(force){
    var sec=document.getElementById('sec-pratiche'); if(!sec) return;
    style();
    var pratiche=arr('pratiche').map(function(p,i){return {p:p,i:i};}).filter(function(x){return x.p&&!x.p.eliminata;});
    if(!pratiche.length) return;
    if(selPrat===''||!pratiche.some(function(x){return String(x.i)===selPrat;})) selPrat=String(pratiche[0].i);
    var cur=pratiche.filter(function(x){return String(x.i)===selPrat;})[0];
    var st=checkState(cur.p), done=CHECK.filter(function(x){return st[x[0]];}).length;
    var sig=[selPrat,done,pratiche.length].join('~');
    var old=document.getElementById('v227-pratiche');
    if(old&&old.dataset.sig===sig&&!force) return;
    var html='<h3>Checklist compromesso / rogito</h3><div class="sub">Spunte salvate sulla pratica solo quando le tocchi tu. Alcune voci si precompilano dai dati già presenti.</div>'
      +'<div class="tools"><label>Pratica <select onchange="__v227Prat(this.value)" aria-label="Pratica checklist">'
      +pratiche.slice(0,300).map(function(x){return '<option value="'+x.i+'" '+(String(x.i)===selPrat?'selected':'')+'>'+esc(x.p.acquirente||x.p.venditore||x.p.descr||x.p.nome||'Pratica')+'</option>';}).join('')
      +'</select></label><span class="v227-badge">'+done+'/'+CHECK.length+' completate</span>'
      +'<button class="btn btn-outline btn-sm" onclick="__v227Open(\'Pratica\','+cur.i+',\'\')">Apri pratica</button></div>'
      +'<div class="v227-grid"><div class="v227-box"><b class="t">Documenti e passaggi</b>'
      +CHECK.map(function(x){
          return '<div class="v227-row"><label style="flex:1;min-width:200px;display:flex;gap:8px;align-items:center">'
            +'<input type="checkbox" '+(st[x[0]]?'checked':'')+' onchange="__v227Check(\''+x[0]+'\',this.checked)" aria-label="'+esc(x[1])+'">'
            +'<span class="'+(st[x[0]]?'ok':'')+'">'+esc(x[1])+'</span></label></div>'; }).join('')
      +'</div><div class="v227-box"><b class="t">Prossimo passo</b>'
      +(function(){ var next=CHECK.filter(function(x){return !st[x[0]];})[0];
          return next?'<div class="v227-row"><span class="main"><b class="warn">'+esc(next[1])+'</b><span class="meta">'
            +(cur.p.drogito?'Rogito '+fmtD(cur.p.drogito):'Rogito da fissare')+(cur.p.notaio?' · Notaio '+esc(cur.p.notaio):' · notaio da indicare')
            +'</span></span></div>'
            :'<div class="v227-row"><span class="main ok">Checklist completa</span></div>'; })()
      +'</div></div>';
    if(old){ old.innerHTML=html; old.dataset.sig=sig; return; }
    var div=document.createElement('div'); div.id='v227-pratiche'; div.className='v227'; div.dataset.sig=sig; div.innerHTML=html;
    sec.insertBefore(div,sec.firstChild);
  }

  /* ── Dashboard: v229 ripristinata originale, nessun pannello iniettato.
     Ricerca globale resta con Ctrl+K; rinnovi/export non stanno in Dashboard;
     timeline clienti e checklist pratiche restano nelle loro sezioni. ── */
  function dashboardPanel(){
    var old=document.getElementById('v227-dash');
    if(old)old.remove();
  }

  /* ── 5) Accessibilità: label/focus su controlli senza nome ── */
  function a11y(){
    document.querySelectorAll('button:not([aria-label])').forEach(function(b){
      if(b.closest&&b.closest('#sec-dashboard,#sec-immobili,#sec-clienti,#sec-scheda-immobile,#sec-scheda-cliente'))return;
      var t=(b.textContent||'').trim();
      if(!t&&b.title) b.setAttribute('aria-label',b.title);
    });
    document.querySelectorAll('input:not([aria-label]):not([id^="v227"])').forEach(function(inp){
      if(inp.closest&&inp.closest('#sec-dashboard,#sec-immobili,#sec-clienti,#sec-scheda-immobile,#sec-scheda-cliente'))return;
      if(inp.placeholder&&!inp.getAttribute('aria-label')) inp.setAttribute('aria-label',inp.placeholder);
    });
    if(!document.documentElement.lang) document.documentElement.lang='it';
  }

  var scheduled=false;
  function apply(){
    if(scheduled) return; scheduled=true;
    setTimeout(function(){
      scheduled=false;
      try{ dashboardPanel(); clientiPanel(false); pratichePanel(false); a11y(); }
      catch(e){ console.warn(LOG,e); }
    },250);
  }
  apply();
  var tries=0,timer=setInterval(function(){ apply(); if(++tries>=40) clearInterval(timer); },1500);
  try{ new MutationObserver(function(muts){
    if(muts.some(function(m){ return !(m.target&&m.target.closest&&m.target.closest('#v227-dash,#v227-clienti,#v227-pratiche,#v227-search-ov')); })) apply();
  }).observe(document.documentElement,{childList:true,subtree:true}); }catch(e){}
  console.info(LOG,'patch attiva v227');
})();

/* ═══ v228: grafica compatta coerente + azioni oggi prioritizzate ═══
   Runtime patch in modulo già caricato. Nessun dato reale modificato:
   rinvii/fatti/filtri/selezioni vivono solo in localStorage del browser;
   export e ordinamenti sono locali. Nessuna integrazione inventata. */
(function(){
  if(window.__v228Patch) return; window.__v228Patch=true;
  var LOG='[v228]', LS='v228-ui-v1';
  function Dd(){return window.D||{};}
  function arr(k){var a=Dd()[k];return Array.isArray(a)?a:[];}
  function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
  function norm(s){return String(s||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');}
  function digits(s){return String(s||'').replace(/\D/g,'');}
  function d10(s){s=String(s||'').slice(0,10);return /^\d{4}-\d{2}-\d{2}$/.test(s)?s:'';}
  function oggi(){var d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
  function plusDays(n){var d=new Date();d.setDate(d.getDate()+n);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
  function giorni(a,b){return Math.round((new Date(a+'T00:00:00')-new Date(b+'T00:00:00'))/86400000);}
  function fmtD(s){s=d10(s);return s?s.slice(8,10)+'/'+s.slice(5,7)+'/'+s.slice(0,4):'';}
  function toast(m,c){try{if(window.showToast)window.showToast(m,'',c||'#15803D');}catch(e){}}
  function goSec(s){try{if(window.sbGo)window.sbGo(s);else if(window.go)window.go(s);}catch(e){}}
  function store(){
    try{var x=JSON.parse(localStorage.getItem(LS)||'{}');return (x&&typeof x==='object')?x:{};}catch(e){return {};}
  }
  function saveStore(x){try{localStorage.setItem(LS,JSON.stringify(x));}catch(e){}}
  var ui=store();
  ui.kind=ui.kind||''; ui.sort=ui.sort||'prio'; ui.query=ui.query||'';
  ui.hidden=(ui.hidden&&typeof ui.hidden==='object')?ui.hidden:{};
  ui.filters=(ui.filters&&typeof ui.filters==='object')?ui.filters:{};
  var selected={}, undoStack=[];

  function style(){
    document.body&&document.body.classList.add('v228');
    if(document.getElementById('v228-style'))return;
    var st=document.createElement('style');st.id='v228-style';
    st.textContent=[
      /* Grafica: stessa palette/font, solo densità e coerenza */
      'body.v228 .section:not(#sec-dashboard):not(#sec-immobili):not(#sec-clienti):not(#sec-scheda-immobile):not(#sec-scheda-cliente) .card{margin-bottom:10px;border-radius:10px}',
      'body.v228 .section:not(#sec-dashboard):not(#sec-immobili):not(#sec-clienti):not(#sec-scheda-immobile):not(#sec-scheda-cliente) .card-header{padding:9px 14px;gap:8px;flex-wrap:wrap}',
      'body.v228 .section:not(#sec-dashboard):not(#sec-immobili):not(#sec-clienti):not(#sec-scheda-immobile):not(#sec-scheda-cliente) .card-title{font-size:.9rem;line-height:1.25}',
      'body.v228 .section:not(#sec-dashboard):not(#sec-immobili):not(#sec-clienti):not(#sec-scheda-immobile):not(#sec-scheda-cliente) .card-body{padding:12px 14px}',
      'body.v228 .section:not(#sec-dashboard):not(#sec-immobili):not(#sec-clienti):not(#sec-scheda-immobile):not(#sec-scheda-cliente) .btn{min-height:34px;padding:6px 12px;line-height:1.15}',
      'body.v228 .section:not(#sec-dashboard):not(#sec-immobili):not(#sec-clienti):not(#sec-scheda-immobile):not(#sec-scheda-cliente) .btn-sm{min-height:30px;padding:4px 9px!important}',
      'body.v228 .section:not(#sec-dashboard):not(#sec-immobili):not(#sec-clienti):not(#sec-scheda-immobile):not(#sec-scheda-cliente) .badge{padding:2px 8px;letter-spacing:.25px}',
      'body.v228 .section:not(#sec-dashboard):not(#sec-immobili):not(#sec-clienti):not(#sec-scheda-immobile):not(#sec-scheda-cliente) .filter-bar{gap:6px;margin-bottom:10px}',
      'body.v228 .section:not(#sec-dashboard):not(#sec-immobili):not(#sec-clienti):not(#sec-scheda-immobile):not(#sec-scheda-cliente) .filter-bar input,body.v228 .section:not(#sec-dashboard):not(#sec-immobili):not(#sec-clienti):not(#sec-scheda-immobile):not(#sec-scheda-cliente) .filter-bar select{min-height:34px}',
      'body.v228 .section:not(#sec-dashboard):not(#sec-immobili):not(#sec-clienti):not(#sec-scheda-immobile):not(#sec-scheda-cliente) .table-wrap{border-radius:8px}',
      'body.v228 .section:not(#sec-dashboard):not(#sec-immobili):not(#sec-clienti):not(#sec-scheda-immobile):not(#sec-scheda-cliente) table{font-size:.84rem}',
      'body.v228 .section:not(#sec-dashboard):not(#sec-immobili):not(#sec-clienti):not(#sec-scheda-immobile):not(#sec-scheda-cliente) table th,body.v228 .section:not(#sec-dashboard):not(#sec-immobili):not(#sec-clienti):not(#sec-scheda-immobile):not(#sec-scheda-cliente) table td{padding:7px 9px;vertical-align:middle}',
      'body.v228 .section:not(#sec-dashboard):not(#sec-immobili):not(#sec-clienti):not(#sec-scheda-immobile):not(#sec-scheda-cliente) .table-wrap table thead th{position:sticky;top:0;z-index:2}',
      'body.v228 .section:not(#sec-dashboard):not(#sec-immobili):not(#sec-clienti):not(#sec-scheda-immobile):not(#sec-scheda-cliente) table th.v228-sortable{cursor:pointer;user-select:none}',
      'body.v228 .section:not(#sec-dashboard):not(#sec-immobili):not(#sec-clienti):not(#sec-scheda-immobile):not(#sec-scheda-cliente) table th.v228-sortable:hover{text-decoration:underline}',
      'body.v228 .v225,body.v228 .v226,body.v228 .v227{margin-bottom:8px;padding:9px 11px;border-radius:10px}',
      'body.v228 .v225-grid,body.v228 .v226-grid,body.v228 .v227-grid{gap:6px}',
      'body.v228 .v225-box,body.v228 .v226-box,body.v228 .v227-box{padding:7px 9px;border-radius:8px}',
      'body.v228 .v225-row,body.v228 .v226-row,body.v228 .v227-row{padding:3px 0}',
      'body.v228 :focus-visible{outline:3px solid #2563EB;outline-offset:2px}',
      /* Pannello v228 */
      '.v228-panel{margin:0 0 8px;padding:9px 11px;border:1px solid var(--border);border-radius:10px;background:var(--bg2);color:var(--text);font-size:.86rem}',
      '.v228-panel h3{margin:0;font-size:.95rem;line-height:1.2}',
      '.v228-head{display:flex;gap:8px;align-items:center;flex-wrap:wrap}',
      '.v228-head .sub{flex:1;min-width:220px;color:var(--text3);font-size:.78rem}',
      '.v228-tools{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:7px 0}',
      '.v228-tools input,.v228-tools select{min-height:32px;padding:5px 8px;border:1px solid var(--border);border-radius:8px;background:var(--bg);color:var(--text);font:inherit;font-size:.83rem}',
      '.v228-kpis{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0}',
      '.v228-kpi{border:1px solid var(--border);border-radius:999px;padding:2px 9px;background:var(--bg);font-size:.76rem;font-weight:700}',
      '.v228-row{display:flex;gap:6px;align-items:center;flex-wrap:wrap;padding:4px 0;border-top:1px solid var(--border)}',
      '.v228-row .main{flex:1;min-width:190px}.v228-row .meta{display:block;color:var(--text3);font-size:.76rem}',
      '.v228-prio{font-size:.7rem;font-weight:800;border:1px solid var(--border);border-radius:999px;padding:1px 7px;white-space:nowrap}',
      '.v228-prio.alta{color:#B91C1C}.v228-prio.media{color:#B45309}.v228-prio.bassa{color:#15803D}',
      '.v228-empty{border:1px dashed var(--border);border-radius:8px;padding:10px;color:var(--text3);background:var(--bg)}',
      '.v228-empty b{color:var(--text)}',
      '#v228-status{position:fixed;right:12px;bottom:12px;z-index:13000;display:none;max-width:min(92vw,380px);padding:8px 11px;border-radius:10px;background:var(--bg);color:var(--text);border:1px solid var(--border);box-shadow:0 10px 30px rgba(0,0,0,.22);font-size:.82rem}',
      '#v228-status.show{display:block}#v228-status.err{border-color:#DC2626;color:#B91C1C}',
      '@media(max-width:640px){body.v228 .section:not(#sec-dashboard):not(#sec-immobili):not(#sec-clienti):not(#sec-scheda-immobile):not(#sec-scheda-cliente) .card-body{padding:10px}body.v228 .section:not(#sec-dashboard):not(#sec-immobili):not(#sec-clienti):not(#sec-scheda-immobile):not(#sec-scheda-cliente) .card-header{padding:8px 10px}body.v228 .section:not(#sec-dashboard):not(#sec-immobili):not(#sec-clienti):not(#sec-scheda-immobile):not(#sec-scheda-cliente) table{font-size:.8rem}body.v228 .section:not(#sec-dashboard):not(#sec-immobili):not(#sec-clienti):not(#sec-scheda-immobile):not(#sec-scheda-cliente) table th,body.v228 .section:not(#sec-dashboard):not(#sec-immobili):not(#sec-clienti):not(#sec-scheda-immobile):not(#sec-scheda-cliente) table td{padding:6px 7px}.v228-panel{padding:8px}.v228-row .main{min-width:150px}.v228-tools>*{flex:1 1 auto}}',
      '@media print{#v228-status,.v228-tools{display:none!important}}'
    ].join('');
    document.head.appendChild(st);
  }

  function status(msg,err,ms){
    style();
    var el=document.getElementById('v228-status');
    if(!el){el=document.createElement('div');el.id='v228-status';el.setAttribute('role','status');el.setAttribute('aria-live','polite');document.body.appendChild(el);}
    el.textContent=msg;el.className='show'+(err?' err':'');
    clearTimeout(el._t);el._t=setTimeout(function(){el.className='';},ms||3500);
  }

  /* Salvataggio: indicatore chiaro, senza cambiare la logica esistente */
  function wrapSave(){
    if(window.__v228SaveWrapped||typeof window.saveD!=='function')return;
    var orig=window.saveD;
    window.saveD=function(){
      status('Salvataggio…',false,60000);
      try{
        var r=orig.apply(this,arguments);
        var ora=new Date().toLocaleTimeString('it-IT',{hour:'2-digit',minute:'2-digit'});
        if(r&&typeof r.then==='function'){
          return r.then(function(v){status('Salvato · '+ora);return v;},function(e){status('Errore di salvataggio: riprova o controlla la connessione.',true,7000);throw e;});
        }
        status('Salvato · '+ora);
        return r;
      }catch(e){
        status('Errore di salvataggio: riprova o controlla la connessione.',true,7000);
        throw e;
      }
    };
    window.__v228SaveWrapped=true;
  }

  /* Azioni oggi da campi già presenti */
  function actions(){
    var og=oggi(),out=[];
    function add(kind,name,why,date,prio,tel,sec,idx,uuid){
      if(!name)return;
      var id=kind+'|'+String(uuid||idx).replace(/[^A-Za-z0-9_-]/g,'')+'|'+norm(name).replace(/[^a-z0-9]+/g,'-')+'|'+(date||'');
      var until=ui.hidden[id];
      if(until&&until>og)return;
      out.push({id:id,kind:kind,name:String(name),why:why,date:date||'',prio:prio,tel:tel||'',sec:sec,idx:idx,uuid:uuid||''});
    }
    arr('clienti').forEach(function(c,i){
      if(!c||c.archiviato)return;
      var d=d10(c.prossimoContatto);
      if(d&&d<=og)add('Cliente',c.nome,(d<og?'Contatto scaduto':'Da contattare oggi')+(c.prossimoContattoMotivo?' · '+c.prossimoContattoMotivo:''),d,d<og?95:85,c.tel||c.telefono,'clienti',i,c.uuid);
    });
    arr('richieste').forEach(function(r,i){
      if(!r||r.eliminata||r.archiviata||r.archiviato)return;
      var st=norm(r.stato);if(['chiusa','archiviata','annullata','vendita','conclusa'].indexOf(st)>=0)return;
      var d=d10(r.prossimaAzioneData||r.followup||r.dataFollowup||r.prossimoContatto);
      if(!d||d<=og)add('Richiesta',r.nome||r.cliente,(!d?'Senza prossima azione':'Follow-up scaduto/oggi')+' · '+([r.tipo,r.comune,r.zone].filter(Boolean).join(' · ')||'richiesta aperta'),d,d?90:65,r.tel||r.telefono,'richieste',i,r.uuid);
    });
    arr('pratiche').forEach(function(p,i){
      if(!p||p.eliminata||p.archiviato)return;
      var scad=d10(p.scadProp),rog=d10(p.drogito),st=norm(p.stato);
      if(scad&&scad<=og&&st!=='vendita')add('Pratica',p.acquirente||p.venditore||p.descr||p.nome,'Scadenza proposta '+(scad<og?'passata':'oggi'),scad,100,p.telAcq||p.telefono,'pratiche',i,p.uuid);
      else if((st==='proposta'||st==='trattativa')&&!rog)add('Pratica',p.acquirente||p.venditore||p.descr||p.nome,'Rogito da fissare',scad,75,p.telAcq||p.telefono,'pratiche',i,p.uuid);
    });
    arr('immobili').forEach(function(im,i){
      if(!im||im.eliminata)return;
      var st=norm(im.stato);if(['venduto','archiviato','chiuso'].indexOf(st)>=0)return;
      var fine=d10(im.incFine);
      if(fine&&giorni(fine,og)<=14)add('Immobile',[im.tipo,im.comune,im.zona].filter(Boolean).join(' · ')||'Immobile',(fine<og?'Incarico scaduto':'Incarico in scadenza')+' · '+fmtD(fine)+(fine.slice(5)==='12-31'?' · verifica data reale':''),fine,fine<og?92:70,im.telefono,'immobili',i,im.uuid);
    });
    arr('visite').forEach(function(v,i){
      if(!v)return;
      var d=d10(v.data),fu=d10(v.followup||v.dataFollowup||(v.esitoStrutturato&&v.esitoStrutturato.followupData));
      if(d===og)add('Visita',v.cliente||v.immTitolo||'Visita','Visita oggi'+(v.ora?' alle '+v.ora:'')+(v.immTitolo?' · '+v.immTitolo:''),d,88,v.tel||v.telefono,'visite',i,v.uuid||v.id);
      else if(fu&&fu<=og)add('Visita',v.cliente||v.immTitolo||'Visita','Follow-up visita da fare',fu,82,v.tel||v.telefono,'visite',i,v.uuid||v.id);
    });
    arr('leadsWeb').forEach(function(l,i){
      if(!l||l.eliminato||l.archiviato)return;
      var st=norm(l.stato);if(['chiuso','archiviato','contattato','cliente'].indexOf(st)>=0)return;
      var d=d10(l.data||l.createdAt||l.creatoIl);
      add('Lead',l.nome||l.cliente||l.email,'Lead web da lavorare'+(l.fonte?' · '+l.fonte:'')+(l.immobile?' · '+l.immobile:''),d,80,l.tel||l.telefono,'lead-web',i,l.id||l.uuid);
    });
    var q=norm(ui.query).trim();
    out=out.filter(function(a){
      if(ui.kind&&a.kind!==ui.kind)return false;
      if(q&&norm(a.kind+' '+a.name+' '+a.why).indexOf(q)<0)return false;
      return true;
    });
    out.sort(function(a,b){
      if(ui.sort==='data')return String(a.date||'9999').localeCompare(String(b.date||'9999'))||b.prio-a.prio;
      if(ui.sort==='nome')return a.name.localeCompare(b.name,'it');
      return b.prio-a.prio||String(a.date||'9999').localeCompare(String(b.date||'9999'));
    });
    return out;
  }

  window.__v228Set=function(k,v){ui[k]=v;saveStore(ui);dashboardPanel(true);};
  window.__v228Open=function(sec,kind,idx,uuid){
    try{
      if(kind==='Cliente'&&window.ctApri){window.ctApri(uuid||idx,'contatto');return;}
      if(kind==='Immobile'&&typeof window.openSchedaImmobile==='function'){window.openSchedaImmobile(idx);return;}
      if(kind==='Pratica'&&typeof window.openPratica==='function'){window.openPratica(idx);return;}
    }catch(e){console.warn(LOG,e);}
    goSec(sec);
  };
  window.__v228Hide=function(id,mode){
    var prev=ui.hidden[id]||'';
    ui.hidden[id]=(mode==='done'?plusDays(1):plusDays(1));
    undoStack.push({id:id,prev:prev,label:mode==='done'?'Segnata fatta per oggi':'Rinviata a domani'});
    saveStore(ui);dashboardPanel(true);
    status((mode==='done'?'Segnata fatta per oggi. ':'Rinviata a domani. ')+'Puoi annullare dal pannello.');
  };
  window.__v228Undo=function(){
    var u=undoStack.pop();if(!u){status('Niente da annullare.');return;}
    if(u.prev)ui.hidden[u.id]=u.prev;else delete ui.hidden[u.id];
    saveStore(ui);dashboardPanel(true);status('Annullato: '+u.label.toLowerCase()+'.');
  };
  window.__v228Select=function(id,on){if(on)selected[id]=true;else delete selected[id];dashboardPanel(true);};
  window.__v228SelectAll=function(on){
    selected={};
    if(on)actions().forEach(function(a){selected[a.id]=true;});
    dashboardPanel(true);
  };
  function csvCell(v){v=String(v==null?'':v);return /[";\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v;}
  window.__v228ExportSelected=function(){
    var list=actions().filter(function(a){return selected[a.id];});
    if(!list.length){status('Seleziona almeno un’azione da esportare.',true);return;}
    var rows=[['Priorità','Tipo','Nome','Motivo','Data','Telefono']].concat(list.map(function(a){
      return [a.prio,a.kind,a.name,a.why,a.date,a.tel];
    }));
    var csv='\ufeff'+rows.map(function(r){return r.map(csvCell).join(';');}).join('\n');
    var a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
    a.download='azioni-oggi-'+oggi()+'.csv';document.body.appendChild(a);a.click();
    setTimeout(function(){URL.revokeObjectURL(a.href);a.remove();},500);
    status('Esportate '+list.length+' azioni selezionate.');
  };
  window.__v228Retry=function(){dashboardPanel(true);status('Pannello aggiornato.');};

  /* v229: Dashboard originale ripristinata — via azioni oggi, scorciatoie
     e pulsante ricerca. Grafica/filtri/tabelle restano nelle altre sezioni. */
  function dashboardPanel(force){
    var old=document.getElementById('v228-oggi');
    if(old)old.remove();
  }
  window.__v228Go=goSec;

  /* Filtri esistenti salvati localmente (solo .filter-bar) */
  function filterKey(el){
    var sec=el.closest&&el.closest('.section');
    var id=(sec&&sec.id)||'globale';
    var bar=el.closest&&el.closest('.filter-bar');
    var idx=bar?Array.prototype.indexOf.call(bar.querySelectorAll('input,select'),el):0;
    return id+'|'+idx+'|'+(el.name||el.placeholder||el.getAttribute('aria-label')||el.type||'campo');
  }
  function persistFilters(){
    document.querySelectorAll('.section:not(#sec-dashboard):not(#sec-immobili):not(#sec-clienti):not(#sec-scheda-immobile):not(#sec-scheda-cliente) .filter-bar input,.section:not(#sec-dashboard):not(#sec-immobili):not(#sec-clienti):not(#sec-scheda-immobile):not(#sec-scheda-cliente) .filter-bar select').forEach(function(el){
      if(el.type==='password'||el.type==='file'||el.dataset.v228Filter)return;
      el.dataset.v228Filter='1';
      var key=filterKey(el),saved=ui.filters[key];
      if(saved!=null&&saved!==''&&!el.value){
        el.value=saved;
        try{el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}));}catch(e){}
      }
      var save=function(){ui.filters[key]=el.value;saveStore(ui);};
      el.addEventListener('change',save);
      el.addEventListener('input',function(){clearTimeout(el._v228t);el._v228t=setTimeout(save,350);});
    });
  }

  /* Ordinamento tabelle cliccando intestazioni */
  function cellVal(td){
    var t=String(td?td.textContent:'').trim();
    var d=t.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
    if(d)return {n:Number(d[3]+d[2]+d[1]),s:t};
    var num=t.replace(/[€\s.]/g,'').replace(',','.');
    if(/^-?\d+(\.\d+)?$/.test(num))return {n:Number(num),s:t};
    return {n:null,s:norm(t)};
  }
  function sortableTables(){
    document.querySelectorAll('.section.active:not(#sec-dashboard):not(#sec-immobili):not(#sec-clienti):not(#sec-scheda-immobile):not(#sec-scheda-cliente) table').forEach(function(table){
      if(table.dataset.v228Sort)return;
      var head=table.querySelector('thead tr');if(!head)return;
      table.dataset.v228Sort='1';
      Array.prototype.forEach.call(head.children,function(th,idx){
        if(!String(th.textContent||'').trim())return;
        th.classList.add('v228-sortable');th.title='Ordina per '+String(th.textContent).trim();
        th.addEventListener('click',function(){
          var tbody=table.querySelector('tbody');if(!tbody)return;
          var dir=th.dataset.v228Dir==='asc'?'desc':'asc';
          Array.prototype.forEach.call(head.children,function(x){x.removeAttribute('aria-sort');delete x.dataset.v228Dir;});
          th.dataset.v228Dir=dir;th.setAttribute('aria-sort',dir==='asc'?'ascending':'descending');
          var rows=Array.prototype.slice.call(tbody.querySelectorAll(':scope > tr'));
          rows.sort(function(a,b){
            var va=cellVal(a.children[idx]),vb=cellVal(b.children[idx]),cmp;
            if(va.n!=null&&vb.n!=null)cmp=va.n-vb.n;else cmp=va.s.localeCompare(vb.s,'it');
            return dir==='asc'?cmp:-cmp;
          });
          rows.forEach(function(r){tbody.appendChild(r);});
          status('Tabella ordinata: '+String(th.textContent).trim()+' '+(dir==='asc'?'crescente':'decrescente')+'.');
        });
      });
    });
  }

  /* Stati vuoti esistenti più utili */
  function emptyStates(){
    document.querySelectorAll('.section.active:not(#sec-dashboard):not(#sec-immobili):not(#sec-clienti):not(#sec-scheda-immobile):not(#sec-scheda-cliente) .empty,.section.active:not(#sec-dashboard):not(#sec-immobili):not(#sec-clienti):not(#sec-scheda-immobile):not(#sec-scheda-cliente) .empty-state,.section.active:not(#sec-dashboard):not(#sec-immobili):not(#sec-clienti):not(#sec-scheda-immobile):not(#sec-scheda-cliente) .no-data').forEach(function(el){
      if(el.dataset.v228Empty)return;el.dataset.v228Empty='1';
      el.classList.add('v228-empty');
      if(!/filtri|ricerca|nuovo|aggiungi/i.test(el.textContent||'')){
        var hint=document.createElement('div');
        hint.textContent='Controlla filtri e ricerca; se è davvero vuoto, crea il primo elemento dai pulsanti della sezione.';
        hint.style.marginTop='4px';el.appendChild(hint);
      }
    });
  }

  var scheduled=false;
  function apply(){
    if(scheduled)return;scheduled=true;
    setTimeout(function(){
      scheduled=false;
      try{style();wrapSave();dashboardPanel(false);persistFilters();sortableTables();emptyStates();}
      catch(e){console.warn(LOG,e);status('Pannello v228 non aggiornato: ricarica la pagina.',true,6000);}
    },250);
  }
  apply();
  var tries=0,timer=setInterval(function(){apply();if(++tries>=40)clearInterval(timer);},1500);
  try{new MutationObserver(function(muts){
    if(muts.some(function(m){return !(m.target&&m.target.closest&&m.target.closest('#v228-oggi,#v228-status')); }))apply();
  }).observe(document.documentElement,{childList:true,subtree:true});}catch(e){}
  console.info(LOG,'patch attiva v228');
})();

/* ═══ v229: Dashboard originale — rimuove eventuali pannelli iniettati
   v225/v227/v228 rimasti nel DOM dopo aggiornamento PWA. Nessun dato
   toccato; i miglioramenti restano nelle altre sezioni. ═══ */
(function(){
  if(window.__v229DashGuard) return; window.__v229DashGuard=true;
  function clean(){
    ['v225-oggi','v227-dash','v228-oggi'].forEach(function(id){
      var el=document.getElementById(id);
      if(el) el.remove();
    });
  }
  clean();
  var tries=0,timer=setInterval(function(){clean();if(++tries>=20)clearInterval(timer);},1000);
  try{new MutationObserver(function(){clean();})
    .observe(document.documentElement,{childList:true,subtree:true});}catch(e){}
  console.info('[v229] Dashboard originale ripristinata');
})();


/* ═══ v230: Immobili e Clienti originali — rimuove pannelli iniettati
   v226/v227 rimasti nel DOM dopo aggiornamento PWA e qualsiasi pannello
   v225/v226/v227/v228 dentro Dashboard/Immobili/Clienti (incl. schede).
   Nessun dato toccato; le altre sezioni restano migliorate. ═══ */
(function(){
  if(window.__v230Guard) return; window.__v230Guard=true;
  function clean(){
    ['v225-oggi','v227-dash','v228-oggi','v226-immobili','v227-clienti'].forEach(function(id){
      var el=document.getElementById(id);
      if(el) el.remove();
    });
    document.querySelectorAll(
      '#sec-dashboard .v225,#sec-dashboard .v226,#sec-dashboard .v227,#sec-dashboard .v228-panel,'+
      '#sec-immobili .v225,#sec-immobili .v226,#sec-immobili .v227,#sec-immobili .v228-panel,'+
      '#sec-clienti .v225,#sec-clienti .v226,#sec-clienti .v227,#sec-clienti .v228-panel,'+
      '#sec-scheda-immobile .v225,#sec-scheda-immobile .v226,#sec-scheda-immobile .v227,#sec-scheda-immobile .v228-panel,'+
      '#sec-scheda-cliente .v225,#sec-scheda-cliente .v226,#sec-scheda-cliente .v227,#sec-scheda-cliente .v228-panel'
    ).forEach(function(el){ el.remove(); });
  }
  clean();
  var tries=0,timer=setInterval(function(){clean();if(++tries>=20)clearInterval(timer);},1000);
  try{new MutationObserver(function(){clean();})
    .observe(document.documentElement,{childList:true,subtree:true});}catch(e){}
  console.info('[v230] Immobili e Clienti originali ripristinate');
})();

/* ═══ v231: Richieste/match, Pratiche/scadenze, Bilancio/spese, Lead web ═══
   Solo queste sezioni. Dashboard, Immobili e Clienti non vengono toccate:
   nessuna grafica, nessun pannello, nessuna etichetta in quelle sezioni.
   Dati reali non modificati dalla patch: azioni solo su click utente
   (chiamata/WhatsApp/copia/apertura form esistente/selezione checklist). */
(function(){
  if(window.__v231Patch) return; window.__v231Patch=true;
  var LOG='[v231]';
  function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
  function Dd(){return window.D||{};}
  function arr(k){var v=Dd()[k];return Array.isArray(v)?v:[];}
  function norm(s){return String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();}
  function digits(t){return String(t||'').replace(/\D/g,'');}
  function tel9(t){var x=digits(t);return x.length<6?'':x.slice(-9);}
  function d10(x){if(!x)return '';var s=String(x).slice(0,10);return /^\d{4}-\d{2}-\d{2}$/.test(s)?s:'';}
  function oggiD(){var d=new Date();d.setHours(0,0,0,0);return d;}
  function giorni(a){var s=d10(a);if(!s)return null;return Math.round((Date.parse(s)-oggiD().getTime())/86400000);}
  function fmtD(s){s=d10(s);return s?s.slice(8,10)+'/'+s.slice(5,7)+'/'+s.slice(0,4):'—';}
  function eur(n){n=Number(n)||0;return '€ '+n.toLocaleString('it-IT',{maximumFractionDigits:2});}
  function toast(m,c){try{window.showToast&&window.showToast(m,'',c||'#15803D');}catch(e){}}
  function copyText(t){if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(t).then(function(){toast('Testo copiato');});else window.prompt('Copia il messaggio',t);}
  function waNum(t){var n=digits(t);if(n.length===10)n='39'+n;return n;}
  function style(){
    if(document.getElementById('v231-style'))return;
    var st=document.createElement('style');st.id='v231-style';
    st.textContent=[
      '.v231{font-family:inherit;margin:0 0 8px;padding:9px 11px;border:1px solid var(--border);border-radius:12px;background:var(--bg2);color:var(--text);font-size:.86rem}',
      '.v231 h3{margin:0;font-size:.95rem;line-height:1.2}.v231 .sub{color:var(--text3);font-size:.78rem;margin:2px 0 7px;line-height:1.3}',
      '.v231-tools{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:6px 0}',
      '.v231-tools input,.v231-tools select{min-height:32px;padding:5px 8px;border:1px solid var(--border);border-radius:8px;background:var(--bg);color:var(--text);font:inherit;font-size:.83rem;max-width:100%}',
      '.v231-kpis{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0}.v231-kpi{border:1px solid var(--border);border-radius:999px;padding:2px 9px;background:var(--bg);font-size:.76rem;font-weight:700}',
      '.v231-row{display:flex;gap:6px;align-items:flex-start;flex-wrap:wrap;padding:6px 0;border-top:1px solid var(--border)}',
      '.v231-row .main{flex:1;min-width:210px;line-height:1.3}.v231 .meta{display:block;color:var(--text3);font-size:.76rem;line-height:1.35}',
      '.v231-badge{font-size:.7rem;font-weight:800;border:1px solid var(--border);border-radius:999px;padding:1px 7px;white-space:nowrap;background:var(--bg)}',
      '.v231 .bad{color:#B91C1C}.v231 .warn{color:#B45309}.v231 .ok{color:#15803D}',
      '.v231-match{margin:3px 0 0 10px;padding-left:8px;border-left:3px solid var(--border);font-size:.8rem;line-height:1.35}',
      '.v231-empty{border:1px dashed var(--border);border-radius:8px;padding:9px;color:var(--text3);background:var(--bg)}',
      '@media(max-width:640px){.v231{padding:8px}.v231-row .main{min-width:150px}.v231-tools>*{flex:1 1 auto}.v231-match{margin-left:2px}}'
    ].join('');
    document.head.appendChild(st);
  }
  function guardProtected(){
    document.querySelectorAll('#sec-dashboard .v231,#sec-immobili .v231,#sec-clienti .v231,#sec-scheda-immobile .v231,#sec-scheda-cliente .v231')
      .forEach(function(el){el.remove();});
  }
  function mount(secId,id,html,afterEl){
    var sec=document.getElementById(secId);if(!sec)return null;
    style();
    var old=document.getElementById(id);
    if(old){if(old.innerHTML!==html)old.innerHTML=html;return old;}
    var div=document.createElement('div');div.id=id;div.className='v231';div.innerHTML=html;
    if(afterEl&&afterEl.parentNode)afterEl.parentNode.insertBefore(div,afterEl.nextSibling);
    else sec.insertBefore(div,sec.firstChild);
    return div;
  }

  /* ── 1) Richieste: match spiegabile + azioni ── */
  var req={q:'',min:'0',sort:'match'};
  window.__v231Req=function(k,v){req[k]=v;richieste(true);};
  function immAttivi(){
    return arr('immobili').map(function(im,i){return {im:im,i:i};}).filter(function(x){
      var im=x.im;if(!im||im.eliminata)return false;
      var st='';try{st=window.statoImmobileEff?String(window.statoImmobileEff(im,x.i)).toLowerCase():String(im.stato||'').toLowerCase();}catch(e){st=String(im.stato||'').toLowerCase();}
      return st==='attivo'||st==='proposta';
    });
  }
  function scoreMatch(r,im){
    var score=0,plus=[],minus=[],prezzo=Number(im.prezzo)||0;
    function add(p,label){score+=p;if(p>0)plus.push(label+' +'+p);else minus.push(label+' '+p);}
    if(r.comune){if(norm(im.comune)===norm(r.comune))add(30,'comune');else add(-25,'comune diverso');}
    if(r.zone){var z=norm(r.zone).split(' ')[0];if(z&&norm((im.zona||'')+' '+(im.indirizzo||'')).indexOf(z)>=0)add(18,'zona');else add(-8,'zona da verificare');}
    if(r.tipo){var t=norm(r.tipo).split(' ')[0];if(t&&norm(im.tipo).indexOf(t)>=0)add(18,'tipo');else add(-10,'tipo diverso');}
    if(prezzo&&r.bmax){if(prezzo<=Number(r.bmax))add(20,'nel budget');else if(prezzo<=Number(r.bmax)*1.1)add(8,'budget +10%');else add(-20,'sopra budget');}
    if(prezzo&&r.bmin&&prezzo<Number(r.bmin)*0.8)add(-5,'molto sotto budget minimo');
    var mq=Number(im.mq||im.superficie)||0;
    if(r.mq){if(mq>=Number(r.mq))add(8,'mq sufficienti');else if(mq)add(-10,'mq sotto richiesta');}
    if(r.mqmax&&mq>Number(r.mqmax))add(-6,'mq sopra massimo');
    var cam=Number(im.camere||im.locali)||0;
    if(r.cam){if(cam>=Number(r.cam))add(6,'camere/locali');else if(cam)add(-8,'camere/locali insufficienti');}
    [['box','box'],['terrazzo','terrazzo'],['giardino','giardino'],['ascensore','ascensore']].forEach(function(x){
      if(r[x[0]]){if(im[x[0]])add(4,x[1]);else add(-6,'senza '+x[1]);}
    });
    return {im:im,score:Math.max(0,Math.min(100,score)),plus:plus,minus:minus};
  }
  function matches(r){return immAttivi().map(function(x){return scoreMatch(r,x.im);}).filter(function(m){return m.score>=Number(req.min||0)&&m.score>0;}).sort(function(a,b){return b.score-a.score;});}
  function lastContact(r){return d10(r.ultimoContatto||r.dataUltimoContatto||r.dataFollowup||r.data);}
  function reqOpen(r){if(!r||r.eliminata||r.archiviata||r.archiviato)return false;return ['chiusa','archiviata','annullata','vendita','conclusa'].indexOf(norm(r.stato))<0;}
  function proposalText(r,ms){
    var nome=String(r.nome||r.cliente||'').split(' ')[0];
    var lines=ms.slice(0,3).map(function(m,i){var im=m.im;return (i+1)+') '+(im.tipo||'Immobile')+' '+(im.comune||'')+(im.zona?' · '+im.zona:'')+(im.mq||im.superficie?' · '+(im.mq||im.superficie)+' m²':'')+' · '+eur(im.prezzo);});
    return 'Buongiorno'+(nome?' '+nome:'')+', sono Vincenzo Carnicelli di Frimm Capital Casa Paestum. In base alla sua richiesta ho selezionato queste opportunità:\n'+lines.join('\n')+'\nVuole che le invii i dettagli o fissiamo una visita? Quando le è più comodo?';
  }
  window.__v231ReqAction=function(idx,mode){
    var r=arr('richieste')[idx];if(!r)return;var ms=matches(r);
    if(mode==='copy'){copyText(proposalText(r,ms));return;}
    if(mode==='wa'){var n=waNum(r.tel||r.telefono);if(n)window.open('https://wa.me/'+n+'?text='+encodeURIComponent(proposalText(r,ms)),'_blank');else toast('Telefono mancante','#DC2626');}
  };
  function richieste(force){
    var sec=document.getElementById('sec-richieste');if(!sec)return;
    var old225=document.getElementById('v225-richieste');if(old225)old225.style.display='none';
    var all=arr('richieste').map(function(r,i){return {r:r,i:i,ms:reqOpen(r)?matches(r):[]};}).filter(function(x){return reqOpen(x.r);});
    var list=all.filter(function(x){
      var r=x.r;if(req.q&&norm([r.nome,r.cliente,r.tipo,r.comune,r.zone,r.fonte].join(' ')).indexOf(norm(req.q))<0)return false;
      return true;
    });
    list.sort(function(a,b){
      if(req.sort==='contatto')return String(lastContact(a.r)||'').localeCompare(String(lastContact(b.r)||''));
      if(req.sort==='budget')return (Number(b.r.bmax)||0)-(Number(a.r.bmax)||0);
      return ((b.ms[0]||{}).score||0)-((a.ms[0]||{}).score||0);
    });
    var conMatch=all.filter(function(x){return x.ms.length;}).length;
    var html='<h3>Richieste · match spiegabile e azioni</h3><div class="sub">Punteggio trasparente: vedi perché un immobile entra o perde punti. Verifica sempre scheda, prezzo e disponibilità prima di proporlo.</div>'
      +'<div class="v231-kpis"><span class="v231-kpi">'+all.length+' richieste aperte</span><span class="v231-kpi">'+conMatch+' con match</span><span class="v231-kpi">'+immAttivi().length+' immobili attivi/proposta</span></div>'
      +'<div class="v231-tools"><input placeholder="Cerca cliente, zona, tipo, fonte" value="'+esc(req.q)+'" oninput="__v231Req(\'q\',this.value)" aria-label="Cerca richieste">'
      +'<select onchange="__v231Req(\'min\',this.value)" aria-label="Punteggio minimo"><option value="0"'+(req.min==='0'?' selected':'')+'>Match da 1</option><option value="50"'+(req.min==='50'?' selected':'')+'>Match 50+</option><option value="70"'+(req.min==='70'?' selected':'')+'>Match 70+</option></select>'
      +'<select onchange="__v231Req(\'sort\',this.value)" aria-label="Ordina richieste"><option value="match"'+(req.sort==='match'?' selected':'')+'>Ordina: miglior match</option><option value="contatto"'+(req.sort==='contatto'?' selected':'')+'>Ordina: contatto più vecchio</option><option value="budget"'+(req.sort==='budget'?' selected':'')+'>Ordina: budget</option></select></div>'
      +(list.length?list.slice(0,20).map(function(x){
          var r=x.r,tel=r.tel||r.telefono||'';
          return '<div class="v231-row"><span class="main"><b>'+esc(r.nome||r.cliente||'(senza nome)')+'</b> · '+esc([r.tipo,r.comune,r.zone].filter(Boolean).join(' · ')||'richiesta')
            +'<span class="meta">Budget '+(r.bmax?eur(r.bmax):'n.d.')+' · fonte '+esc(r.fonte||'n.d.')+' · ultimo contatto '+fmtD(lastContact(r))+(r.urg?' · urgenza '+esc(r.urg):'')+'</span>'
            +(x.ms.length?x.ms.slice(0,3).map(function(m){var im=m.im;return '<span class="v231-match"><b>'+m.score+'/100</b> '+(im.ref?'Ref.'+esc(im.ref)+' ':'')+esc(im.tipo||'Immobile')+' '+esc(im.comune||'')+(im.zona?' · '+esc(im.zona):'')+' · '+eur(im.prezzo)
              +'<span class="meta"><span class="ok">'+esc(m.plus.join(', ')||'nessun punto forte')+'</span>'+(m.minus.length?' · <span class="warn">'+esc(m.minus.join(', '))+'</span>':'')+'</span></span>';}).join('')
              :'<span class="meta warn">Nessun match con questi criteri: allarga budget/zona o cerca fuori portafoglio.</span>')
            +'</span><span class="v231-badge">'+x.ms.length+' match</span>'
            +(tel?'<a class="btn btn-outline btn-sm" href="tel:'+esc(digits(tel))+'">Chiama</a>':'')
            +(x.ms.length?'<button class="btn btn-outline btn-sm" onclick="__v231ReqAction('+x.i+',\'copy\')">Copia proposta</button>'
              +(tel?'<button class="btn btn-primary btn-sm" onclick="__v231ReqAction('+x.i+',\'wa\')">WhatsApp proposta</button>':''):'')
            +'</div>';
        }).join(''):'<div class="v231-empty"><b>Nessuna richiesta</b> con questi filtri.</div>');
    mount('sec-richieste','v231-richieste',html,old225);
  }

  /* ── 2) Pratiche: scadenze, urgenza, prossima azione ── */
  var prat={q:'',mode:'urgenti'};
  window.__v231PratFilter=function(k,v){prat[k]=v;pratiche(true);};
  window.__v231PratCheck=function(i){if(window.__v227Prat)window.__v227Prat(String(i));var el=document.getElementById('v227-pratiche');if(el)el.scrollIntoView({behavior:'smooth',block:'start'});};
  function pratOpen(p){if(!p||p.eliminata||p.archiviato)return false;return ['chiusa','archiviata','annullata','conclusa'].indexOf(norm(p.stato))<0;}
  function pratInfo(p){
    var dates=[
      ['Scadenza proposta',p.scadProp],['Compromesso',p.dcompromesso||p.dataPreliminare],
      ['Rogito',p.drogito||p.dataRogito],['Prossima azione',p.prossimaAzioneData||p.dataFollowup||p.followup]
    ].map(function(x){return {label:x[0],date:d10(x[1]),days:giorni(x[1])};}).filter(function(x){return x.date;})
     .sort(function(a,b){return a.days-b.days;});
    var next=dates[0]||null,azione=p.prossimaAzione||'';
    if(!azione){
      if(norm(p.stato)==='proposta'&&norm(p.esitoProp)!=='accettata')azione='Verificare accettazione proposta';
      else if(!d10(p.drogito||p.dataRogito))azione='Fissare data rogito';
      else if(!p.notaio)azione='Indicare/confermare notaio';
      else if(!(p.dcompromesso||p.dataPreliminare))azione='Verificare compromesso/preliminare';
      else azione='Aggiornare prossima azione';
    }
    var urgency=!next?2:(next.days<0?0:(next.days<=7?1:(next.days<=30?2:3)));
    return {dates:dates,next:next,azione:azione,urgency:urgency};
  }
  function pratiche(force){
    var sec=document.getElementById('sec-pratiche');if(!sec)return;
    var all=arr('pratiche').map(function(p,i){return {p:p,i:i,info:pratInfo(p)};}).filter(function(x){return pratOpen(x.p);});
    var list=all.filter(function(x){
      if(prat.mode==='urgenti'&&x.info.urgency>2)return false;
      if(prat.q&&norm([x.p.acquirente,x.p.venditore,x.p.descr,x.p.stato,x.p.notaio].join(' ')).indexOf(norm(prat.q))<0)return false;
      return true;
    }).sort(function(a,b){return a.info.urgency-b.info.urgency||(((a.info.next||{}).days==null?9999:a.info.next.days)-((b.info.next||{}).days==null?9999:b.info.next.days));});
    var scadute=all.filter(function(x){return x.info.next&&x.info.next.days<0;}).length;
    var settimana=all.filter(function(x){return x.info.next&&x.info.next.days>=0&&x.info.next.days<=7;}).length;
    var senzaData=all.filter(function(x){return !x.info.next;}).length;
    var html='<h3>Pratiche · scadenze e prossima azione</h3><div class="sub">Ordine per urgenza reale. La checklist compromesso/rogito resta sotto: usa “Checklist” per aprirla sulla pratica giusta.</div>'
      +'<div class="v231-kpis"><span class="v231-kpi bad">'+scadute+' scadute</span><span class="v231-kpi warn">'+settimana+' entro 7 giorni</span><span class="v231-kpi">'+senzaData+' senza scadenza</span><span class="v231-kpi">'+all.length+' aperte</span></div>'
      +'<div class="v231-tools"><input placeholder="Cerca acquirente, venditore, notaio" value="'+esc(prat.q)+'" oninput="__v231PratFilter(\'q\',this.value)" aria-label="Cerca pratiche">'
      +'<select onchange="__v231PratFilter(\'mode\',this.value)" aria-label="Filtro urgenza pratiche"><option value="urgenti"'+(prat.mode==='urgenti'?' selected':'')+'>Urgenti / entro 30 giorni / senza data</option><option value="tutte"'+(prat.mode==='tutte'?' selected':'')+'>Tutte le aperte</option></select></div>'
      +(list.length?list.slice(0,25).map(function(x){
          var p=x.p,n=x.info.next,tel=p.telAcq||p.telefono||p.telVend||'';
          var badge=!n?'<span class="v231-badge warn">senza scadenza</span>':(n.days<0?'<span class="v231-badge bad">scaduta da '+Math.abs(n.days)+'g</span>':(n.days===0?'<span class="v231-badge bad">oggi</span>':'<span class="v231-badge '+(n.days<=7?'warn':'ok')+'">tra '+n.days+'g</span>'));
          return '<div class="v231-row"><span class="main"><b>'+esc(p.acquirente||p.venditore||p.descr||p.nome||'Pratica')+'</b> · '+esc(p.stato||'stato n.d.')
            +'<span class="meta">'+(n?esc(n.label)+' '+fmtD(n.date):'Nessuna data chiave')+(p.notaio?' · notaio '+esc(p.notaio):' · notaio da indicare')+'</span>'
            +'<span class="meta"><b>Prossima azione:</b> '+esc(x.info.azione)+'</span></span>'+badge
            +'<button class="btn btn-outline btn-sm" onclick="__v231PratCheck('+x.i+')">Checklist</button>'
            +(tel?'<a class="btn btn-outline btn-sm" href="tel:'+esc(digits(tel))+'">Chiama</a>':'')+'</div>';
        }).join(''):'<div class="v231-empty"><b>Nessuna pratica</b> con questi filtri.</div>');
    var check=document.getElementById('v227-pratiche');
    var panel=mount('sec-pratiche','v231-pratiche',html,null);
    if(panel&&check&&panel.nextSibling!==check)sec.insertBefore(panel,check);
  }

  /* ── 3) Bilancio: ricerca, filtri, totali filtrati, form chiaro ── */
  var bil={q:'',ambito:'tutti',stato:'tutti',cat:'tutte'};
  window.__v231Bil=function(k,v){bil[k]=v;bilancio(true);};
  function ce(){return window.__ceInternals||{};}
  function ambitoVoce(v){
    if(v&&v.ambito)return v.ambito;
    if(v&&v.categoriaSpesa)return v.categoriaSpesa==='personali'?'personale':'agenzia';
    if(/personali|salute|casa|viaggi/i.test(String((v&&v.sezione)||'')))return 'personale';
    return 'personale';
  }
  function bilancio(force){
    var wrap=document.getElementById('ce-wrap');if(!wrap)return;
    var CE=ce(),anno=CE.annoSel?CE.annoSel():new Date().getFullYear();
    var sezioni={};try{(CE.sezioni?CE.sezioni():[]).forEach(function(s){sezioni[s.id]=s;});}catch(e){}
    var voci=[];try{voci=(CE.vociAnno?CE.vociAnno(anno):arr('ceVoci').filter(function(v){return v&&+v.anno===+anno;}));}catch(e){}
    voci=voci.filter(function(v){return v&&!v.eliminata;});
    var cats=[];voci.forEach(function(v){var c=v.categoriaSpesa||(sezioni[v.sezione]&&sezioni[v.sezione].nome)||v.sezione||'altro';if(cats.indexOf(c)<0)cats.push(c);});
    var list=voci.filter(function(v){
      var cat=v.categoriaSpesa||(sezioni[v.sezione]&&sezioni[v.sezione].nome)||v.sezione||'altro';
      if(bil.ambito!=='tutti'&&ambitoVoce(v)!==bil.ambito)return false;
      if(bil.stato!=='tutti'&&(v.natura||'effettivo')!==bil.stato)return false;
      if(bil.cat!=='tutte'&&cat!==bil.cat)return false;
      if(bil.q&&norm([v.etichetta,cat,v.sezione,v.data,v.importo].join(' ')).indexOf(norm(bil.q))<0)return false;
      return true;
    }).sort(function(a,b){return String(b.data||'').localeCompare(String(a.data||''));});
    var ent=0,usc=0;
    list.forEach(function(v){var lato=(sezioni[v.sezione]&&sezioni[v.sezione].lato)||'uscite';var imp=Math.abs(Number(v.importo)||0);if(lato==='entrate')ent+=imp;else usc+=imp;});
    var html='<h3>Bilancio · cerca e filtra le voci '+esc(anno)+'</h3><div class="sub">Totali sotto calcolati solo sulle voci filtrate inserite a mano. Costi fissi e calcoli completi restano nel riepilogo sopra.</div>'
      +'<div class="v231-kpis"><span class="v231-kpi">'+list.length+' voci</span><span class="v231-kpi ok">Entrate '+eur(ent)+'</span><span class="v231-kpi bad">Uscite '+eur(usc)+'</span><span class="v231-kpi">Saldo filtrato '+eur(ent-usc)+'</span></div>'
      +'<div class="v231-tools"><input placeholder="Cerca descrizione, categoria, importo" value="'+esc(bil.q)+'" oninput="__v231Bil(\'q\',this.value)" aria-label="Cerca voci bilancio">'
      +'<select onchange="__v231Bil(\'stato\',this.value)" aria-label="Stato voci"><option value="tutti"'+(bil.stato==='tutti'?' selected':'')+'>Registrate + previste</option><option value="effettivo"'+(bil.stato==='effettivo'?' selected':'')+'>Già registrate</option><option value="previsto"'+(bil.stato==='previsto'?' selected':'')+'>Previste</option></select>'
      +'<select onchange="__v231Bil(\'cat\',this.value)" aria-label="Categoria voci"><option value="tutte">Tutte le categorie</option>'+cats.sort().map(function(c){return '<option value="'+esc(c)+'"'+(bil.cat===c?' selected':'')+'>'+esc(c)+'</option>';}).join('')+'</select></div>'
      +(list.length?list.slice(0,30).map(function(v){
          var lato=(sezioni[v.sezione]&&sezioni[v.sezione].lato)||'uscite';
          var cat=v.categoriaSpesa||(sezioni[v.sezione]&&sezioni[v.sezione].nome)||v.sezione||'altro';
          return '<div class="v231-row"><span class="main"><b>'+esc(v.etichetta||'(senza descrizione)')+'</b> · '+(lato==='entrate'?'+':'−')+eur(Math.abs(Number(v.importo)||0))
            +'<span class="meta">'+fmtD(v.data)+' · '+esc(cat)+' · '+(ambitoVoce(v)==='agenzia'?'Agenzia':'Personale')+' · '+(v.natura==='previsto'?'Prevista':(_ceFutura(v.data)?'Registrata · futura':'Già registrata'))+(v.ricorrenza&&v.ricorrenza!=='unica'?' · '+esc(v.ricorrenza):'')+'</span></span>'
            +(v.id?'<button type="button" class="btn btn-outline btn-sm" data-ce-id="'+esc(v.id)+'" onclick="__ceRdModificaVoce(this.dataset.ceId)">Modifica</button>':'')+'</div>';
        }).join(''):'<div class="v231-empty"><b>Nessuna voce</b> con questi filtri per il '+esc(anno)+'.</div>');
    var anchor=document.getElementById('ce-separato');
    var old=document.getElementById('v231-bilancio');
    if(old){if(old.innerHTML!==html)old.innerHTML=html;}
    else{
      style();var div=document.createElement('div');div.id='v231-bilancio';div.className='v231';div.innerHTML=html;
      if(anchor&&anchor.parentNode)anchor.parentNode.insertBefore(div,anchor.nextSibling);
      else wrap.insertBefore(div,wrap.firstChild);
    }
    formHint();
  }
  function formHint(){
    var et=document.getElementById('ce-f-et');if(!et)return;
    var imp=document.getElementById('ce-f-imp'),data=document.getElementById('ce-f-data');
    var grid=et.parentNode&&et.parentNode.parentNode,outer=grid&&grid.parentNode;if(!outer)return;
    var hint=document.getElementById('v231-form-hint');
    if(!hint){hint=document.createElement('div');hint.id='v231-form-hint';hint.className='v231';hint.style.margin='7px 0 0';outer.appendChild(hint);}
    function render(){
      var missing=[];
      if(!String(et.value||'').trim())missing.push('descrizione');
      if(!(Number(String((imp||{}).value||'').replace(',','.'))>0))missing.push('importo maggiore di zero');
      if(data&&!data.value)missing.push('data');
      var dup=false;
      try{var CE=ce();var voci=CE.voci?CE.voci():arr('ceVoci');
        dup=voci.some(function(v){return v&&!v.eliminata&&norm(v.etichetta)===norm(et.value)&&Math.abs(Number(v.importo)||0)===Math.abs(Number(String((imp||{}).value||'').replace(',','.'))||0)&&String(v.data||'').slice(0,10)===String((data||{}).value||'');});
      }catch(e){}
      hint.innerHTML='<b>Controllo prima di salvare:</b> '+(missing.length?'<span class="warn">manca '+esc(missing.join(', '))+'</span>':'<span class="ok">campi essenziali completi</span>')
        +(dup?' · <span class="bad">possibile doppione: stessa descrizione, importo e data già presenti</span>':'')
        +'<span class="meta">Ambito, categoria e ricorrenza devono dire di chi è la spesa e se si ripete.</span>';
    }
    [et,imp,data].forEach(function(el){if(el&&!el.dataset.v231Hint){el.dataset.v231Hint='1';el.addEventListener('input',render);el.addEventListener('change',render);}});
    render();
  }

  /* ── 4) Lead web: validazione import, dedup, SLA, template ── */
  var leadUi={sel:'',tpl:'info',filter:'tutti'};
  window.__v231Lead=function(k,v){leadUi[k]=v;lead(true);};
  function openLeads(){return arr('leadsWeb').filter(function(l){return l&&!l.convertedTo&&['convertito','chiuso','scartato'].indexOf(l.stato)<0;});}
  function leadAgeH(l){var t=Date.parse(l.updatedAt||l.data||'');return isNaN(t)?9999:Math.max(0,(Date.now()-t)/36e5);}
  function leadTemplate(l,kind){
    var nome=String(l.nome||'').split(' ')[0],imm=l.immobile_titolo||l.immobile||'';
    var base='Buongiorno'+(nome?' '+nome:'')+', sono Vincenzo Carnicelli di Frimm Capital Casa Paestum. ';
    if(kind==='visita')return base+'Ho ricevuto la sua richiesta'+(imm?' per '+imm:'')+'. Se vuole, organizziamo una visita: quando le è più comodo? Grazie.';
    if(kind==='ricontatto')return base+'La ricontatto per la sua richiesta'+(imm?' su '+imm:'')+'. Ha ancora interesse o sta cercando qualcosa di diverso per zona e budget? Così le propongo solo soluzioni adatte. Grazie.';
    return base+'Ho ricevuto la sua richiesta'+(imm?' per '+imm:'')+'. La richiamo volentieri per darle tutte le informazioni. Quando le è più comodo essere ricontattato? Grazie.';
  }
  window.__v231LeadAction=function(mode){
    var l=openLeads().filter(function(x){return String(x.id)===String(leadUi.sel);})[0]||openLeads()[0];if(!l){toast('Nessun lead aperto','#DC2626');return;}
    var t=leadTemplate(l,leadUi.tpl);
    if(mode==='copy')copyText(t);
    if(mode==='wa'){var n=waNum(l.tel||l.telefono);if(n)window.open('https://wa.me/'+n+'?text='+encodeURIComponent(t),'_blank');else toast('Telefono mancante: usa copia/email','#DC2626');}
  };
  function importQuality(){
    var ta=document.getElementById('lw-import-testo');
    if(!ta||!String(ta.value||'').trim())return '<span class="meta">Incolla testo/file sopra: qui vedi subito validi, senza contatto e doppioni prima di importare.</span>';
    var lista=[];try{lista=window.__leadParseAssistito?window.__leadParseAssistito(ta.value):[];}catch(e){}
    if(!lista.length)return '<span class="bad"><b>Nessun lead riconosciuto.</b></span> <span class="meta">Servono almeno nome e telefono oppure email; controlla intestazioni CSV o etichette Telefono/Email.</span>';
    var seen={},dupBatch=0,senzaContatto=0,senzaNome=0,senzaFonte=0,dupEsistenti=0;
    var esistenti=openLeads();
    lista.forEach(function(x){
      var k=tel9(x.tel)||norm(x.email);
      if(k&&seen[k])dupBatch++;if(k)seen[k]=1;
      if(!x.tel&&!x.email)senzaContatto++;
      if(!x.nome)senzaNome++;
      if(!x.fonte)senzaFonte++;
      if(esistenti.some(function(l){return (tel9(x.tel)&&tel9(l.tel||l.telefono)===tel9(x.tel))||(x.email&&norm(l.email)===norm(x.email));}))dupEsistenti++;
    });
    var validi=lista.length-senzaContatto-dupBatch-dupEsistenti;
    return '<div class="v231-kpis"><span class="v231-kpi">'+lista.length+' riconosciuti</span><span class="v231-kpi ok">'+Math.max(0,validi)+' importabili</span>'
      +'<span class="v231-kpi '+(senzaContatto?'bad':'')+'">'+senzaContatto+' senza contatto</span><span class="v231-kpi '+(dupBatch+dupEsistenti?'warn':'')+'">'+(dupBatch+dupEsistenti)+' doppioni</span>'
      +'<span class="v231-kpi">'+senzaNome+' senza nome</span><span class="v231-kpi">'+senzaFonte+' senza fonte</span></div>'
      +'<span class="meta">Importa solo dopo anteprima: doppioni telefono/email e lead senza contatto vengono saltati dal sistema esistente.</span>';
  }
  function lead(force){
    var sec=document.getElementById('sec-lead-web');if(!sec)return;
    var leads=openLeads().sort(function(a,b){return leadAgeH(b)-leadAgeH(a);});
    if(!leadUi.sel||!leads.some(function(l){return String(l.id)===String(leadUi.sel);}))leadUi.sel=leads.length?String(leads[0].id):'';
    var scaduti=leads.filter(function(l){return l.stato==='nuovo'&&leadAgeH(l)>4;}).length;
    var oggiL=leads.filter(function(l){return leadAgeH(l)<24;}).length;
    var senzaTel=leads.filter(function(l){return !(l.tel||l.telefono);}).length;
    var html='<h3>Lead web · qualità import, SLA e template</h3><div class="sub">Controllo prima dell’import e risposta rapida senza inventare dati. Conversione cliente+richiesta resta nel pannello sopra.</div>'
      +'<div class="v231-kpis"><span class="v231-kpi">'+leads.length+' aperti</span><span class="v231-kpi '+(scaduti?'bad':'ok')+'">'+scaduti+' SLA 4h scaduti</span><span class="v231-kpi">'+oggiL+' ultime 24h</span><span class="v231-kpi">'+senzaTel+' senza telefono</span></div>'
      +'<div id="v231-lead-quality">'+importQuality()+'</div>'
      +(leads.length?'<div class="v231-tools"><select onchange="__v231Lead(\'sel\',this.value)" aria-label="Lead per template">'
        +leads.slice(0,50).map(function(l){return '<option value="'+esc(l.id)+'"'+(String(l.id)===String(leadUi.sel)?' selected':'')+'>'+esc(l.nome||l.email||l.tel||'Lead')+' · '+Math.floor(leadAgeH(l))+'h'+(l.fonte?' · '+esc(l.fonte):'')+'</option>';}).join('')+'</select>'
        +'<select onchange="__v231Lead(\'tpl\',this.value)" aria-label="Tipo template lead"><option value="info"'+(leadUi.tpl==='info'?' selected':'')+'>Prima risposta info</option><option value="visita"'+(leadUi.tpl==='visita'?' selected':'')+'>Proposta visita</option><option value="ricontatto"'+(leadUi.tpl==='ricontatto'?' selected':'')+'>Ricontatto / alternative</option></select>'
        +'<button class="btn btn-outline btn-sm" onclick="__v231LeadAction(\'copy\')">Copia template</button><button class="btn btn-primary btn-sm" onclick="__v231LeadAction(\'wa\')">WhatsApp template</button></div>'
        +'<div class="v231-empty">'+esc(leadTemplate(leads.filter(function(l){return String(l.id)===String(leadUi.sel);})[0]||leads[0],leadUi.tpl))+'</div>'
        :'<div class="v231-empty"><b>Nessun lead aperto.</b> Importa da testo/CSV/JSON sopra oppure attendi nuovi contatti dai canali collegati.</div>');
    var anchor=document.getElementById('lw-assistito');
    mount('sec-lead-web','v231-lead',html,anchor);
    var ta=document.getElementById('lw-import-testo');
    if(ta&&!ta.dataset.v231Quality){ta.dataset.v231Quality='1';ta.addEventListener('input',function(){var q=document.getElementById('v231-lead-quality');if(q)q.innerHTML=importQuality();});}
  }

  var scheduled=false,applying=false;
  function apply(){
    if(scheduled||applying)return;scheduled=true;
    setTimeout(function(){
      scheduled=false;applying=true;
      try{guardProtected();richieste(false);pratiche(false);bilancio(false);lead(false);guardProtected();}
      catch(e){console.warn(LOG,e);}
      applying=false;
    },180);
  }
  apply();
  var tries=0,timer=setInterval(function(){apply();if(++tries>=40)clearInterval(timer);},1500);
  try{new MutationObserver(function(muts){
    if(applying)return;
    var relevant=muts.some(function(m){
      var t=m.target;
      if(t&&t.closest&&t.closest('.v231,#v225-richieste'))return false;
      return !!(t&&t.closest&&t.closest('#sec-richieste,#sec-pratiche,#sec-lead-web,#ce-wrap'));
    });
    if(relevant)apply();
  }).observe(document.documentElement,{childList:true,subtree:true});}catch(e){}
  console.info(LOG,'patch attiva v231');
})();

/* ═══ v232: punti sicuri da simulazione — provvigioni/fatture/pratiche ═══
   NON tocca Dashboard, Immobili, Clienti. Nessun dato modificato dalla patch:
   solo avvisi, riepilogo pre-salvataggio e blocchi prima del salvataggio utente.
   Quota agenzia: valori salvati invariati, etichette chiarite nel riepilogo
   (lordo totale / agente netto / quanto trattiene l'agenzia). */
(function(){
  if(window.__v232Patch) return; window.__v232Patch=true;
  var LOG='[v232]';
  function $(id){return document.getElementById(id);}
  function val(id){var e=$(id);return e?String(e.value||'').trim():'';}
  function num(id){var s=val(id).replace(/[€\s]/g,'');if(window.parseCurrStr){var n=window.parseCurrStr(s);if(!isNaN(n))return n;}return parseFloat(s.replace(/\./g,'').replace(',','.'))||0;}
  function eur(n){return '€ '+(Number(n)||0).toLocaleString('it-IT',{minimumFractionDigits:2,maximumFractionDigits:2});}
  function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
  function toast(m){try{window.showToast&&window.showToast(m,'','#DC2626');}catch(e){} }
  function style(){
    if($('v232-style'))return;
    var st=document.createElement('style');st.id='v232-style';
    st.textContent='.v232{font-family:inherit;margin:10px 0 0;padding:9px 11px;border:1px solid var(--border);border-radius:12px;background:var(--bg2);color:var(--text);font-size:.85rem;line-height:1.4;grid-column:1/-1}'
      +'.v232 h4{margin:0 0 4px;font-size:.9rem}.v232 .meta{display:block;color:var(--text3);font-size:.78rem}'
      +'.v232 .bad{color:#B91C1C;font-weight:700}.v232 .warn{color:#B45309;font-weight:700}.v232 .ok{color:#15803D;font-weight:700}'
      +'.v232 label.chk{display:flex;gap:7px;align-items:flex-start;margin-top:7px;cursor:pointer}'
      +'.v232 .bar{height:8px;border-radius:99px;background:var(--border);overflow:hidden;margin:5px 0}.v232 .bar i{display:block;height:100%;background:#15803D}';
    document.head.appendChild(st);
  }
  function visible(el){return el&&(el.offsetParent!==null||el.classList.contains('open')||el.style.display==='flex'||el.style.display==='block');}
  function box(modalId,boxId){
    var m=$(modalId);if(!m)return null;style();
    var b=$(boxId);
    if(!b){b=document.createElement('div');b.id=boxId;b.className='v232';
      var body=m.querySelector('.mbody .fgrid')||m.querySelector('.mbody')||m;
      body.appendChild(b);}
    return b;
  }
  function asterisks(modalId,ids){
    var m=$(modalId);if(!m)return;
    ids.forEach(function(id){var e=$(id);if(!e)return;
      var row=e.closest('.frow')||e.parentElement;var lab=row&&row.querySelector('.flabel');
      if(lab&&lab.textContent.indexOf('*')<0)lab.innerHTML+=' <span style="color:var(--red-l,#DC2626)">*</span>';});
  }
  /* ── Provvigione ── */
  function provData(){
    var tot=num('prov-totale')||(num('prov-quota-v')+num('prov-quota-a'));
    var agNetto=num('prov-quota-agente-netto');
    var agLordo=num('prov-quota-agente');
    return {imm:val('prov-imm-ref'),descr:val('prov-descr'),imp:num('prov-importo'),
      vend:val('prov-venditore'),acq:val('prov-acquirente'),
      agente:($('prov-agente')&&$('prov-agente').selectedIndex>0)?$('prov-agente').options[$('prov-agente').selectedIndex].text:'',
      tot:tot,agLordo:agLordo,agNetto:agNetto,agenziaTrattiene:Math.max(0,tot-agNetto),
      manual:!!($('v232-prov-manual')&&$('v232-prov-manual').checked)};
  }
  function provSummary(d){
    return 'Riepilogo provvigione prima di salvare:\n'
      +'Immobile: '+(d.imm!==''?'collegato':'NESSUNO (manuale/non collegata)')+'\n'
      +'Descrizione: '+(d.descr||'—')+'\nImporto operazione: '+eur(d.imp)+'\n'
      +'Venditore: '+(d.vend||'—')+' · Acquirente: '+(d.acq||'—')+'\n'
      +'Agente: '+(d.agente||'NESSUNO')+'\n'
      +'Provvigione lorda totale: '+eur(d.tot)+'\n'
      +'Quota agente lorda: '+eur(d.agLordo)+' · netta: '+eur(d.agNetto)+'\n'
      +'Quanto trattiene l’agenzia (lordo − agente netto): '+eur(d.agenziaTrattiene)+'\n\nSalvare?';
  }
  function renderProv(){
    if(!visible($('modal-prov')))return;
    asterisks('modal-prov',['prov-descr','prov-importo']);
    var b=box('modal-prov','v232-prov-box');if(!b)return;
    var wasManual=!!($('v232-prov-manual')&&$('v232-prov-manual').checked);
    var d=provData();
    b.innerHTML='<h4>Controllo prima di salvare</h4>'
      +(d.imm!==''?'<span class="ok">Immobile collegato.</span>':'<span class="bad">Nessun immobile collegato:</span> selezionalo sopra oppure dichiara che è manuale.')
      +(d.agente?'':'<span class="meta warn">Nessun agente assegnato: al salvataggio ti chiederò conferma.</span>')
      +'<span class="meta">Provvigione <b>lorda totale</b> '+eur(d.tot)+' · agente lordo '+eur(d.agLordo)+' · agente <b>netto</b> '+eur(d.agNetto)
      +' · <b>agenzia trattiene</b> (lordo − agente netto) '+eur(d.agenziaTrattiene)+'. Il campo storico “quota agenzia” resta il lordo totale.</span>'
      +'<label class="chk"><input type="checkbox" id="v232-prov-manual" '+(wasManual?'checked':'')+'> <span>Provvigione <b>manuale / non collegata</b> a un immobile (scelta esplicita)</span></label>';
  }
  /* ── Fattura ── */
  function fattDup(numero){
    var list=(window.D&&D.fatture)||[];
    return list.filter(function(f){return f&&!f.eliminata&&String(f.numero||'').trim().toLowerCase()===String(numero||'').trim().toLowerCase();});
  }
  function fattData(){
    var numero=val('fatt-numero');
    return {numero:numero,data:val('fatt-data'),dest:val('fatt-dest-nome'),
      imm:val('fatt-imm-ref'),tot:num('fatt-tot-lordo')||num('fatt-tot-imponibile'),
      dup:numero?fattDup(numero).length:0,
      editing:/modifica/i.test(($('mt-fatt')||{}).textContent||''),
      manual:!!($('v232-fatt-manual')&&$('v232-fatt-manual').checked)};
  }
  function fattSummary(d){
    return 'Riepilogo fattura prima di salvare:\nNumero: '+(d.numero||'—')+' · Data: '+(d.data||'—')+'\n'
      +'Destinatario: '+(d.dest||'—')+'\nImmobile: '+(d.imm!==''?'collegato':'NESSUNO (manuale/non collegata)')+'\n'
      +'Totale: '+eur(d.tot)+'\n\nSalvare?';
  }
  function renderFatt(){
    if(!visible($('modal-fattura')))return;
    asterisks('modal-fattura',['fatt-numero','fatt-data','fatt-dest-nome']);
    var b=box('modal-fattura','v232-fatt-box');if(!b)return;
    var wasManual=!!($('v232-fatt-manual')&&$('v232-fatt-manual').checked);
    var d=fattData();
    var dupBad=d.dup>0&&(!d.editing||d.dup>1);
    b.innerHTML='<h4>Controllo prima di salvare</h4>'
      +(dupBad?'<span class="bad">Numero fattura già presente ('+esc(d.numero)+'): cambialo, il salvataggio verrà bloccato.</span>'
        :'<span class="ok">Numero fattura senza doppioni.</span>')
      +(d.imm!==''?'<span class="meta ok">Immobile collegato.</span>':'<span class="meta bad">Nessun immobile collegato:</span><span class="meta"> selezionalo oppure dichiara che è manuale.</span>')
      +'<span class="meta">Destinatario '+(d.dest?esc(d.dest):'<span class="warn">mancante</span>')+' · totale '+eur(d.tot)+'</span>'
      +'<label class="chk"><input type="checkbox" id="v232-fatt-manual" '+(wasManual?'checked':'')+'> <span>Fattura <b>manuale / non collegata</b> a un immobile (scelta esplicita)</span></label>';
  }
  /* ── Pratica: completezza ── */
  var PRAT_FIELDS=[['pim-acquirente','acquirente'],['pim-tel-a','telefono acquirente'],['pim-dprop','data proposta'],
    ['pim-importo-prop','importo proposta'],['pim-caparra','caparra'],['pim-scad-prop','scadenza proposta'],
    ['pim-esito-prop','esito proposta'],['pim-notaio','notaio'],['pim-drogito','data rogito']];
  function pratCompleteness(){
    var done=[],miss=[];
    PRAT_FIELDS.forEach(function(f){(val(f[0])?done:miss).push(f[1]);});
    return {pct:Math.round(done.length/PRAT_FIELDS.length*100),done:done,miss:miss};
  }
  function renderPrat(){
    if(!visible($('modal-pratica-imm')))return;
    asterisks('modal-pratica-imm',['pim-acquirente']);
    var b=box('modal-pratica-imm','v232-prat-box');if(!b)return;
    var c=pratCompleteness();
    b.innerHTML='<h4>Completezza pratica: '+c.pct+'%</h4><div class="bar"><i style="width:'+c.pct+'%"></i></div>'
      +(c.miss.length?'<span class="meta warn">Mancano: '+esc(c.miss.join(', '))+'.</span>'
        :'<span class="meta ok">Tutti i campi chiave compilati.</span>')
      +'<span class="meta">Immobile '+(val('pim-imm-descr')?esc(val('pim-imm-descr')):'—')+' · acquirente '+(val('pim-acquirente')?esc(val('pim-acquirente')):'—')
      +' · proposta '+eur(num('pim-importo-prop'))+' · esito '+(val('pim-esito-prop')||'—')+'</span>';
  }
  function pratPanel(){
    var sec=$('sec-pratiche');if(!sec)return;style();
    var list=((window.D&&D.pratiche)||[]).map(function(p,i){return {p:p,i:i};})
      .filter(function(x){return x.p&&!x.p.eliminata&&['chiusa','archiviata','annullata','conclusa'].indexOf(String(x.p.stato||'').toLowerCase())<0;});
    function comp(p){
      var checks=[['acquirente',p.acquirente],['telefono acquirente',p.telAcq||p.telefono],['data proposta',p.dprop||p.dataProp],
        ['importo proposta',p.importoProp||p.importo],['caparra',p.caparra],['scadenza proposta',p.scadProp],
        ['esito proposta',p.esitoProp],['notaio',p.notaio],['data rogito',p.drogito||p.dataRogito]];
      var miss=checks.filter(function(c){return !c[1];}).map(function(c){return c[0];});
      return {pct:Math.round((checks.length-miss.length)/checks.length*100),miss:miss};
    }
    var html='<h4>Completezza pratiche aperte</h4>'
      +(list.length?list.slice(0,15).map(function(x){var c=comp(x.p);
          return '<div style="padding:5px 0;border-top:1px solid var(--border)"><b>'+esc(x.p.acquirente||x.p.venditore||'Pratica')+'</b> · '+c.pct+'%'
            +'<span class="meta">'+(c.miss.length?'Mancano: '+esc(c.miss.join(', ')):'Completa nei campi chiave')+'</span></div>';}).join('')
        :'<span class="meta">Nessuna pratica aperta.</span>');
    var old=$('v232-pratiche');
    if(old){if(old.innerHTML!==html)old.innerHTML=html;return;}
    var div=document.createElement('div');div.id='v232-pratiche';div.className='v232';div.innerHTML=html;
    var anchor=$('v231-pratiche');
    if(anchor&&anchor.parentNode)anchor.parentNode.insertBefore(div,anchor.nextSibling);
    else sec.insertBefore(div,sec.firstChild);
  }
  function renderAll(){
    try{
      document.querySelectorAll('#sec-dashboard .v232,#sec-immobili .v232,#sec-clienti .v232,#sec-scheda-immobile .v232,#sec-scheda-cliente .v232')
        .forEach(function(el){el.remove();});
      renderProv();renderFatt();renderPrat();pratPanel();
    }catch(e){console.warn(LOG,e);}
  }
  /* ── Wrapper salvataggi ── */
  function wrap(){
    if(typeof window.saveProv==='function'&&!window.saveProv.__v232){
      var origProv=window.saveProv;
      window.saveProv=function(){
        renderProv();var d=provData();
        if(d.imm===''&&!d.manual){toast('Seleziona l’immobile o dichiara provvigione manuale/non collegata');var p=$('prov-imm-selected');if(p)p.scrollIntoView({behavior:'smooth',block:'center'});return;}
        if(!d.agente&&!window.confirm('Nessun agente assegnato a questa provvigione.\n\nSalvare comunque senza agente?'))return;
        if(!window.confirm(provSummary(d)))return;
        return origProv.apply(this,arguments);
      };window.saveProv.__v232=true;
    }
    if(typeof window.saveFattura==='function'&&!window.saveFattura.__v232){
      var origFatt=window.saveFattura;
      window.saveFattura=function(){
        renderFatt();var d=fattData();
        if(d.numero&&d.dup>0&&(!d.editing||d.dup>1)){toast('Numero fattura già presente: '+d.numero);var n=$('fatt-numero');if(n){n.focus();n.select&&n.select();}return;}
        if(d.imm===''&&!d.manual){toast('Seleziona l’immobile o dichiara fattura manuale/non collegata');var s=$('fatt-imm-ref');if(s)s.focus();return;}
        if(!window.confirm(fattSummary(d)))return;
        return origFatt.apply(this,arguments);
      };window.saveFattura.__v232=true;
    }
    if(typeof window.savePraticaImm==='function'&&!window.savePraticaImm.__v232){
      var origPrat=window.savePraticaImm;
      window.savePraticaImm=function(){
        renderPrat();var c=pratCompleteness();
        var msg='Riepilogo pratica prima di salvare:\nImmobile: '+(val('pim-imm-descr')||'—')
          +'\nAcquirente: '+(val('pim-acquirente')||'—')+'\nProposta: '+eur(num('pim-importo-prop'))
          +' · Esito: '+(val('pim-esito-prop')||'—')+'\nCompletezza campi chiave: '+c.pct+'%'
          +(c.miss.length?'\nMancano: '+c.miss.join(', '):'')+'\n\nSalvare?';
        if(!window.confirm(msg))return;
        return origPrat.apply(this,arguments);
      };window.savePraticaImm.__v232=true;
    }
  }
  var timer=null;
  function schedule(){if(timer)return;timer=setTimeout(function(){timer=null;wrap();renderAll();},160);}
  document.addEventListener('input',schedule,true);
  document.addEventListener('change',schedule,true);
  document.addEventListener('click',schedule,true);
  wrap();renderAll();
  var tries=0,iv=setInterval(function(){wrap();renderAll();if(++tries>=40)clearInterval(iv);},1500);
  console.info(LOG,'patch attiva v232');
})();

/* ═══ v233: OTP email registrazione visite — SOLO sezione Visite ═══ */
(function(){
  if(window.__v233OtpPatch) return; window.__v233OtpPatch=true;
  var state={visitId:'',email:'',worker:'',link:'',requestId:'',status:'',evidence:null,msg:'',busy:false};
  function $(id){return document.getElementById(id);}
  function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  function toast(m){if(typeof window.showToast==='function')window.showToast(m,'','#B45309');else alert(m);}
  function visits(){return ((window.D&&D.visite)||[]).filter(function(v){return v&&v.id;})
    .slice().sort(function(a,b){return String(b.data||'').localeCompare(String(a.data||''));}).slice(0,80);}
  function visit(){return visits().filter(function(v){return String(v.id)===String(state.visitId);})[0]||visits()[0]||null;}
  function emailFor(v){
    if(!v)return '';
    if(v.email)return v.email;
    var c=null;
    if(v.cliUuid)c=((window.D&&D.clienti)||[]).filter(function(x){return x&&x.uuid===v.cliUuid;})[0];
    if(!c&&v.cliRef!==''&&v.cliRef!=null)c=(window.D&&D.clienti||[])[parseInt(v.cliRef)];
    return (c&&c.email)||'';
  }
  function workerDefault(){
    if(state.worker)return state.worker;
    try{var saved=localStorage.getItem('v233_otp_worker');if(saved)return saved;}catch(e){}
    try{var cfg=JSON.parse(localStorage.getItem('_emailSitoConfig_v1')||'{}');if(cfg.cf_url)return String(cfg.cf_url).replace(/\/+$/,'');}catch(e){}
    return 'https://fetch-site-emails.immobiliare-agropoli.workers.dev';
  }
  function style(){
    if($('v233-style'))return;var st=document.createElement('style');st.id='v233-style';
    st.textContent='.v233{font-family:inherit;margin:0 0 10px;padding:11px;border:1px solid var(--border);border-radius:12px;background:var(--bg2);color:var(--text);font-size:.86rem;line-height:1.4}'
      +'.v233 h3{margin:0;font-size:.98rem}.v233 .sub{color:var(--text3);font-size:.78rem;margin:2px 0 8px}'
      +'.v233-tools{display:flex;gap:7px;flex-wrap:wrap;align-items:center}.v233-tools select,.v233-tools input{min-height:34px;padding:6px 8px;border:1px solid var(--border);border-radius:8px;background:var(--bg);color:var(--text);font:inherit;max-width:100%}'
      +'.v233 .grow{flex:1 1 230px}.v233 .msg{margin-top:8px;font-weight:650}.v233 .ok{color:#15803D}.v233 .warn{color:#B45309}'
      +'.v233-link{display:flex;gap:12px;flex-wrap:wrap;align-items:flex-start;margin-top:10px}.v233-link input{flex:1 1 320px;min-height:34px;padding:6px 8px;border:1px solid var(--border);border-radius:8px;background:var(--bg);color:var(--text)}'
      +'#v233-qr{background:#fff;padding:8px;border-radius:10px;border:1px solid var(--border)}'
      +'@media(max-width:640px){.v233-tools>*{flex:1 1 100%}}';
    document.head.appendChild(st);
  }
  function statusLabel(v){
    var o=(v&&v.otpVisita)||{};
    if(state.requestId&&v&&String(v.id)===String(state.visitId)&&state.status)return state.status;
    return o.status||'non richiesta';
  }
  function render(){
    var sec=$('sec-visite');if(!sec)return;style();
    document.querySelectorAll('#sec-dashboard .v233,#sec-immobili .v233,#sec-clienti .v233,#sec-scheda-immobile .v233,#sec-scheda-cliente .v233')
      .forEach(function(el){el.remove();});
    var list=visits(),v=visit();
    if(v&&!state.visitId)state.visitId=String(v.id);
    if(v&&state.emailVisitId!==String(v.id)){state.email=emailFor(v);state.emailVisitId=String(v.id);}
    var html='<h3>Conferma visita con OTP email</h3><div class="sub">Link/QR per il cliente: dichiarazione, privacy e codice monouso via email. Firma elettronica semplice con registro prove; non è FEA.</div>'
      +(list.length?'<div class="v233-tools"><select class="grow" aria-label="Visita da confermare" onchange="__v233OtpVisit(this.value)">'
        +list.map(function(x){return '<option value="'+esc(x.id)+'"'+(String(x.id)===String(state.visitId)?' selected':'')+'>'
          +esc((x.data||'')+' '+(x.ora||'')+' · '+(x.cliente||'Cliente')+' · '+(x.immTitolo||x.ref||'Immobile'))+'</option>';}).join('')
        +'</select><input class="grow" type="email" aria-label="Email cliente" placeholder="Email cliente" value="'+esc(state.email)+'" oninput="__v233OtpField(\'email\',this.value)">'
        +'<input class="grow" type="url" aria-label="URL Worker OTP" placeholder="URL Worker OTP" value="'+esc(workerDefault())+'" oninput="__v233OtpField(\'worker\',this.value)">'
        +'<button class="btn btn-primary btn-sm" '+(state.busy?'disabled':'')+' onclick="__v233OtpCreate()">Crea link OTP</button>'
        +'<button class="btn btn-outline btn-sm" '+(state.busy?'disabled':'')+' onclick="__v233OtpStatus()">Aggiorna stato</button>'
        +(state.evidence?'<button class="btn btn-outline btn-sm" onclick="__v233OtpPrint()">Stampa / PDF prove</button>':'')
        +'</div><div class="msg">Stato: <span class="'+(statusLabel(v)==='confirmed'?'ok':'warn')+'">'+esc(statusLabel(v))+'</span>'
        +(v&&v.otpVisita&&v.otpVisita.confirmedAt?' · confermata '+esc(new Date(v.otpVisita.confirmedAt).toLocaleString('it-IT')):'')+'</div>'
        :( '<div>Nessuna visita registrata: crea prima la visita, poi genera il link OTP.</div>'))
      +(state.msg?'<div class="msg">'+esc(state.msg)+'</div>':'')
      +(state.link?'<div class="v233-link"><div id="v233-qr" aria-label="QR conferma visita"></div><input readonly value="'+esc(state.link)+'" aria-label="Link conferma visita">'
        +'<button class="btn btn-outline btn-sm" onclick="__v233OtpCopy()">Copia link</button></div>':'');
    var old=$('v233-otp-visite');
    if(old){if(old.innerHTML!==html){old.innerHTML=html;drawQr();}return;}
    var div=document.createElement('div');div.id='v233-otp-visite';div.className='v233';div.innerHTML=html;
    var anchor=$('ae-vis-host');
    if(anchor&&anchor.parentNode)anchor.parentNode.insertBefore(div,anchor);
    else sec.insertBefore(div,sec.firstChild);
    drawQr();
  }
  function drawQr(){
    var el=$('v233-qr');if(!el||!state.link||typeof QRCode==='undefined')return;
    el.innerHTML='';try{new QRCode(el,{text:state.link,width:150,height:150,correctLevel:QRCode.CorrectLevel.M});}catch(e){}
  }
  async function api(payload,auth){
    var worker=workerDefault().replace(/\/+$/,'');
    try{localStorage.setItem('v233_otp_worker',worker);}catch(e){}
    var headers={'Content-Type':'application/json'};
    if(auth){
      var user=window.firebase&&firebase.auth&&firebase.auth().currentUser;
      if(!user)throw new Error('Utente Firebase non collegato: rientra nel gestionale');
      headers.Authorization='Bearer '+(await user.getIdToken());
    }
    var r=await fetch(worker+'/otp-visita',{method:'POST',headers:headers,body:JSON.stringify(payload)});
    var d=await r.json().catch(function(){return{};});
    if(!r.ok||!d.ok)throw new Error(d.error||('Worker OTP HTTP '+r.status));
    return d;
  }
  window.__v233OtpVisit=function(id){state.visitId=id;state.link='';state.requestId='';state.status='';state.evidence=null;state.msg='';var v=visit();state.email=emailFor(v);state.emailVisitId=id;render();};
  window.__v233OtpField=function(k,v){state[k]=v;};
  window.__v233OtpCopy=function(){
    if(navigator.clipboard)navigator.clipboard.writeText(state.link).then(function(){toast('Link OTP copiato');});
    else prompt('Copia il link OTP',state.link);
  };
  window.__v233OtpCreate=async function(){
    var v=visit();if(!v)return;
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(state.email||'')){toast('Inserisci un’email cliente valida');return;}
    state.busy=true;state.msg='Creazione richiesta sicura…';render();
    try{
      var d=await api({action:'create',visitaId:String(v.id),cliente:v.cliente||'',email:state.email,
        immobile:v.immTitolo||v.ref||'Immobile',dataVisita:v.data||'',oraVisita:v.ora||'',agente:v.agente||''},true);
      state.requestId=d.id;state.status=d.record.status;
      var base=location.origin+location.pathname.replace(/[^/]*$/,'')+'visita-otp.html';
      state.link=base+'#id='+encodeURIComponent(d.id)+'&t='+encodeURIComponent(d.token)+'&w='+encodeURIComponent(workerDefault());
      v.otpVisita={requestId:d.id,status:d.record.status,email:state.email,createdAt:d.record.createdAt,
        declarationHash:d.record.declarationHash};
      if(typeof window.saveD==='function')saveD();
      state.msg='Link pronto: mostralo come QR o copialo al cliente. Il codice arriverà solo alla sua email.';
    }catch(e){state.msg='Non attivo: '+e.message;}
    state.busy=false;render();
  };
  window.__v233OtpStatus=async function(){
    var v=visit();if(!v)return;
    var id=state.requestId||(v.otpVisita&&v.otpVisita.requestId);
    if(!id){toast('Crea prima il link OTP per questa visita');return;}
    state.busy=true;state.msg='Controllo stato…';render();
    try{
      var d=await api({action:'status-agent',id:id},true),r=d.record;
      state.requestId=id;state.status=r.status;state.evidence=r;
      v.otpVisita=Object.assign({},v.otpVisita||{},{requestId:id,status:r.status,email:r.email,
        confirmedAt:r.confirmedAt,evidenceHash:r.evidenceHash,declarationHash:r.declarationHash,events:r.events});
      if(typeof window.saveD==='function')saveD();
      state.msg=r.status==='confirmed'?'Conferma OTP registrata e salvata nella visita.':'Stato aggiornato: '+r.status;
    }catch(e){state.msg='Controllo non riuscito: '+e.message;}
    state.busy=false;render();
  };
  window.__v233OtpPrint=function(){
    var r=state.evidence,v=visit();if(!r||!v)return;
    var w=window.open('','_blank');if(!w){toast('Consenti le finestre popup per stampare');return;}
    w.document.write('<!doctype html><html lang="it"><head><meta charset="utf-8"><title>Registro prove visita OTP</title>'+
      '<style>body{font-family:Arial,sans-serif;margin:40px;line-height:1.55;color:#17202a}h1{font-size:20px}.box{border:1px solid #cbd5e1;border-radius:10px;padding:16px}small{color:#64748b;word-break:break-all}</style></head><body>'+
      '<h1>Registro prove — conferma visita OTP email</h1><div class="box"><b>'+esc(r.cliente)+'</b><br>'+esc(r.immobile)+
      '<br>Data visita: '+esc(r.dataVisita)+(r.oraVisita?' ore '+esc(r.oraVisita):'')+'<br>Email verificata: '+esc(r.email||r.emailMasked)+
      '<br>Stato: '+esc(r.status)+'<br>Confermata: '+esc(r.confirmedAt?new Date(r.confirmedAt).toLocaleString('it-IT'):'—')+
      '<p>'+esc(r.dichiarazione)+'</p><small>Hash dichiarazione: '+esc(r.declarationHash)+'<br>Hash registro prove: '+esc(r.evidenceHash||'—')+
      '<br>Eventi: '+esc(JSON.stringify(r.events||[]))+'</small></div><script>window.onload=function(){window.print()}<\/script></body></html>');
    w.document.close();
  };
  var timer=null;
  function schedule(){if(timer)return;timer=setTimeout(function(){timer=null;render();},180);}
  document.addEventListener('click',schedule,true);
  render();var tries=0,iv=setInterval(function(){render();if(++tries>=40)clearInterval(iv);},1500);
  console.info('[v233] OTP visite attivo solo in #sec-visite');
})();

/* ═══ v234: Centrale Opportunità — coda unica chi chiamare oggi ═══
   Sezione separata #sec-opportunita, voce sidebar in "Oggi" + accesso da
   Richieste/Lead Web. NON tocca Dashboard, Immobili, Clienti (guardia DOM).
   Nessun invio automatico: Chiama/WhatsApp/Copia/Fissa visita solo su click.
   Fatta/Rimanda sono solo locali (localStorage), nessun dato reale modificato. */
(function(){
  if(window.__v234Patch) return; window.__v234Patch=true;
  var LOG='[v234]';
  var ui={mode:'oggi',type:'tutti',q:''};
  var registry={}, undoStack=[];
  function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
  function Dd(){return window.D||{};}
  function arr(k){var v=Dd()[k];return Array.isArray(v)?v:[];}
  function norm(s){return String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();}
  function digits(t){return String(t||'').replace(/\D/g,'');}
  function d10(x){if(!x)return '';var s=String(x).slice(0,10);return /^\d{4}-\d{2}-\d{2}$/.test(s)?s:'';}
  function oggi(){var d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
  function plusDays(n){var d=new Date();d.setDate(d.getDate()+n);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
  function giorni(a){var s=d10(a);if(!s)return null;return Math.round((Date.parse(s)-Date.parse(oggi()))/86400000);}
  function fmtD(s){s=d10(s);return s?s.slice(8,10)+'/'+s.slice(5,7)+'/'+s.slice(0,4):'—';}
  function eur(n){n=Number(n)||0;return n?'€ '+n.toLocaleString('it-IT',{maximumFractionDigits:0}):'';}
  function toast(m,c){try{window.showToast&&window.showToast(m,'',c||'#15803D');}catch(e){}}
  function copyText(t){if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(t).then(function(){toast('Testo copiato');});else window.prompt('Copia il messaggio',t);}
  function waNum(t){var n=digits(t);if(n.length===10)n='39'+n;return n;}
  function hidden(){try{return JSON.parse(localStorage.getItem('v234_opportunita_hidden')||'{}');}catch(e){return {};}}
  function saveHidden(h){try{localStorage.setItem('v234_opportunita_hidden',JSON.stringify(h));}catch(e){}}
  function clamp(n){return Math.max(0,Math.min(100,Math.round(n)));}
  function firstName(n){return String(n||'').trim().split(/\s+/)[0]||'';}
  function immLabel(im){if(!im)return '';return [(im.ref?'Ref.'+im.ref:''),im.tipo,im.comune,im.zona,eur(im.prezzo)].filter(Boolean).join(' · ');}
  function immAttivi(){
    return arr('immobili').map(function(im,i){return {im:im,i:i};}).filter(function(x){
      var im=x.im;if(!im||im.eliminata)return false;
      var st='';try{st=window.statoImmobileEff?String(window.statoImmobileEff(im,x.i)).toLowerCase():String(im.stato||'').toLowerCase();}catch(e){st=String(im.stato||'').toLowerCase();}
      return st==='attivo'||st==='proposta';
    });
  }
  function scoreMatch(r,im){
    var score=0,plus=[],minus=[],prezzo=Number(im.prezzo)||0;
    function add(p,label){score+=p;if(p>0)plus.push(label+' +'+p);else minus.push(label+' '+p);}
    if(r.comune){if(norm(im.comune)===norm(r.comune))add(30,'comune');else add(-25,'comune diverso');}
    if(r.zone){var z=norm(r.zone).split(' ')[0];if(z&&norm((im.zona||'')+' '+(im.indirizzo||'')).indexOf(z)>=0)add(18,'zona');else add(-8,'zona da verificare');}
    if(r.tipo){var t=norm(r.tipo).split(' ')[0];if(t&&norm(im.tipo).indexOf(t)>=0)add(18,'tipo');else add(-10,'tipo diverso');}
    if(prezzo&&r.bmax){if(prezzo<=Number(r.bmax))add(20,'nel budget');else if(prezzo<=Number(r.bmax)*1.1)add(8,'budget +10%');else add(-20,'sopra budget');}
    var mq=Number(im.mq||im.superficie)||0;
    if(r.mq){if(mq>=Number(r.mq))add(8,'mq sufficienti');else if(mq)add(-10,'mq sotto richiesta');}
    var cam=Number(im.camere||im.locali)||0;
    if(r.cam){if(cam>=Number(r.cam))add(6,'camere/locali');else if(cam)add(-8,'camere/locali insufficienti');}
    return {im:im,score:clamp(score),plus:plus,minus:minus};
  }
  function bestMatch(r){
    var ms=immAttivi().map(function(x){var m=scoreMatch(r,x.im);m.i=x.i;return m;}).filter(function(m){return m.score>0;}).sort(function(a,b){return b.score-a.score;});
    return ms[0]||null;
  }
  function findImm(ref,titolo){
    var list=arr('immobili');
    for(var i=0;i<list.length;i++){var im=list[i];if(!im)continue;
      if(ref&&(String(im.ref||'')===String(ref)||String(im.uuid||'')===String(ref)||String(im.id||'')===String(ref)))return {im:im,i:i};}
    if(titolo){var t=norm(titolo);
      for(var j=0;j<list.length;j++){var x=list[j];if(x&&t&&norm([x.tipo,x.comune,x.zona,x.indirizzo,x.ref].join(' ')).indexOf(t.split(' ').slice(0,3).join(' '))>=0)return {im:x,i:j};}}
    return null;
  }
  function items(){
    var out=[],hid=hidden(),og=oggi();
    function push(o){
      o.id=o.type+'|'+String(o.key||o.name).replace(/[^A-Za-z0-9_-]/g,'')+'|'+(o.date||'');
      if(hid[o.id]&&hid[o.id]>og)return;
      o.score=clamp(o.score);out.push(o);
    }
    /* Lead web aperti: freschezza + contatto + immobile */
    arr('leadsWeb').forEach(function(l,i){
      if(!l||l.eliminato||l.archiviato||l.convertedTo)return;
      if(['convertito','chiuso','scartato'].indexOf(norm(l.stato))>=0)return;
      var t=Date.parse(l.updatedAt||l.data||l.createdAt||''),ageH=isNaN(t)?999:Math.max(0,(Date.now()-t)/36e5);
      var tel=l.tel||l.telefono||'',immTxt=l.immobile_titolo||l.immobile||'';
      var val=l.valutazione||null,isVal=!!val||norm(l.tipo)==='valutazione'||/valuta/.test(norm(l.fonte+' '+l.pagina_origine));
      if(isVal&&val)immTxt=[val.tipo,val.comune,val.zona,val.mq?val.mq+' m²':'',val.stimaMin&&val.stimaMax?'stima '+eur(val.stimaMin)+'–'+eur(val.stimaMax):''].filter(Boolean).join(' · ');
      var found=isVal?null:findImm(l.immRef||l.ref,immTxt);
      var score=45,plus=['lead aperto +45'],minus=[];
      if(isVal){score+=10;plus.push('proprietario da valutazione +10');
        if(val&&val.quandoCodice==='subito'){score+=18;plus.push('vuole vendere subito +18');}
        else if(val&&val.quandoCodice==='3-6'){score+=10;plus.push('vendita entro 3–6 mesi +10');}
        else if(val&&val.quandoCodice==='valuto'){score-=5;minus.push('sta solo valutando -5');}
        if(val&&val.stimaMedia){score+=5;plus.push('stima presente +5');}
        if(l.email){score+=3;plus.push('email presente +3');}
        if(l.consensoServizio&&l.consensoServizio.stato==='si'){score+=5;plus.push('consenso ricontatto +5');}}
      if(ageH<=4){score+=25;plus.push('entro SLA 4h +25');}
      else if(ageH<=24){score+=15;plus.push('ultime 24h +15');}
      else if(ageH>72){score-=10;minus.push('fermo da oltre 3 giorni -10');}
      if(tel){score+=15;plus.push('telefono presente +15');}else{score-=15;minus.push('senza telefono -15');}
      if(immTxt||found){score+=10;plus.push('immobile collegato +10');}
      if(norm(l.stato)==='nuovo'||!l.stato){score+=5;plus.push('da lavorare +5');}
      var nome=l.nome||l.cliente||l.email||'Lead web';
      push({type:'Lead',key:l.id||l.uuid||i,name:nome,tel:tel,date:d10(l.data||l.createdAt),due:ageH<=24?og:d10(l.data||l.createdAt),
        why:(isVal?'Valutazione landing da richiamare'+(val&&val.quando?' · '+val.quando:''):'Lead web da lavorare')+(l.fonte?' · '+l.fonte:'')+(ageH<999?' · arrivato da '+(ageH<1?'<1h':Math.round(ageH)+'h'):''),
        imm:found?immLabel(found.im):immTxt,immIdx:found?found.i:null,score:score,plus:plus,minus:minus,
        text:isVal?('Buongiorno'+(firstName(nome)?' '+firstName(nome):'')+', sono Vincenzo Carnicelli di Frimm Capital Casa Paestum. Ho visto la sua valutazione'+(immTxt?' ('+immTxt+')':'')+' e la richiamo volentieri per commentarla insieme e prepararle il report completo, senza impegno. Quando le è più comodo? Grazie.')
          :('Buongiorno'+(firstName(nome)?' '+firstName(nome):'')+', sono Vincenzo Carnicelli di Frimm Capital Casa Paestum. Ho ricevuto la sua richiesta'+(immTxt?' per '+immTxt:'')+'. La richiamo volentieri per darle tutte le informazioni: quando le è più comodo essere ricontattato? Grazie.')});
    });
    /* Richieste aperte con miglior match */
    arr('richieste').forEach(function(r,i){
      if(!r||r.eliminata||r.archiviata||r.archiviato)return;
      if(['chiusa','archiviata','annullata','vendita','conclusa'].indexOf(norm(r.stato))>=0)return;
      var m=bestMatch(r),tel=r.tel||r.telefono||'';
      var due=d10(r.prossimaAzioneData||r.followup||r.dataFollowup||r.prossimoContatto);
      var last=d10(r.ultimoContatto||r.dataUltimoContatto||r.data),lastG=last?giorni(last):null;
      var score=m?Math.round(m.score*0.75):25,plus=m?['match '+m.score+'/100']:['richiesta aperta'],minus=m?m.minus.slice(0,3):['nessun match in portafoglio'];
      if(m)plus=plus.concat(m.plus.slice(0,3));
      if(due&&due<=og){score+=15;plus.push('follow-up dovuto +15');}
      else if(!due){score+=5;plus.push('senza prossima azione +5');}
      if(lastG!==null&&lastG<=-14){score+=8;plus.push('non sentito da '+Math.abs(lastG)+'g +8');}
      if(tel)score+=5;else{score-=10;minus.push('senza telefono -10');}
      if(norm(r.urg).indexOf('alta')>=0||norm(r.priorita).indexOf('alta')>=0){score+=10;plus.push('urgenza alta +10');}
      var nome=r.nome||r.cliente||'Richiesta';
      var immTxt=m?immLabel(m.im):'';
      push({type:'Richiesta',key:r.uuid||r.id||i,name:nome,tel:tel,date:due||last,due:due||((m&&m.score>=70)?og:''),
        why:([r.tipo,r.comune,r.zone].filter(Boolean).join(' · ')||'Richiesta aperta')+(r.bmax?' · budget '+eur(r.bmax):'')+(due?' · follow-up '+fmtD(due):' · senza prossima azione'),
        imm:immTxt,immIdx:m?m.i:null,score:score,plus:plus,minus:minus,
        text:'Buongiorno'+(firstName(nome)?' '+firstName(nome):'')+', sono Vincenzo Carnicelli di Frimm Capital Casa Paestum. '+(m?'In base alla sua richiesta ho selezionato questa opportunità: '+immTxt+'. Vuole che le invii i dettagli o fissiamo una visita? Quando le è più comodo?':'La ricontatto per la sua richiesta: sta ancora cercando '+(r.tipo||'casa')+(r.comune?' a '+r.comune:'')+'? Così le propongo solo soluzioni adatte. Grazie.')});
    });
    /* Visite: oggi, follow-up dovuti, recenti senza esito o con interesse alto */
    arr('visite').forEach(function(v,i){
      if(!v||v.eliminata)return;
      var d=d10(v.data),fu=d10(v.followup||v.dataFollowup||(v.esitoStrutturato&&v.esitoStrutturato.followupData));
      var es=v.esitoStrutturato||{},interesse=Number(es.interesse)||0;
      var recente=d&&giorni(d)>=-14&&giorni(d)<=0;
      if(!(d===og||(fu&&fu<=og)||(recente&&(!v.esito||interesse>=4))))return;
      var tel=v.tel||v.telefono||'',found=findImm(v.immRef||v.ref,v.immTitolo);
      var score=50,plus=[],minus=[];
      if(d===og){score+=30;plus.push('visita oggi +30');}
      if(fu&&fu<=og){score+=25;plus.push('follow-up dovuto +25');}
      if(interesse>=4){score+=15;plus.push('interesse '+interesse+'/5 +15');}
      else if(interesse&&interesse<=2){score-=10;minus.push('interesse basso '+interesse+'/5 -10');}
      if(recente&&!v.esito){score+=8;plus.push('esito da registrare +8');}
      if(tel)score+=5;else{score-=10;minus.push('senza telefono -10');}
      var nome=v.cliente||'Cliente visita',immTxt=v.immTitolo||(found?immLabel(found.im):'');
      push({type:'Visita',key:v.uuid||v.id||i,name:nome,tel:tel,date:fu||d,due:(d===og||(fu&&fu<=og))?og:(fu||d),
        why:(d===og?'Visita oggi'+(v.ora?' alle '+v.ora:''):(fu&&fu<=og?'Follow-up visita dovuto '+fmtD(fu):'Visita recente '+fmtD(d)))+(v.esito?' · esito '+v.esito:' · esito da registrare'),
        imm:immTxt,immIdx:found?found.i:null,score:score,plus:plus,minus:minus,
        text:'Buongiorno'+(firstName(nome)?' '+firstName(nome):'')+', sono Vincenzo Carnicelli di Frimm Capital Casa Paestum. '+(d===og?'Le confermo la visita di oggi'+(v.ora?' alle '+v.ora:'')+(immTxt?' per '+immTxt:'')+'. A più tardi, grazie.':'La ricontatto dopo la visita'+(immTxt?' di '+immTxt:'')+': che impressione le ha fatto? Se vuole, valutiamo insieme i prossimi passi. Grazie.')});
    });
    /* Pratiche aperte: scadenze e prossima azione */
    arr('pratiche').forEach(function(p,i){
      if(!p||p.eliminata||p.archiviato)return;
      if(['chiusa','archiviata','annullata','conclusa'].indexOf(norm(p.stato))>=0)return;
      var dates=[['Scadenza proposta',p.scadProp],['Compromesso',p.dcompromesso||p.dataPreliminare],['Rogito',p.drogito||p.dataRogito],['Prossima azione',p.prossimaAzioneData||p.dataFollowup||p.followup]]
        .map(function(x){return {label:x[0],date:d10(x[1]),days:giorni(x[1])};}).filter(function(x){return x.date;}).sort(function(a,b){return a.days-b.days;});
      var next=dates[0]||null;
      if(next&&next.days>60)return;
      var azione=p.prossimaAzione||'';
      if(!azione){
        if(norm(p.stato)==='proposta'&&norm(p.esitoProp)!=='accettata')azione='Verificare accettazione proposta';
        else if(!d10(p.drogito||p.dataRogito))azione='Fissare data rogito';
        else if(!p.notaio)azione='Indicare/confermare notaio';
        else azione='Aggiornare prossima azione';
      }
      var tel=p.telAcq||p.telefono||p.telVend||'';
      var score=55,plus=['pratica aperta +55'],minus=[];
      if(next&&next.days<0){score+=35;plus.push('scaduta da '+Math.abs(next.days)+'g +35');}
      else if(next&&next.days===0){score+=32;plus.push('scade oggi +32');}
      else if(next&&next.days<=7){score+=22;plus.push('entro 7 giorni +22');}
      else if(next&&next.days<=30){score+=10;plus.push('entro 30 giorni +10');}
      else if(!next){score+=5;minus.push('senza data chiave');}
      if(norm(p.esitoProp)==='accettata'){score+=8;plus.push('proposta accettata +8');}
      if(!tel){score-=8;minus.push('senza telefono -8');}
      var nome=p.acquirente||p.venditore||p.descr||p.nome||'Pratica';
      var found=findImm(p.immRef||p.ref,p.descr||p.immobile);
      push({type:'Pratica',key:p.uuid||p.id||i,name:nome,tel:tel,date:next?next.date:'',due:next&&next.days<=7?og:(next?next.date:''),
        why:(next?next.label+' '+fmtD(next.date):'Nessuna data chiave')+' · '+azione+(p.stato?' · '+p.stato:''),
        imm:found?immLabel(found.im):(p.descr||''),immIdx:found?found.i:null,score:score,plus:plus,minus:minus,
        text:'Buongiorno'+(firstName(nome)?' '+firstName(nome):'')+', sono Vincenzo Carnicelli di Frimm Capital Casa Paestum. La aggiorno sulla pratica: il prossimo passo è '+azione.toLowerCase()+'. Possiamo sentirci per definirlo? Grazie.'});
    });
    /* Incarichi in scadenza / proprietari fermi */
    var visite=arr('visite');
    immAttivi().forEach(function(x){
      var im=x.im,fine=d10(im.incFine),fineG=fine?giorni(fine):null;
      var inizio=d10(im.incInizio||im.dataIns),eta=inizio?Math.abs(giorni(inizio)):null;
      var ultimaVisita='';
      visite.forEach(function(v){if(!v)return;
        var match=(im.ref&&String(v.immRef||'')===String(im.ref))||(im.uuid&&String(v.immRef||'')===String(im.uuid));
        if(match&&d10(v.data)>ultimaVisita)ultimaVisita=d10(v.data);});
      var fermoG=ultimaVisita?Math.abs(giorni(ultimaVisita)):eta;
      var scadenza=fineG!==null&&fineG<=60;
      var fermo=eta!==null&&eta>=60&&(fermoG===null||fermoG>=45);
      if(!scadenza&&!fermo)return;
      var tel=im.telefono||'',nome=im.proprietario||'Proprietario';
      var score=45,plus=[],minus=[];
      if(fineG!==null&&fineG<0){score+=35;plus.push('incarico scaduto +35');}
      else if(fineG!==null&&fineG<=14){score+=28;plus.push('scade entro 14g +28');}
      else if(fineG!==null&&fineG<=30){score+=18;plus.push('scade entro 30g +18');}
      else if(fineG!==null&&fineG<=60){score+=8;plus.push('scade entro 60g +8');}
      if(fermo){score+=15;plus.push('proprietario fermo '+(fermoG?fermoG+'g':'')+' +15');}
      if(fine&&fine.slice(5)==='12-31'){score-=8;minus.push('31/12 possibile data default -8');}
      if(tel)score+=5;else{score-=12;minus.push('senza telefono proprietario -12');}
      push({type:'Incarico',key:im.uuid||im.ref||x.i,name:nome,tel:tel,date:fine,due:fineG!==null&&fineG<=14?og:(fine||''),
        why:(scadenza?(fineG<0?'Incarico scaduto ':'Incarico in scadenza ')+fmtD(fine):'Proprietario da aggiornare')+(eta!==null?' · in gestione da '+eta+'g':'')+(ultimaVisita?' · ultima visita '+fmtD(ultimaVisita):' · nessuna visita collegata'),
        imm:immLabel(im),immIdx:x.i,score:score,plus:plus,minus:minus,
        text:'Buongiorno'+(firstName(nome)?' '+firstName(nome):'')+', sono Vincenzo Carnicelli di Frimm Capital Casa Paestum. '+(scadenza?'Il suo incarico per '+(immLabel(im)||'l’immobile')+' '+(fineG<0?'è scaduto il ':'scade il ')+fmtD(fine)+'. Possiamo sentirci per il rinnovo e rivedere insieme prezzo e strategia?':'La aggiorno sul suo immobile '+(immLabel(im)||'')+': possiamo sentirci per fare il punto su visite, richieste e strategia?')+' Grazie.'});
    });
    out.sort(function(a,b){return b.score-a.score||String(a.due||'9999').localeCompare(String(b.due||'9999'));});
    return out;
  }
  function style(){
    if(document.getElementById('v234-style'))return;
    var st=document.createElement('style');st.id='v234-style';
    st.textContent=[
      '.v234{font-family:inherit;padding:11px;border:1px solid var(--border);border-radius:12px;background:var(--bg2);color:var(--text);font-size:.86rem}',
      '.v234 h2{margin:0;font-size:1.05rem}.v234 .sub{color:var(--text3);font-size:.79rem;margin:2px 0 8px;line-height:1.35}',
      '.v234-tools{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:7px 0}',
      '.v234-tools input,.v234-tools select{min-height:34px;padding:6px 8px;border:1px solid var(--border);border-radius:8px;background:var(--bg);color:var(--text);font:inherit;font-size:.84rem;max-width:100%}',
      '.v234-tools input{flex:1 1 190px}.v234-kpis{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0}',
      '.v234-kpi{border:1px solid var(--border);border-radius:999px;padding:2px 9px;background:var(--bg);font-size:.76rem;font-weight:700}',
      '.v234-row{display:flex;gap:7px;align-items:flex-start;flex-wrap:wrap;padding:8px 0;border-top:1px solid var(--border)}',
      '.v234-row .main{flex:1;min-width:220px;line-height:1.32}.v234 .meta{display:block;color:var(--text3);font-size:.77rem;line-height:1.35}',
      '.v234-score{font-weight:900;border:1px solid var(--border);border-radius:999px;padding:2px 8px;background:var(--bg);white-space:nowrap}',
      '.v234-badge{font-size:.7rem;font-weight:800;border:1px solid var(--border);border-radius:999px;padding:1px 7px;background:var(--bg);white-space:nowrap}',
      '.v234 .bad{color:#B91C1C}.v234 .warn{color:#B45309}.v234 .ok{color:#15803D}',
      '.v234-empty{border:1px dashed var(--border);border-radius:8px;padding:10px;color:var(--text3);background:var(--bg)}',
      '.v234-access{margin:0 0 8px}.v234-access button{width:100%}',
      '@media(max-width:640px){.v234{padding:9px}.v234-row .main{min-width:160px}.v234-tools>*{flex:1 1 auto}}'
    ].join('');
    document.head.appendChild(st);
  }
  function ensureSection(){
    var sec=document.getElementById('sec-opportunita');
    if(!sec){
      sec=document.createElement('div');sec.className='section';sec.id='sec-opportunita';
      var main=document.querySelector('.main')||document.body;main.appendChild(sec);
    }
    return sec;
  }
  function ensureNav(){
    style();ensureSection();
    var children=document.querySelector('[data-sb-children="oggi"]');
    if(children&&!document.getElementById('v234-nav')){
      var a=document.createElement('a');a.className='sb-item';a.id='v234-nav';a.setAttribute('data-go','richieste');
      a.href='#';a.title='Centrale Opportunità: chi chiamare oggi e perché';
      a.innerHTML='Opportunità<span class="sb-badge is-danger empty" id="v234-badge">0</span>';
      a.addEventListener('click',function(e){e.preventDefault();window.__v234Open();});
      var dash=children.querySelector('[data-go="dashboard"]');
      if(dash&&dash.nextSibling)children.insertBefore(a,dash.nextSibling);else children.insertBefore(a,children.firstChild);
    }
    ['sec-richieste','sec-lead-web'].forEach(function(id){
      var sec=document.getElementById(id);if(!sec||document.getElementById('v234-access-'+id))return;
      var div=document.createElement('div');div.id='v234-access-'+id;div.className='v234-access';
      div.innerHTML='<button class="btn btn-primary btn-sm" onclick="__v234Open()">Apri Centrale Opportunità · chi chiamare oggi</button>';
      sec.insertBefore(div,sec.firstChild);
    });
    document.querySelectorAll('#sec-dashboard .v234,#sec-immobili .v234,#sec-clienti .v234,#sec-scheda-immobile .v234,#sec-scheda-cliente .v234')
      .forEach(function(el){el.remove();});
  }
  function render(){
    ensureNav();
    var sec=ensureSection(),all=items();registry={};
    all.forEach(function(o){registry[o.id]=o;});
    var og=oggi();
    var alta=all.filter(function(o){return o.score>=70;}).length;
    var badge=document.getElementById('v234-badge');
    if(badge){badge.textContent=alta;badge.classList.toggle('empty',!alta);}
    var list=all.filter(function(o){
      if(ui.mode==='oggi'&&!(o.due&&o.due<=og))return false;
      if(ui.mode==='alta'&&o.score<70)return false;
      if(ui.type!=='tutti'&&o.type!==ui.type)return false;
      if(ui.q&&norm([o.type,o.name,o.why,o.imm,o.tel].join(' ')).indexOf(norm(ui.q))<0)return false;
      return true;
    });
    var types=['Lead','Richiesta','Visita','Pratica','Incarico'];
    var html='<div class="v234"><h2>Centrale Opportunità</h2>'
      +'<div class="sub">Chi chiamare oggi, perché e con quale immobile. Punteggio trasparente dai dati presenti, non una promessa statistica. Nessun invio automatico.</div>'
      +'<div class="v234-kpis"><span class="v234-kpi">'+all.length+' opportunità</span><span class="v234-kpi bad">'+alta+' alta priorità</span>'
      +types.map(function(t){return '<span class="v234-kpi">'+all.filter(function(o){return o.type===t;}).length+' '+t+'</span>';}).join('')+'</div>'
      +'<div class="v234-tools"><input placeholder="Cerca nome, immobile, zona, telefono" value="'+esc(ui.q)+'" oninput="__v234Set(\'q\',this.value)" aria-label="Cerca opportunità">'
      +'<select onchange="__v234Set(\'mode\',this.value)" aria-label="Filtro opportunità">'
      +'<option value="oggi"'+(ui.mode==='oggi'?' selected':'')+'>Oggi / scadute</option>'
      +'<option value="alta"'+(ui.mode==='alta'?' selected':'')+'>Alta priorità 70+</option>'
      +'<option value="tutte"'+(ui.mode==='tutte'?' selected':'')+'>Tutte</option></select>'
      +'<select onchange="__v234Set(\'type\',this.value)" aria-label="Tipo opportunità"><option value="tutti">Tutti i tipi</option>'
      +types.map(function(t){return '<option value="'+t+'"'+(ui.type===t?' selected':'')+'>'+t+'</option>';}).join('')+'</select>'
      +(undoStack.length?'<button class="btn btn-outline btn-sm" onclick="__v234Undo()">Annulla ultima</button>':'')
      +'<button class="btn btn-outline btn-sm" onclick="__v234Refresh()">Aggiorna</button></div>'
      +(list.length?list.slice(0,60).map(function(o){
          var id=esc(o.id);
          return '<div class="v234-row"><span class="v234-score '+(o.score>=70?'bad':(o.score>=50?'warn':'ok'))+'">'+o.score+'/100</span>'
            +'<span class="main"><b>'+esc(o.name)+'</b> <span class="v234-badge">'+esc(o.type)+'</span>'
            +'<span class="meta">'+esc(o.why)+'</span>'
            +(o.imm?'<span class="meta"><b>Immobile:</b> '+esc(o.imm)+'</span>':'')
            +'<span class="meta"><span class="ok">'+esc(o.plus.join(', ')||'nessun punto forte')+'</span>'
            +(o.minus.length?' · <span class="warn">'+esc(o.minus.join(', '))+'</span>':'')+'</span></span>'
            +(o.tel?'<a class="btn btn-outline btn-sm" href="tel:'+esc(digits(o.tel))+'">Chiama</a>':'')
            +(o.tel?'<button class="btn btn-primary btn-sm" onclick="__v234Action(\''+id+'\',\'wa\')">WhatsApp</button>':'')
            +'<button class="btn btn-outline btn-sm" onclick="__v234Action(\''+id+'\',\'copy\')">Copia testo</button>'
            +((o.type==='Lead'||o.type==='Richiesta'||o.type==='Visita')?'<button class="btn btn-outline btn-sm" onclick="__v234Action(\''+id+'\',\'visita\')">Fissa visita</button>':'')
            +'<button class="btn btn-outline btn-sm" onclick="__v234Hide(\''+id+'\',\'done\')">Fatta</button>'
            +'<button class="btn btn-outline btn-sm" onclick="__v234Hide(\''+id+'\',\'later\')">Rimanda</button></div>';
        }).join('')
        :'<div class="v234-empty"><b>Nessuna opportunità</b> con questi filtri. Prova “Tutte” o aggiorna dopo aver inserito lead, richieste, visite, pratiche o incarichi.</div>')
      +'<div class="sub" style="margin-top:8px">Fatta/Rimanda nascondono solo in questo browser fino a domani. WhatsApp apre il testo pronto: invii tu.</div></div>';
    if(sec.innerHTML!==html)sec.innerHTML=html;
  }
  window.__v234Open=function(){
    ensureNav();render();
    try{if(window.go)window.go('opportunita');}catch(e){}
    var sec=ensureSection();
    document.querySelectorAll('.section').forEach(function(s){s.classList.toggle('active',s===sec);});
    sec.style.display='';
    var title=document.getElementById('page-title');if(title)title.textContent='Centrale Opportunità';
    var nav=document.getElementById('v234-nav');if(nav)nav.classList.add('active');
    try{window.scrollTo({top:0,behavior:'smooth'});}catch(e){}
  };
  window.__v234Set=function(k,v){ui[k]=v;render();};
  window.__v234Refresh=function(){render();toast('Opportunità aggiornate');};
  window.__v234Items=function(){return items();};
  window.__v234Action=function(id,mode){
    var o=registry[id]||items().filter(function(x){return x.id===id;})[0];if(!o)return;
    if(mode==='copy'){copyText(o.text);return;}
    if(mode==='wa'){
      var n=waNum(o.tel);
      if(n)window.open('https://wa.me/'+n+'?text='+encodeURIComponent(o.text),'_blank');
      else toast('Telefono mancante: usa Copia testo','#DC2626');
      return;
    }
    if(mode==='visita'){
      try{
        if(o.immIdx!==null&&o.immIdx!==undefined&&typeof window.openVisitaForImm==='function'){window.openVisitaForImm(o.immIdx);return;}
        if(window.go)window.go('visite');
        setTimeout(function(){if(typeof window.openVisita==='function')window.openVisita();},250);
      }catch(e){toast('Apri Visite e crea la visita manualmente','#DC2626');}
    }
  };
  window.__v234Hide=function(id,mode){
    var h=hidden(),prev=h[id]||'';
    h[id]=plusDays(1);saveHidden(h);
    undoStack.push({id:id,prev:prev,label:mode==='done'?'Segnata fatta':'Rinviata a domani'});
    render();toast((mode==='done'?'Segnata fatta per oggi. ':'Rinviata a domani. ')+'Puoi annullare.');
  };
  window.__v234Undo=function(){
    var u=undoStack.pop();if(!u)return;
    var h=hidden();if(u.prev)h[u.id]=u.prev;else delete h[u.id];saveHidden(h);
    render();toast('Annullato: '+u.label.toLowerCase());
  };
  ensureNav();render();
  var tries=0,timer=setInterval(function(){ensureNav();if(document.getElementById('sec-opportunita').classList.contains('active'))render();if(++tries>=40)clearInterval(timer);},1500);
  try{new MutationObserver(function(muts){
    var relevant=muts.some(function(m){var t=m.target;return t&&t.closest&&t.closest('#app-sidebar,#sec-richieste,#sec-lead-web')&&!t.closest('.v234,.v234-access');});
    if(relevant)ensureNav();
  }).observe(document.documentElement,{childList:true,subtree:true});}catch(e){}
  console.info(LOG,'Centrale Opportunità attiva in #sec-opportunita');
})();

/* ═══ v235: Landing valutazione → Lead Web + Centrale Opportunità ═══
   Il form valuta-casa invia al Worker richieste esistente (casella
   inbox_lead_valutazione). Qui i dati vengono resi strutturati anche se il
   Worker conserva solo testo/codice: parse di "Dati valutazione", messaggio
   e codice VC1. Deduplica telefono/email, punteggio/motivo, stato visibile
   in Lead Web e Centrale. NON tocca Dashboard, Immobili, Clienti. */
(function(){
  if(window.__v235Patch) return; window.__v235Patch=true;
  var LOG='[v235]';
  function esc(s){return String(s==null?'':s).replace(/[&<>\"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
  function Dd(){return window.D||{};}
  function arr(k){var v=Dd()[k];return Array.isArray(v)?v:[];}
  function norm(s){return String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();}
  function tel9(t){var x=String(t||'').replace(/\D/g,'');return x.length<6?'':x.slice(-9);}
  function eur(n){n=Number(n)||0;return n?'€ '+n.toLocaleString('it-IT',{maximumFractionDigits:0}):'';}
  function num(s){var n=parseFloat(String(s||'').replace(/[^\d,.-]/g,'').replace(/\.(?=\d{3}\b)/g,'').replace(',','.'));return isNaN(n)?0:n;}
  function toast(m,c){try{window.showToast&&window.showToast(m,'',c||'#15803D');}catch(e){}}
  var TIPI={app:'Appartamento',att:'Attico / Mansarda',vil:'Villa / Villetta',ind:'Casa indipendente / Rustico',alt:'Altro'};
  var STATI={rist:'Da ristrutturare',buono:'Buono / abitabile',ristrutt:'Ristrutturato',nuovo:'Nuovo / recente'};
  var QUANDO={subito:'Il prima possibile','3-6':'Entro 3 – 6 mesi',anno:'Entro un anno',valuto:'Sto solo valutando'};
  function isVal(l){
    if(!l) return false;
    var s=norm([l.tipo,l.fonte,l.pagina_origine,l.utm_source].join(' '));
    var m=String(l.messaggio||'')+'\n'+String(l.note||'');
    return !!l.valutazione || /valutazione|valuta casa|valuta-casa/.test(s) || /test di valutazione|Dati valutazione:|Codice test:\s*VC1_/i.test(m);
  }
  function campo(testo,label){
    var re=new RegExp(label+'\\s*[:=]\\s*([^;\\n]+)','i'),m=String(testo||'').match(re);
    return m?m[1].trim():'';
  }
  function parseVal(l){
    var v=Object.assign({},l.valutazione||{});
    var testo=String(l.messaggio||'')+'\n'+String(l.note||'');
    if(!l.email){var em=testo.match(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/);if(em)l.email=em[0].toLowerCase();}
    var dati=testo.split(/Dati valutazione:/i)[1]||'';
    ['tipo','comune','zona','mq','stato','quando','prezzoIdea'].forEach(function(k){
      if(!v[k]) v[k]=campo(dati||testo,k==='prezzoIdea'?'prezzoIdea':k);
    });
    if(!v.comune||!v.zona){var z=campo(testo,'Zona');if(z&&z.indexOf('–')>=0){var p=z.split('–');v.comune=v.comune||p[0].trim();v.zona=v.zona||p.slice(1).join('–').trim();}}
    if(!v.tipo){var im=campo(testo,'Immobile');if(im)v.tipo=im.split(',')[0].trim();}
    if(!v.mq){var mq=testo.match(/(\d{2,4})\+?\s*m²/);if(mq)v.mq=Number(mq[1]);}
    v.mq=Number(v.mq)||0;
    if(!v.stimaMin||!v.stimaMax){
      var st=testo.match(/Stima(?: del test)?:\s*€?\s*([\d.]+)\s*[–-]\s*€?\s*([\d.]+)/i);
      if(st){v.stimaMin=num(st[1]);v.stimaMax=num(st[2]);}
      v.stimaMin=Number(v.stimaMin)||num(campo(testo,'stimaMin'));
      v.stimaMax=Number(v.stimaMax)||num(campo(testo,'stimaMax'));
    }
    var cod=testo.match(/VC1_([A-Za-z0-9.-]+(?:_[A-Za-z0-9.-]+){9})/);
    if(cod){
      var p=('VC1_'+cod[1]).split('_');
      v.codiceTest=p.join('_'); v.comuneCodice=v.comuneCodice||p[1]; v.zonaOmi=v.zonaOmi||p[2];
      v.tipoCodice=v.tipoCodice||p[4]; if(!v.tipo||TIPI[p[4]])v.tipo=TIPI[p[4]]||v.tipo;
      if(!v.mq)v.mq=Number(p[5])||0;
      v.statoCodice=v.statoCodice||p[8]; if(STATI[p[8]])v.stato=STATI[p[8]];
      v.quandoCodice=v.quandoCodice||p[9]; if(QUANDO[p[9]])v.quando=QUANDO[p[9]];
      v.prezzoCodice=v.prezzoCodice||p[10];
    }
    if(!v.quandoCodice){
      var q=norm(v.quando);
      v.quandoCodice=q.indexOf('prima possibile')>=0?'subito':(q.indexOf('3')>=0?'3-6':(q.indexOf('anno')>=0?'anno':(q.indexOf('valutando')>=0?'valuto':'')));
    }
    v.stimaMedia=Number(v.stimaMedia)||((v.stimaMin&&v.stimaMax)?Math.round((v.stimaMin+v.stimaMax)/2):0);
    v.fonte=v.fonte||l.utm_source||l.fonte||'landing';
    v.pagina=v.pagina||l.pagina_origine||'valuta-casa.html';
    v.data=v.data||l.data||l.createdAt||'';
    v.consenso=!!(l.consensoServizio&&l.consensoServizio.stato==='si');
    var score=55,motivi=['richiesta valutazione con consenso'];
    if(v.quandoCodice==='subito'){score+=18;motivi.push('vuole vendere subito');}
    else if(v.quandoCodice==='3-6'){score+=10;motivi.push('vendita entro 3–6 mesi');}
    else if(v.quandoCodice==='anno'){score+=2;motivi.push('vendita entro un anno');}
    else if(v.quandoCodice==='valuto'){score-=8;motivi.push('sta solo valutando');}
    if(l.tel||l.telefono){score+=10;motivi.push('telefono presente');}else{score-=15;motivi.push('telefono mancante');}
    if(l.email){score+=3;motivi.push('email presente');}
    if(v.stimaMedia){score+=5;motivi.push('stima '+eur(v.stimaMedia));}
    if(v.comune&&v.zona){score+=4;motivi.push(v.comune+' · '+v.zona);}
    v.score=Math.max(0,Math.min(100,Math.round(score)));
    v.motivi=motivi;
    return v;
  }
  var saveTimer=null;
  function saveSoon(){
    if(saveTimer)return;
    saveTimer=setTimeout(function(){saveTimer=null;try{window.saveD&&window.saveD();}catch(e){}},600);
  }
  function enrich(){
    var changed=false,seen={},merged=0;
    arr('leadsWeb').slice().sort(function(a,b){return String(a.data||'').localeCompare(String(b.data||''));}).forEach(function(l){
      if(!l||l.convertedTo||['convertito','chiuso','scartato'].indexOf(norm(l.stato))>=0)return;
      if(isVal(l)){
        var before=JSON.stringify(l.valutazione||null)+'|'+(l.email||'');
        l.valutazione=parseVal(l);
        if(!l.fonte)l.fonte='Valuta casa';
        if(!l.pagina_origine)l.pagina_origine='valuta-casa.html';
        if(JSON.stringify(l.valutazione)+'|'+(l.email||'')!==before)changed=true;
      }
      var keys=[];
      if(tel9(l.tel||l.telefono))keys.push('t:'+tel9(l.tel||l.telefono));
      if(l.email)keys.push('e:'+norm(l.email));
      var first=null;
      keys.forEach(function(k){if(!first&&seen[k]&&seen[k]!==l)first=seen[k];});
      if(first){
        first.note=(first.note?first.note+'\n\n':'')+'Richiesta duplicata unita il '+new Date().toLocaleDateString('it-IT')+(l.messaggio?': '+l.messaggio:'');
        first.richieste=(first.richieste||1)+1;
        if(!first.email&&l.email)first.email=l.email;
        if(!first.valutazione&&l.valutazione)first.valutazione=l.valutazione;
        first.updatedAt=new Date().toISOString();
        l.stato='chiuso';l.duplicateOf=first.id||'';l.updatedAt=new Date().toISOString();
        changed=true;merged++;
      }else keys.forEach(function(k){seen[k]=l;});
    });
    if(changed)saveSoon();
    return {changed:changed,merged:merged};
  }
  function wrapLeadEntra(){
    if(!window.leadEntra||window.leadEntra.__v235)return;
    var orig=window.leadEntra;
    var wrapped=function(p,opt){
      p=Object.assign({},p||{});
      var email=String(p.email||'').trim().toLowerCase(),tel=p.tel||p.telefono||'';
      var byEmail=email?arr('leadsWeb').find(function(l){return l&&!l.convertedTo&&['convertito','chiuso','scartato'].indexOf(norm(l.stato))<0&&norm(l.email)===email;}):null;
      var byTel=tel9(tel)?arr('leadsWeb').find(function(l){return l&&!l.convertedTo&&['convertito','chiuso','scartato'].indexOf(norm(l.stato))<0&&tel9(l.tel||l.telefono)===tel9(tel);}):null;
      var restoreTel='';
      if(byEmail&&byTel&&byEmail!==byTel){restoreTel=tel;p.tel='';p.telefono='';}
      var r=orig(p,opt);
      if(r&&r.lead){
        if(restoreTel&&!r.lead.tel)r.lead.tel=restoreTel;
        if(email&&!r.lead.email)r.lead.email=email;
        if(p.valutazione)r.lead.valutazione=Object.assign({},r.lead.valutazione||{},p.valutazione);
        if(p.consenso)r.lead.consensoServizio={stato:'si',data:String(p.consensoIl||new Date().toISOString()).slice(0,10),fonte:'Sito / landing'};
        enrich();
        if(!opt||opt.salva!==false)saveSoon();
      }
      return r;
    };
    wrapped.__v235=true;window.leadEntra=wrapped;
  }
  function valLeads(){
    return arr('leadsWeb').filter(function(l){return l&&isVal(l)&&!l.convertedTo&&['convertito','chiuso','scartato'].indexOf(norm(l.stato))<0;})
      .sort(function(a,b){return ((b.valutazione&&b.valutazione.score)||0)-((a.valutazione&&a.valutazione.score)||0)||String(b.data||'').localeCompare(String(a.data||''));});
  }
  function stripHtml(){
    var leads=valLeads(),nuovi=leads.filter(function(l){return norm(l.stato)==='nuovo'||!l.stato;}).length;
    var alta=leads.filter(function(l){return l.valutazione&&l.valutazione.score>=70;}).length;
    var top=leads[0],v=top&&top.valutazione;
    return '<div class="v235-strip" role="status"><b>Valutazioni landing:</b> '+leads.length+' aperte · '+nuovi+' nuove · '+alta+' alta priorità'
      +(top?' · prima da chiamare <b>'+esc(top.nome||top.email||'proprietario')+'</b>'+(v?' ('+v.score+'/100, '+esc([v.tipo,v.comune,v.zona,v.mq?v.mq+' m²':'',v.stimaMedia?'stima '+eur(v.stimaMedia):''].filter(Boolean).join(' · '))+')':''):'')
      +' <button class="btn btn-primary btn-sm" onclick="__v234Open&&__v234Open()">Apri Centrale Opportunità</button></div>';
  }
  function style(){
    if(document.getElementById('v235-style'))return;
    var st=document.createElement('style');st.id='v235-style';
    st.textContent='.v235-strip{margin:0 0 8px;padding:9px 11px;border:1px solid var(--border);border-radius:12px;background:var(--bg2);color:var(--text);font-size:.86rem;line-height:1.4}.v235-strip button{margin-left:6px}';
    document.head.appendChild(st);
  }
  function mountStrip(secId,id){
    var sec=document.getElementById(secId);if(!sec)return;
    var html=stripHtml(),el=document.getElementById(id);
    if(!el){el=document.createElement('div');el.id=id;sec.insertBefore(el,sec.firstChild);}
    if(el.innerHTML!==html)el.innerHTML=html;
  }
  function notifyNew(){
    var leads=valLeads(),ids=leads.map(function(l){return String(l.id||l._inboxId||'');}).filter(Boolean);
    var seen=null;
    try{seen=JSON.parse(localStorage.getItem('v235_seen_valutazioni')||'null');}catch(e){}
    if(!Array.isArray(seen)){try{localStorage.setItem('v235_seen_valutazioni',JSON.stringify(ids));}catch(e){}return;}
    var fresh=leads.filter(function(l){return seen.indexOf(String(l.id||l._inboxId||''))<0;});
    if(fresh.length){
      toast('Nuova valutazione landing: '+(fresh[0].nome||'proprietario')+' · vedi Centrale Opportunità');
      try{localStorage.setItem('v235_seen_valutazioni',JSON.stringify(ids));}catch(e){}
    }
  }
  function apply(){
    try{
      style();wrapLeadEntra();enrich();notifyNew();
      mountStrip('sec-lead-web','v235-lead-strip');
      mountStrip('sec-opportunita','v235-opp-strip');
      document.querySelectorAll('#sec-dashboard .v235-strip,#sec-immobili .v235-strip,#sec-clienti .v235-strip,#sec-scheda-immobile .v235-strip,#sec-scheda-cliente .v235-strip')
        .forEach(function(el){el.remove();});
    }catch(e){console.warn(LOG,e);}
  }
  window.__v235Valutazioni={enrich:enrich,leads:valLeads,parse:parseVal};
  apply();
  var tries=0,timer=setInterval(function(){apply();if(++tries>=80)clearInterval(timer);},3000);
  try{new MutationObserver(function(muts){
    var relevant=muts.some(function(m){var t=m.target;return t&&t.closest&&t.closest('#sec-lead-web,#sec-opportunita')&&!t.closest('.v235-strip');});
    if(relevant)setTimeout(apply,250);
  }).observe(document.documentElement,{childList:true,subtree:true});}catch(e){}
  console.info(LOG,'landing valutazione collegata a Lead Web/Centrale');
})();

/* ═══ v236/v243/v257/v258/v259/v260: avvio/sblocco impronta/volto passkey WebAuthn ═══
   Registrazione in Backup/Sicurezza, pulsante sul login e overlay di blocco
   SOLO sul dispositivo mobile registrato con autenticatore piattaforma.
   Su PC/desktop niente overlay né richiesta biometrica: accesso normale con
   password, anche se in quel browser esiste una vecchia registrazione locale.
   La passkey sblocca solo una sessione Firebase già attiva: se è scaduta o
   revocata resta obbligatoria la password. Nessuna sezione protetta toccata. */
(function(){
  if(window.__v236PasskeyPatch) return; window.__v236PasskeyPatch=true;
  var state={busy:false,msg:'',devices:null,support:null,locked:false,initialChecked:false,phase:'',serverChecked:false,serverError:'',listRequestedFor:'',lastError:(function(){try{return localStorage.getItem('v255_passkey_last_error')||'';}catch(e){return '';}})(),
    prevLoginVisible:true,passwordLoginAt:0,lastRenderSig:'',startupGate:false,autoTried:false,authResolved:false,authHooked:false,passwordFallback:false,startedAt:Date.now(),unlockAttempt:0,unlockStartedAt:0,unlockAbort:null,unlockTimer:null,lockWasVisible:false,persistenceReady:null,sessionRestoreTriedFor:'',lastSessionRefresh:0};
  function $(id){return document.getElementById(id);}
  function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  function toast(m){if(typeof window.showToast==='function')window.showToast(m,'','#B45309');}
  function marker(){
    try{var m=JSON.parse(localStorage.getItem('v236_passkey')||'null');return m&&m.credentialId?m:null;}catch(e){return null;}
  }
  function saveMarker(m){try{if(m)localStorage.setItem('v236_passkey',JSON.stringify(m));else localStorage.removeItem('v236_passkey');}catch(e){}}
  function isMobileDevice(){
    try{
      if(navigator.userAgentData&&typeof navigator.userAgentData.mobile==='boolean')return navigator.userAgentData.mobile;
      var ua=navigator.userAgent||'';
      if(/Android|iPhone|iPad|iPod|Mobile|Windows Phone/i.test(ua))return true;
      /* iPad recenti si presentano come Mac: touch multiplo li distingue da un PC */
      if(/Macintosh/i.test(ua)&&navigator.maxTouchPoints>1)return true;
    }catch(e){}
    return false;
  }
  /* Overlay solo su mobile registrato E con autenticatore piattaforma verificato.
     Su desktop torna sempre false: niente blocco biometrico su PC. */
  function canBiometricLock(){return isMobileDevice()&&state.support===true&&!!marker();}
  function hideLockIfDesktop(){
    if(isMobileDevice())return;
    var el=$('v236-lock');if(el)el.style.display='none';
    if(state.locked)state.locked=false;
    var lb=$('v236-login-btn');if(lb)lb.remove();
  }
  function timeoutMinutes(){var m=marker();return m&&m.timeoutMinutes!=null?Number(m.timeoutMinutes):15;}
  function workerDefault(){
    try{var saved=localStorage.getItem('v233_otp_worker');if(saved)return saved.replace(/\/+$/,'');}catch(e){}
    try{var cfg=JSON.parse(localStorage.getItem('_emailSitoConfig_v1')||'{}');if(cfg.cf_url)return String(cfg.cf_url).replace(/\/+$/,'');}catch(e){}
    return 'https://fetch-site-emails.immobiliare-agropoli.workers.dev';
  }
  function firebaseUser(){try{return window.firebase&&firebase.auth&&firebase.auth().currentUser;}catch(e){return null;}}
  /* v260: Firebase deve conservare l'accesso sul telefono (LOCAL), non solo
     per la scheda/sessione. setPersistence va completata PRIMA del login:
     per questo avvolgiamo _fbAuthEntra del monolite. Il service worker non
     fa logout; il problema era la sessione applicativa mobile di 1 ora. */
  function ensureFirebasePersistence(){
    if(state.persistenceReady)return state.persistenceReady;
    state.persistenceReady=(async function(){
      try{
        var auth=window.firebase&&firebase.auth&&firebase.auth();
        var local=window.firebase&&firebase.auth&&firebase.auth.Auth&&firebase.auth.Auth.Persistence&&firebase.auth.Auth.Persistence.LOCAL;
        if(auth&&auth.setPersistence&&local)await auth.setPersistence(local);
        return true;
      }catch(e){console.warn('[v260] persistenza Firebase LOCAL non impostata',e);return false;}
    })();
    return state.persistenceReady;
  }
  function wrapFirebaseLogin(){
    if(window.__v260FbAuthEntraWrapped||typeof window._fbAuthEntra!=='function')return;
    var original=window._fbAuthEntra;
    window._fbAuthEntra=async function(email,pwd){
      await ensureFirebasePersistence();
      return original(email,pwd);
    };
    window.__v260FbAuthEntraWrapped=true;
  }
  function refreshAppSession(user){
    if(!user||!isMobileDevice()||!marker())return;
    if(Date.now()-state.lastSessionRefresh<60000)return;
    try{
      var sess=typeof window._loadSession==='function'?window._loadSession():null;
      if(sess&&typeof window._saveSession==='function'){
        state.lastSessionRefresh=Date.now();
        window._saveSession(sess); /* rinnova time: niente scadenza dopo 1 ora */
      }
    }catch(e){}
  }
  function restoreAppSession(user){
    /* Se _cu e' scaduto dopo 1 ora ma Firebase LOCAL e' ancora autenticato,
       ricostruisci la sessione applicativa e richiama checkAuth una volta.
       L'overlay impronta resta sopra finche' Vincenzo non sblocca. */
    if(!user||!isMobileDevice()||!marker()||!loginVisible())return;
    if(state.sessionRestoreTriedFor===user.uid)return;
    try{
      var sess=typeof window._loadSession==='function'?window._loadSession():null;
      var valid=sess&&typeof window._isSessionValid==='function'&&window._isSessionValid(sess);
      if(valid)return;
      var users=Array.isArray(window._adm_users)?window._adm_users:[];
      var email=String(user.email||marker().email||'').toLowerCase();
      var found=users.find(function(u){return u&&String(u.email||u.user||'').toLowerCase()===email;});
      if(!found||typeof window._saveSession!=='function'||typeof window.checkAuth!=='function')return;
      state.sessionRestoreTriedFor=user.uid;
      window._saveSession(found);
      window.checkAuth();
    }catch(e){console.warn('[v260] ripristino sessione applicativa non riuscito',e);}
  }
  function loginVisible(){var el=$('login-screen');return !el||getComputedStyle(el).display!=='none';}
  function b64urlToBytes(s){
    s=String(s||'').replace(/-/g,'+').replace(/_/g,'/');s+='='.repeat((4-s.length%4)%4);
    var bin=atob(s),out=new Uint8Array(bin.length);for(var i=0;i<bin.length;i++)out[i]=bin.charCodeAt(i);return out;
  }
  function bytesToB64url(buf){
    var bytes=new Uint8Array(buf),bin='';for(var i=0;i<bytes.length;i+=0x8000)bin+=String.fromCharCode.apply(null,bytes.subarray(i,i+0x8000));
    return btoa(bin).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
  }
  async function api(payload,signal){
    var user=firebaseUser();
    if(!user)throw new Error('Sessione Firebase scaduta: accedi prima con la password. La passkey sblocca solo una sessione già attiva.');
    var r=await fetch(workerDefault()+'/webauthn',{method:'POST',headers:{'Content-Type':'application/json',
      'Authorization':'Bearer '+(await user.getIdToken())},body:JSON.stringify(payload),signal:signal||undefined});
    var d=await r.json().catch(function(){return{};});
    if(!r.ok||!d.ok){var err=new Error(d.error||('Worker passkey HTTP '+r.status));err.status=r.status;err.action=payload&&payload.action;throw err;}
    return d;
  }
  async function checkSupport(){
    if(state.support!==null)return state.support;
    try{
      state.support=!!(window.PublicKeyCredential&&navigator.credentials&&navigator.credentials.create&&
        await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable());
    }catch(e){state.support=false;}
    return state.support;
  }
  function friendlyError(e,phase){
    var m=String((e&&e.message)||e||''),where=phase?(' durante '+phase):'';
    if(e&&e.name==='NotAllowedError')return 'Registrazione non completata'+where+': conferma annullata, tempo scaduto o impronta/volto non riconosciuti. Riprova e completa la conferma sul telefono.';
    if(e&&e.name==='InvalidStateError')return 'Sul telefono esiste già una passkey per il gestionale, ma non risulta collegata in questa schermata. Premi di nuovo “Attiva impronta / volto”: verrà creata e collegata una nuova registrazione.';
    if(e&&e.name==='NotSupportedError')return 'Questo browser o telefono non supporta la passkey con impronta/volto. Aggiorna Chrome e verifica che impronta o volto siano attivi nelle impostazioni del telefono.';
    if(e&&e.name==='SecurityError')return 'Il telefono ha bloccato la passkey per sicurezza'+where+'. Apri il gestionale dal suo indirizzo ufficiale in Chrome, non da un’anteprima o da un’altra app, poi riprova.';
    if(e&&e.name==='AbortError')return 'Operazione interrotta'+where+'. Riprova senza chiudere la schermata.';
    if(/Failed to fetch|NetworkError|Load failed/i.test(m))return 'Connessione al server passkey non riuscita'+where+'. Controlla internet e riprova: la registrazione non è stata completata.';
    if(/Sessione Firebase|Accesso gestionale richiesto|401/i.test(m)||(e&&e.status===401))return 'Sessione scaduta o non autorizzata'+where+'. Esci, accedi di nuovo con email e password, poi attiva subito impronta/volto.';
    if(/Origine|RP ID|cross-origin|403/i.test(m)||(e&&e.status===403))return 'Indirizzo del gestionale non riconosciuto dal server passkey'+where+'. Apri https://agenzioimmobiliare.github.io/ in Chrome e riprova da lì.';
    if(/Challenge.*scaduta|410/i.test(m)||(e&&e.status===410))return 'Tempo per confermare scaduto'+where+'. Premi di nuovo “Attiva impronta / volto” e conferma subito.';
    if(/Challenge/i.test(m))return 'Conferma passkey non più valida'+where+'. Premi di nuovo “Attiva impronta / volto”.';
    if(/verifica utente|impronta, volto o PIN/i.test(m))return 'Serve conferma con impronta, volto o PIN del telefono'+where+': senza questa verifica la passkey non viene attivata.';
    if(/non trovata|revocata|404/i.test(m)||(e&&e.status===404))return 'Passkey non trovata sul server o revocata'+where+'. Registra di nuovo questo telefono.';
    if(/altro account|409/i.test(m)||(e&&e.status===409))return 'Questa passkey risulta collegata a un altro account'+where+'. Accedi con l’account corretto oppure registra una nuova passkey.';
    if(e&&e.status>=500)return 'Errore temporaneo del server passkey'+where+' (HTTP '+e.status+'). Riprova tra qualche minuto; se resta, segnala questo messaggio.';
    return 'Registrazione non completata'+where+': '+(m||'errore sconosciuto')+'. Riprova; se resta, manda uno screenshot di questo messaggio.';
  }
  function rememberError(msg){state.lastError=msg||'';try{if(msg)localStorage.setItem('v255_passkey_last_error',msg);else localStorage.removeItem('v255_passkey_last_error');}catch(e){}}
  function style(){
    if($('v236-style'))return;var st=document.createElement('style');st.id='v236-style';
    st.textContent='.v236{font-family:inherit;margin:0 0 10px;padding:11px;border:1px solid var(--border);border-radius:12px;background:var(--bg2);color:var(--text);font-size:.86rem;line-height:1.42}'
      +'.v236 h3{margin:0;font-size:.98rem}.v236 .sub{color:var(--text3);font-size:.78rem;margin:2px 0 8px}'
      +'.v236-tools{display:flex;gap:7px;flex-wrap:wrap;align-items:center}.v236-tools input,.v236-tools select{min-height:34px;padding:6px 8px;border:1px solid var(--border);border-radius:8px;background:var(--bg);color:var(--text);font:inherit;max-width:100%}'
      +'.v236 .grow{flex:1 1 190px}.v236 .msg{margin-top:8px;font-weight:650}.v236 .ok{color:#15803D}.v236 .warn{color:#B45309}'
      +'.v236-device{display:flex;gap:7px;flex-wrap:wrap;align-items:center;padding:7px 0;border-top:1px solid var(--border)}.v236-device .main{flex:1;min-width:180px}.v236-device small{display:block;color:var(--text3)}'
      +'#v236-login-btn{display:block;width:100%;margin-top:12px;min-height:58px;border-radius:12px;border:0;background:#C9A84C;color:#0D1B2A;font:inherit;font-size:1.05rem;font-weight:900;cursor:pointer;box-shadow:0 8px 22px rgba(0,0,0,.18)}'
      +'#v236-lock{position:fixed;inset:0;z-index:100001;display:none;align-items:center;justify-content:center;padding:20px;background:rgba(8,20,38,.97);color:#fff;text-align:center;pointer-events:auto;touch-action:manipulation}'
      +'#v236-lock .box{max-width:420px;width:100%}.v236-lock-icon{font-size:3rem;line-height:1}#v236-lock .v236-lock-icon-btn{width:auto;min-width:96px;min-height:96px;margin:0 auto;padding:8px;background:transparent;color:#fff;border-radius:50%}#v236-lock button{position:relative;z-index:2;pointer-events:auto;touch-action:manipulation;-webkit-tap-highlight-color:transparent}#v236-login-btn{pointer-events:auto;touch-action:manipulation}#v236-lock h2{margin:12px 0 6px}#v236-lock p{color:rgba(255,255,255,.78);line-height:1.45}'
      +'#v236-lock button{width:100%;min-height:64px;margin-top:12px;border-radius:14px;border:0;font:inherit;font-size:1.08rem;font-weight:900;cursor:pointer}'
      +'#v236-unlock-btn{background:#C9A84C;color:#0D1B2A}#v236-password-btn{display:block!important;visibility:visible!important;opacity:1!important;background:rgba(255,255,255,.13);color:#fff;border:1px solid rgba(255,255,255,.3)!important}'
      +'#v236-lock .msg{min-height:24px;margin-top:10px;color:#FCD34D;font-weight:700}'
      +'.v236-status{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:7px;margin:8px 0}.v236-status>div{border:1px solid var(--border);border-radius:9px;padding:8px;background:var(--bg)}.v236-status b{display:block;font-size:.74rem;text-transform:uppercase;letter-spacing:.03em;color:var(--text3)}.v236-field{display:flex;flex-direction:column;gap:4px;font-weight:700}.v236-field span{font-size:.78rem}.v236-register{white-space:normal;line-height:1.25}'
      +'@media(max-width:640px){.v236-tools{display:grid;grid-template-columns:1fr}.v236-tools>*{width:100%;min-width:0}.v236-tools input,.v236-tools select,.v236-tools button{width:100%;min-height:44px}.v236-status{grid-template-columns:1fr}}';
    document.head.appendChild(st);
  }
  function ensureLock(){
    style();var el=$('v236-lock');if(el)return el;
    el=document.createElement('div');el.id='v236-lock';el.setAttribute('role','dialog');el.setAttribute('aria-modal','true');
    el.innerHTML='<div class="box"><button type="button" id="v236-lock-icon-btn" class="v236-lock-icon-btn" aria-label="Accedi con impronta" onclick="__v236Unlock(false,true)"><span class="v236-lock-icon" aria-hidden="true">👆</span></button><h2>Accesso con impronta</h2>'
      +'<p>Conferma con impronta, volto o PIN del telefono per entrare nel gestionale.</p>'
      +'<button type="button" id="v236-unlock-btn" onclick="__v236Unlock(false,true)">Tocca per impronta</button>'
      +'<button type="button" id="v236-password-btn" onclick="__v236PasswordFallback()">Usa la password</button>'
      +'<div class="msg" id="v236-lock-msg" role="status"></div></div>';
    document.body.appendChild(el);return el;
  }
  function setLockMsg(m){var el=$('v236-lock-msg');if(el)el.textContent=m||'';}
  function updateUnlockButtons(){
    var label=state.busy&&state.unlockStartedAt?'Attendo impronta… Tocca per riprovare':'Tocca per impronta';
    ['v236-unlock-btn','v236-login-btn','v236-lock-icon-btn'].forEach(function(id){
      var b=$(id);if(!b)return;b.disabled=false;b.removeAttribute('disabled');b.setAttribute('aria-disabled','false');b.style.pointerEvents='auto';
      if(id==='v236-unlock-btn')b.textContent=label;
      if(id==='v236-login-btn')b.textContent='👆 '+label;
    });
  }
  function resetUnlockAttempt(){
    state.unlockAttempt++;state.unlockStartedAt=0;
    if(state.unlockTimer){clearTimeout(state.unlockTimer);state.unlockTimer=null;}
    if(state.unlockAbort){try{state.unlockAbort.abort();}catch(e){}state.unlockAbort=null;}
    state.busy=false;updateUnlockButtons();
  }
  function touch(){
    if(state.locked)return;
    try{sessionStorage.setItem('v236_last_activity',String(Date.now()));}catch(e){}
  }
  function lastActivity(){
    try{return Number(sessionStorage.getItem('v236_last_activity')||0)||Date.now();}catch(e){return Date.now();}
  }
  function lock(reason){
    if(!isMobileDevice()||!marker()||state.support===false){hideLockIfDesktop();return;}
    var el=ensureLock(),wasVisible=state.lockWasVisible&&el.style.display!=='none';
    el.style.display='flex';el.style.pointerEvents='auto';state.locked=true;state.lockWasVisible=true;setLockMsg(reason||'');
    var ls=$('login-screen');if(ls)ls.style.visibility='hidden';
    updateUnlockButtons();
    var b=$('v236-unlock-btn');if(b&&!wasVisible)setTimeout(function(){try{b.focus({preventScroll:true});}catch(e){}},50);
  }
  function showPasswordLogin(msg){
    state.startupGate=false;state.locked=false;
    var el=$('v236-lock');if(el)el.style.display='none';state.lockWasVisible=false;
    var ls=$('login-screen');if(ls){ls.style.display='flex';ls.style.visibility='visible';}
    if(msg&&typeof window._loginSetError==='function')window._loginSetError(msg,'info');
    if(state.authResolved&&!firebaseUser()){var lb=$('v236-login-btn');if(lb)lb.remove();}
    else renderLoginButton();
  }
  function unlockUi(){
    var el=$('v236-lock');if(el)el.style.display='none';state.locked=false;state.lockWasVisible=false;state.startupGate=false;state.initialChecked=true;var ls=$('login-screen');if(ls)ls.style.visibility='visible';touch();render();
  }
  function renderLoginButton(){
    var btn=$('login-btn');if(!btn)return;
    var old=$('v236-login-btn'),m=marker();
    if(!canBiometricLock()||(state.authResolved&&!firebaseUser())){if(old)old.remove();return;}
    if(!old){
      old=document.createElement('button');old.id='v236-login-btn';old.type='button';
      old.textContent='👆 Tocca per impronta';
      old.onclick=function(){window.__v236Unlock(true,true);};
      btn.parentNode.insertBefore(old,btn.nextSibling);
    }
    updateUnlockButtons();
  }
  function deviceHtml(){
    if(state.devices===null)return '<div class="sub">Server: verifica dispositivi in corso o da avviare con “Aggiorna dispositivi”.</div>';
    if(!state.devices.length)return '<div class="sub">Server: nessun dispositivo passkey registrato per questo account.</div>';
    return state.devices.map(function(d){
      return '<div class="v236-device"><span class="main"><b>'+esc(d.label)+'</b>'+(d.current?' · questo dispositivo':'')
        +'<small>Registrato '+(d.createdAt?esc(new Date(d.createdAt).toLocaleString('it-IT')):'—')
        +(d.lastUsedAt?' · ultimo sblocco '+esc(new Date(d.lastUsedAt).toLocaleString('it-IT')):'')+'</small></span>'
        +'<button class="btn btn-outline btn-sm" '+(state.busy?'disabled':'')+' onclick="__v236Revoke(\''+esc(d.id)+'\')">Revoca</button></div>';
    }).join('');
  }
  function render(){
    style();hideLockIfDesktop();if(isMobileDevice())ensureLock();renderLoginButton();
    document.querySelectorAll('#sec-dashboard .v236,#sec-immobili .v236,#sec-clienti .v236,#sec-scheda-immobile .v236,#sec-scheda-cliente .v236')
      .forEach(function(el){el.remove();});
    var sec=$('sec-backup');if(!sec)return;
    var m=marker(),user=firebaseUser();
    var mobile=isMobileDevice();
    var sig=JSON.stringify([m,state.devices,state.msg,state.busy,state.support,!!user,timeoutMinutes(),mobile,state.phase,state.serverChecked,state.serverError,state.lastError]);
    if(user&&mobile&&sec.classList.contains('active')&&state.devices===null&&!state.busy&&state.listRequestedFor!==user.uid){state.listRequestedFor=user.uid;setTimeout(function(){window.__v236List(true);},0);}
    if(sig===state.lastRenderSig&&$('v236-passkey-panel'))return;state.lastRenderSig=sig;
    var html='<h3>Sblocco con impronta o volto</h3><div class="sub">Passkey WebAuthn verificata dal Worker, attiva solo sul telefono registrato. '
      +'Su PC niente sblocco biometrico: accesso normale con password. Sblocca la sessione Firebase già attiva; '
      +'se la sessione scade o viene revocata, la password resta obbligatoria.</div>'
      +'<div class="v236-status"><div><b>Questo telefono</b>'+(mobile?(m?'<span class="ok">Attivo in locale</span>':'<span class="warn">Non attivo in locale</span>'):'PC: solo password')+'</div>'
      +'<div><b>Server</b>'+(state.devices===null?(state.serverError?'<span class="warn">Verifica non riuscita</span>':'Da verificare'):state.devices.length?(state.devices.some(function(d){return d.current;})?'<span class="ok">Questo telefono collegato</span>':'<span class="warn">'+state.devices.length+' dispositivo/i, ma non questo telefono</span>'):'<span class="warn">Nessun dispositivo registrato</span>')+'</div>'
      +'<div><b>Biometria telefono</b>'+(state.support===true?'<span class="ok">Disponibile</span>':state.support===false?'<span class="warn">Non rilevata</span>':'Verifica in corso')+'</div></div>'
      +(state.phase&&state.busy?'<div class="msg" role="status">'+esc(state.phase)+'…</div>':'')
      +'<div class="v236-tools"><label class="v236-field grow"><span>Nome dispositivo</span><input id="v236-label" class="grow" maxlength="80" placeholder="Nome dispositivo (es. Telefono Vincenzo)" value="'+esc(m&&m.label||'Telefono Vincenzo')+'" aria-label="Nome dispositivo"></label>'
      +'<label class="v236-field"><span>Blocco automatico</span><select id="v236-timeout" aria-label="Timeout blocco automatico" onchange="__v236Timeout(this.value)">'
      +[[5,'Blocca dopo 5 minuti'],[15,'Blocca dopo 15 minuti'],[30,'Blocca dopo 30 minuti'],[60,'Blocca dopo 1 ora'],[0,'Nessun blocco per inattività']]
        .map(function(o){return '<option value="'+o[0]+'"'+(timeoutMinutes()===o[0]?' selected':'')+'>'+o[1]+'</option>';}).join('')
      +'</select></label>'
      +'<button class="btn btn-primary btn-sm v236-register" '+(state.busy||!user||!mobile?'disabled title="Attivazione solo dal telefono"':'')+' onclick="__v236Register()">'+(mobile?(m?'Registra di nuovo questo dispositivo':'Attiva impronta / volto'):'Attiva dal telefono')+'</button>'
      +(m&&mobile?'<button class="btn btn-outline btn-sm" onclick="__v236Unlock(false,true)">Prova sblocco</button>'
        +'<button class="btn btn-outline btn-sm" onclick="__v236LockNow()">Blocca ora</button>':'')
      +(m?'<button class="btn btn-outline btn-sm" onclick="__v236DisableLocal()">Disattiva su questo dispositivo</button>':'')
      +'<button class="btn btn-outline btn-sm" '+(state.busy||!user?'disabled':'')+' onclick="__v236List()">Aggiorna dispositivi</button></div>'
      +'<div class="msg">'+(!mobile?'<span class="ok">Su PC: accesso con password, nessuno sblocco biometrico</span>'
        :(m?'<span class="ok">Attivo su questo dispositivo</span>':'<span class="warn">Non ancora attivo su questo dispositivo</span>'))
      +(state.support===false?' · <span class="warn">biometria WebAuthn non rilevata</span>':'')
      +(!user?' · <span class="warn">accedi con password per attivarlo</span>':'')+'</div>'
      +deviceHtml()
      +(state.msg?'<div class="msg" role="status">'+esc(state.msg)+'</div>':'')
      +(!m&&state.lastError&&state.lastError!==state.msg?'<div class="msg warn" role="alert">Ultimo tentativo: '+esc(state.lastError)+'</div>':'');
    var old=$('v236-passkey-panel');
    if(old){old.innerHTML=html;return;}
    var div=document.createElement('div');div.id='v236-passkey-panel';div.className='v236';div.innerHTML=html;
    sec.insertBefore(div,sec.firstChild);
  }
  window.__v236Timeout=function(v){
    var m=marker();if(m){m.timeoutMinutes=Number(v);saveMarker(m);}
    state.msg='Timeout blocco aggiornato.';touch();state.lastRenderSig='';render();
  };
  window.__v236Register=async function(){
    if(state.busy)return;
    if(!isMobileDevice()){state.msg='Su PC niente impronta/volto: attiva lo sblocco dal telefono. Qui accedi con la password.';state.lastRenderSig='';render();return;}
    state.phase='Verifica biometria del telefono';state.busy=true;state.msg='';render();
    if(!await checkSupport()){state.busy=false;state.phase='';state.msg='Impronta/volto non disponibile in questo browser. Usa Chrome aggiornato e verifica che impronta o volto siano attivi nelle impostazioni del telefono.';rememberError(state.msg);render();return;}
    var user=firebaseUser();if(!user){state.busy=false;state.phase='';state.msg='Sessione scaduta: accedi prima con email e password, poi attiva subito impronta/volto.';rememberError(state.msg);render();return;}
    var label=($('v236-label')&&$('v236-label').value.trim())||'Telefono Vincenzo';
    var timeout=Number(($('v236-timeout')&&$('v236-timeout').value)||15);
    async function createCredential(excludeExisting){
      state.phase='Richiesta registrazione al server';state.lastRenderSig='';render();
      var opt=await api({action:'register-options',displayName:user.displayName||user.email||'Vincenzo Carnicelli'});
      state.phase='Conferma con impronta, volto o PIN sul telefono';state.lastRenderSig='';render();
      var cred=await navigator.credentials.create({publicKey:{
        challenge:b64urlToBytes(opt.challenge),rp:opt.rp,
        user:{id:b64urlToBytes(opt.user.id),name:opt.user.name,displayName:opt.user.displayName},
        pubKeyCredParams:[{type:'public-key',alg:-7},{type:'public-key',alg:-257}],
        authenticatorSelection:{authenticatorAttachment:'platform',residentKey:'preferred',requireResidentKey:false,userVerification:'required'},
        attestation:'none',timeout:60000,
        excludeCredentials:excludeExisting?(opt.excludeCredentials||[]).map(function(c){return{id:b64urlToBytes(c.id),type:'public-key',transports:c.transports||[]};}):[]
      }});
      if(!cred){var e=new Error('Registrazione passkey annullata');e.name='NotAllowedError';throw e;}
      return {opt:opt,cred:cred};
    }
    try{
      var made;
      try{made=await createCredential(true);}
      catch(e){
        /* Passkey già sul telefono ma marker locale perso/verify precedente fallita:
           senza excludeCredentials Android può crearne una nuova collegabile. */
        if(!e||e.name!=='InvalidStateError')throw e;
        state.msg='Passkey già presente sul telefono ma non collegata: creo una nuova registrazione…';render();
        made=await createCredential(false);
      }
      var cred=made.cred,opt=made.opt;
      var transports=[];try{transports=cred.response.getTransports?cred.response.getTransports():[];}catch(e){}
      state.phase='Salvataggio registrazione sul server';state.lastRenderSig='';render();
      var verified=await api({action:'register-verify',challengeId:opt.challengeId,id:cred.id,label:label,transports:transports,
        clientDataJSON:bytesToB64url(cred.response.clientDataJSON),
        attestationObject:bytesToB64url(cred.response.attestationObject)});
      saveMarker({credentialId:verified.credential.id,uid:user.uid,email:user.email||'',label:label,
        deviceType:'mobile',timeoutMinutes:timeout,enabledAt:new Date().toISOString()});
      state.initialChecked=true;touch();rememberError('');state.serverError='';
      state.msg='Fatto: impronta/volto attivo su questo telefono e collegato al server. Prova “Blocca ora”.';
      await window.__v236List(true);
    }catch(e){state.msg=friendlyError(e,state.phase);rememberError(state.msg);}
    state.busy=false;state.phase='';state.lastRenderSig='';render();
  };
  window.__v236Unlock=async function(fromLogin,manual){
    if(!isMobileDevice()){hideLockIfDesktop();window.__v236PasswordFallback();return;}
    var m=marker();if(!m){toast('Passkey non attiva su questo dispositivo');return;}
    var user=firebaseUser();
    if(!user){
      var msg='Sessione scaduta: accedi una volta con la password, poi l’impronta partirà all’avvio.';
      state.msg=msg;showPasswordLogin(msg);render();return;
    }
    if(m.uid&&m.uid!==user.uid){setLockMsg('Passkey registrata per un altro account: usa la password.');return;}
    /* v259: un tocco manuale non resta mai in coda dietro l'auto-attempt.
       Annulla il tentativo pending (fetch/WebAuthn) e ne avvia uno nuovo
       dentro il gesto dell'utente, come richiede Android/Chrome. */
    if(state.busy){
      if(!manual)return;
      resetUnlockAttempt();
    }
    var attempt=++state.unlockAttempt;
    var controller=(typeof AbortController!=='undefined')?new AbortController():null;
    state.unlockAbort=controller;state.unlockStartedAt=Date.now();state.busy=true;state.passwordFallback=false;
    lock(manual?'Attendo impronta… conferma sul telefono.':'Conferma con impronta, volto o PIN…');
    updateUnlockButtons();render();
    var timeoutError=null;
    var operation=(async function(){
      var opt=await api({action:'auth-options',credentialId:m.credentialId},controller&&controller.signal);
      if(attempt!==state.unlockAttempt)return 'stale';
      var assertion=await navigator.credentials.get({signal:controller&&controller.signal,publicKey:{
        challenge:b64urlToBytes(opt.challenge),rpId:opt.rpId,timeout:15000,userVerification:'required',
        allowCredentials:(opt.allowCredentials||[]).map(function(c){return{id:b64urlToBytes(c.id),type:'public-key',transports:c.transports||[]};})
      }});
      if(attempt!==state.unlockAttempt)return 'stale';
      if(!assertion)throw new Error('Sblocco annullato');
      await api({action:'auth-verify',challengeId:opt.challengeId,id:assertion.id,
        clientDataJSON:bytesToB64url(assertion.response.clientDataJSON),
        authenticatorData:bytesToB64url(assertion.response.authenticatorData),
        signature:bytesToB64url(assertion.response.signature)},controller&&controller.signal);
      return attempt!==state.unlockAttempt?'stale':'ok';
    })();
    try{
      var result=await Promise.race([operation,new Promise(function(resolve,reject){
        state.unlockTimer=setTimeout(function(){
          timeoutError=new Error('Tempo scaduto per l’impronta (15 secondi). Tocca di nuovo per riprovare oppure accedi con utente e password.');
          timeoutError.name='TimeoutError';reject(timeoutError);
        },15000);
      })]);
      if(result==='stale'||attempt!==state.unlockAttempt)return;
      var ls=$('login-screen');if(ls)ls.style.display='none';
      state.msg='Sblocco riuscito con impronta/volto.';rememberError('');
      unlockUi();
    }catch(e){
      if(attempt!==state.unlockAttempt)return;
      if(e&&e.name==='AbortError'&&!timeoutError)return;
      var timedOut=!!timeoutError||(e&&e.name==='TimeoutError');
      var gestureBlocked=e&&e.name==='NotAllowedError'&&!manual;
      var msg=timedOut?timeoutError.message:(gestureBlocked?'Tocca il pulsante grande e conferma con impronta, volto o PIN.'
        :(e&&e.name==='NotAllowedError'?'Impronta annullata o non riconosciuta: accedi con utente e password, oppure riprova con il pulsante impronta.':friendlyError(e,'lo sblocco')+' Accedi con utente e password oppure riprova con impronta.'));
      state.msg=msg;if(!gestureBlocked)rememberError(msg);
      /* Reset prima del fallback: pulsante login subito cliccabile. */
      state.busy=false;state.unlockStartedAt=0;updateUnlockButtons();
      if(!gestureBlocked){state.passwordFallback=true;showPasswordLogin(msg);}
      else{lock(msg);if(fromLogin&&typeof window._loginSetError==='function')window._loginSetError(msg,'warning');}
    }finally{
      if(attempt===state.unlockAttempt){
        if(state.unlockTimer){clearTimeout(state.unlockTimer);state.unlockTimer=null;}
        state.unlockAbort=null;state.unlockStartedAt=0;state.busy=false;updateUnlockButtons();
        if(state.locked&&!state.passwordFallback)lock(state.msg);
        state.lastRenderSig='';render();updateUnlockButtons();
      }
    }
  };
  window.__v236PasswordFallback=function(){
    if(state.busy&&state.unlockStartedAt)resetUnlockAttempt();
    state.passwordFallback=true;state.initialChecked=true;state.startupGate=false;
    var el=$('v236-lock');if(el)el.style.display='none';state.locked=false;state.lockWasVisible=false;
    var ls=$('login-screen');if(ls){ls.style.display='flex';ls.style.visibility='visible';}
    var m=marker(),eu=$('login-user');if(eu&&m&&m.email)eu.value=m.email;
    var ep=$('login-pwd');if(ep)setTimeout(function(){ep.focus();},80);
    if(typeof window._loginSetError==='function')window._loginSetError('Accedi con la password per continuare.','info');
  };
  window.__v236List=async function(silent){
    if(state.busy&&!silent)return;
    try{
      var m=marker(),d=await api({action:'list',currentId:m&&m.credentialId||''});
      state.devices=d.credentials||[];state.serverChecked=true;state.serverError='';
      if(!silent)state.msg='Elenco dispositivi aggiornato dal server.';
    }catch(e){state.serverChecked=true;state.serverError=friendlyError(e,'la verifica dei dispositivi sul server');if(!silent)state.msg=state.serverError;}
    state.lastRenderSig='';render();
  };
  window.__v236Revoke=async function(id){
    if(state.busy||!window.confirm('Revocare la passkey di questo dispositivo? Non potrà più sbloccare il gestionale.'))return;
    state.busy=true;render();
    try{
      await api({action:'revoke',credentialId:id});
      var m=marker();if(m&&m.credentialId===id){saveMarker(null);unlockUi();}
      state.msg='Dispositivo revocato.';
      await window.__v236List(true);
    }catch(e){state.msg=friendlyError(e);}
    state.busy=false;state.lastRenderSig='';render();
  };
  window.__v236DisableLocal=function(){
    if(!window.confirm('Disattivare impronta/volto solo su questo telefono? La passkey resterà revocabile dall’elenco dispositivi.'))return;
    saveMarker(null);unlockUi();state.msg='Sblocco biometrico disattivato su questo telefono.';state.lastRenderSig='';render();
  };
  window.__v236LockNow=function(){if(!canBiometricLock()){hideLockIfDesktop();return;}touch();lock('Blocco manuale attivo.');};
  ['pointerdown','keydown','touchstart'].forEach(function(ev){
    document.addEventListener(ev,function(e){
      if(e.target&&e.target.closest&&e.target.closest('#v236-lock'))return;
      if(e.target&&e.target.id==='login-btn')state.passwordLoginAt=Date.now();
      touch();
    },{passive:true,capture:true});
  });
  document.addEventListener('visibilitychange',function(){
    if(document.visibilityState==='hidden'){try{sessionStorage.setItem('v236_hidden_at',String(Date.now()));}catch(e){}return;}
    var hiddenAt=0;try{hiddenAt=Number(sessionStorage.getItem('v236_hidden_at')||0);}catch(e){}
    var mins=timeoutMinutes();
    if(canBiometricLock()&&firebaseUser()&&!loginVisible()&&mins>0&&hiddenAt&&Date.now()-hiddenAt>mins*60000)lock('Bloccato dopo inattività.');
    render();
  });
  function hookAuth(){
    if(state.authHooked)return;
    try{
      var auth=window.firebase&&firebase.auth&&firebase.auth();
      if(!auth||!auth.onAuthStateChanged)return;
      state.authHooked=true;
      auth.onAuthStateChanged(function(user){
        state.authResolved=true;
        if(user){ensureFirebasePersistence();restoreAppSession(user);refreshAppSession(user);}
        if(user&&isMobileDevice()&&marker()&&!state.initialChecked&&!state.passwordFallback&&Date.now()-state.passwordLoginAt>=20000){
          state.startupGate=true;lock('Sessione attiva: conferma con impronta per entrare.');
          if(!state.autoTried){state.autoTried=true;setTimeout(function(){window.__v236Unlock();},80);}
        }else if(!user&&state.startupGate&&!state.passwordFallback){
          showPasswordLogin('Sessione Firebase chiusa: l’impronta è disattivata finché non accedi una volta con utente e password. Dopo il login resterà attiva all’avvio.');
        }
      });
    }catch(e){}
  }
  function tick(){
    hideLockIfDesktop();wrapFirebaseLogin();ensureFirebasePersistence();hookAuth();
    var visible=loginVisible(),user=firebaseUser(),m=isMobileDevice()?marker():null;
    if(user){restoreAppSession(user);refreshAppSession(user);}
    /* v257: sul telefono registrato niente email/password all'avvio.
       Schermata impronta subito, anche mentre Firebase ripristina sessione. */
    if(m&&state.support!==false&&!state.initialChecked&&!state.passwordFallback&&Date.now()-state.passwordLoginAt>=20000){
      state.startupGate=true;
      lock(state.busy&&state.unlockStartedAt?'Attendo impronta… conferma sul telefono.':(user?'Sessione attiva: conferma con impronta per entrare.':'Verifica sessione in corso…'));
      if(user&&!state.autoTried){state.autoTried=true;setTimeout(function(){window.__v236Unlock();},80);}
      else if(!user&&state.authResolved){showPasswordLogin('Sessione Firebase chiusa: l’impronta è disattivata finché non accedi una volta con utente e password. Dopo il login resterà attiva all’avvio.');}
      else if(!user&&Date.now()-state.startedAt>12000){setLockMsg('Verifica sessione lenta: tocca per impronta oppure usa la password.');}
    }
    if(state.prevLoginVisible&&!visible&&user){
      if(Date.now()-state.passwordLoginAt<20000){state.initialChecked=true;state.startupGate=false;touch();}
      else if(m&&!state.initialChecked){state.initialChecked=true;lock('Sessione ripristinata: conferma con impronta per entrare.');if(!state.autoTried){state.autoTried=true;setTimeout(function(){window.__v236Unlock();},80);}}
    }
    if(!visible&&user&&m&&state.locked===false&&state.startupGate&&!state.autoTried){
      state.autoTried=true;lock('Sessione attiva: conferma con impronta per entrare.');setTimeout(function(){window.__v236Unlock();},80);
    }
    state.prevLoginVisible=visible;
    var mins=timeoutMinutes();
    if(m&&user&&!visible&&!state.locked&&state.initialChecked&&mins>0&&Date.now()-lastActivity()>mins*60000)lock('Bloccato dopo inattività.');
    render();
  }
  checkSupport().then(function(ok){state.lastRenderSig='';if(!ok&&state.startupGate)showPasswordLogin('Impronta non disponibile: accedi con utente e password.');tick();});
  tick();touch();
  var tries=0,iv=setInterval(function(){tick();if(++tries>=160)clearInterval(iv);},250);
  setInterval(tick,15000);
  console.info('[v260] Firebase LOCAL prima del login; sessione app rinnovata; impronta nascosta se Firebase chiuso');
})();

/* ═══ v237: accesso mobile diretto a impronta/volto ═══
   Vincenzo sul telefono non trovava Backup: la voce è ora in cima al
   menu mobile Altro e porta direttamente al pannello passkey v236. */
(function(){
  if(window.__v237BiometricMobilePatch) return; window.__v237BiometricMobilePatch=true;
  function scrollToPanel(){
    var tries=0;
    var timer=setInterval(function(){
      tries++;
      var panel=document.getElementById('v236-passkey-panel');
      var sec=document.getElementById('sec-backup');
      if(panel&&sec&&sec.classList.contains('active')){
        clearInterval(timer);
        panel.scrollIntoView({behavior:'smooth',block:'start'});
        var oldOutline=panel.style.outline,oldOffset=panel.style.outlineOffset;
        panel.style.outline='3px solid #C9A84C';
        panel.style.outlineOffset='3px';
        setTimeout(function(){panel.style.outline=oldOutline;panel.style.outlineOffset=oldOffset;},1800);
      }else if(tries>=20){
        clearInterval(timer);
      }
    },150);
  }
  window.__v237OpenBiometric=function(){
    try{if(typeof window.mobMoreClose==='function')window.mobMoreClose();}catch(e){}
    if(typeof window.mobApriDesktop==='function'){
      window.mobApriDesktop('backup');
    }else{
      document.body.classList.add('force-desktop');
      document.body.classList.remove('force-mobile');
      try{localStorage.setItem('_mobForce','desktop');}catch(e){}
      try{if(typeof window.go==='function')window.go('backup');}catch(e){}
    }
    scrollToPanel();
  };
  function ensureMenuItem(){
    document.querySelectorAll('#sec-dashboard #v237-biometric-menu,#sec-immobili #v237-biometric-menu,#sec-clienti #v237-biometric-menu')
      .forEach(function(el){el.remove();});
    var grid=document.querySelector('#mob-more-panel .mob-more-grid');
    if(!grid||document.getElementById('v237-biometric-menu'))return !!grid;
    var btn=document.createElement('button');
    btn.type='button';
    btn.id='v237-biometric-menu';
    btn.className='mob-more-item';
    btn.setAttribute('data-mob-section','impronta-volto');
    btn.setAttribute('title','Attiva o gestisci sblocco con impronta o volto');
    btn.setAttribute('aria-label','Impronta / volto');
    btn.onclick=function(){window.__v237OpenBiometric();};
    btn.innerHTML='<div class="mob-more-icon" style="background:linear-gradient(135deg,#FEF3C7,#FDE68A);color:#92400E;">'
      +'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
      +'<path d="M12 11a3 3 0 0 1 3 3c0 2.5-.5 4.5-1.5 6"/><path d="M9 14a3 3 0 0 1 6 0c0 3-.7 5.3-2 7"/>'
      +'<path d="M6.3 8.7A8 8 0 0 1 20 12c0 2-.2 4-.7 5.7"/><path d="M4.7 15.3c-.5-1-.7-2.1-.7-3.3a8 8 0 0 1 2-5.3"/>'
      +'<path d="M12 8a4 4 0 0 1 4 4c0 3.5-.8 6.2-2.4 8.2"/><path d="M8 12a4 4 0 0 1 1.2-2.8"/>'
      +'</svg></div><span>Impronta / volto</span>';
    grid.insertBefore(btn,grid.firstChild);
    return true;
  }
  ensureMenuItem();
  var tries=0,timer=setInterval(function(){
    if(ensureMenuItem()||++tries>=40)clearInterval(timer);
  },250);
  document.addEventListener('click',function(e){
    if(e.target&&e.target.closest&&e.target.closest('#mob-nav-more-btn'))setTimeout(ensureMenuItem,0);
  },true);
  console.info('[v237] Voce mobile Impronta / volto pronta nel menu Altro');
})();

/* ═══ v238: menu mobile Altro mai tagliato in alto ═══
   Lo sheet aveva bottom fisso ma nessuna altezza massima: con molte voci
   cresceva oltre il viewport e nascondeva handle, titolo e prima riga.
   Ora resta dentro safe-area + bottom nav e scorre solo la griglia. */
(function(){
  if(window.__v238MobileMoreSheetPatch) return; window.__v238MobileMoreSheetPatch=true;
  var style=document.createElement('style');
  style.id='v238-mobile-more-sheet-style';
  style.textContent=[
    '#mob-more-panel{',
    '  box-sizing:border-box;',
    '  bottom:calc(82px + env(safe-area-inset-bottom,0px)) !important;',
    '  max-height:calc(100dvh - 96px - env(safe-area-inset-top,0px) - env(safe-area-inset-bottom,0px)) !important;',
    '  overflow:hidden !important;',
    '  overscroll-behavior:contain;',
    '  padding:0 8px calc(8px + env(safe-area-inset-bottom,0px)) !important;',
    '}',
    '#mob-more-panel.open{display:flex !important;flex-direction:column !important;}',
    '#mob-more-panel>.mob-action-handle{',
    '  position:sticky;top:0;z-index:3;flex:0 0 auto;',
    '  width:44px;height:5px;border-radius:999px;background:#CBD5E1;',
    '  margin:9px auto 4px;',
    '}',
    '#mob-more-panel>.mob-action-title{',
    '  position:sticky;top:18px;z-index:3;flex:0 0 auto;',
    '  background:inherit;text-align:center;font-weight:800;color:#0F172A;',
    '  padding:2px 8px 8px;',
    '}',
    'body.dark-mode #mob-more-panel>.mob-action-title{color:#F8FAFC;}',
    '#mob-more-panel>.mob-more-grid{',
    '  flex:1 1 auto;min-height:0;overflow-y:auto;overflow-x:hidden;',
    '  -webkit-overflow-scrolling:touch;overscroll-behavior:contain;',
    '  scrollbar-gutter:stable;',
    '  padding:8px 8px 14px !important;',
    '}',
    '#mob-more-panel>.mob-more-grid>.mob-more-item{min-width:0;}',
    '#mob-more-panel>div:last-child{',
    '  position:sticky;bottom:0;z-index:3;flex:0 0 auto;',
    '  background:inherit;padding:6px 4px calc(4px + env(safe-area-inset-bottom,0px)) !important;',
    '  box-shadow:0 -10px 18px rgba(255,255,255,.92);',
    '}',
    'body.dark-mode #mob-more-panel>div:last-child{box-shadow:0 -10px 18px rgba(17,28,46,.94);}',
    '@media (max-height:700px){',
    '  #mob-more-panel{bottom:calc(76px + env(safe-area-inset-bottom,0px)) !important;',
    '    max-height:calc(100dvh - 88px - env(safe-area-inset-top,0px) - env(safe-area-inset-bottom,0px)) !important;}',
    '  #mob-more-panel>.mob-more-grid{gap:8px;padding-top:4px !important;}',
    '  #mob-more-panel .mob-more-icon{width:44px;height:44px;}',
    '}'
  ].join('\n');
  (document.head||document.documentElement).appendChild(style);

  function resetSheetScroll(){
    var panel=document.getElementById('mob-more-panel');
    if(!panel||!panel.classList.contains('open'))return;
    var grid=panel.querySelector('.mob-more-grid');
    panel.scrollTop=0;
    if(grid)grid.scrollTop=0;
  }
  document.addEventListener('click',function(e){
    if(e.target&&e.target.closest&&e.target.closest('#mob-nav-more-btn')){
      requestAnimationFrame(resetSheetScroll);
      setTimeout(resetSheetScroll,60);
    }
  },true);
  var panel=document.getElementById('mob-more-panel');
  if(panel&&window.MutationObserver){
    new MutationObserver(function(){resetSheetScroll();})
      .observe(panel,{attributes:true,attributeFilter:['class']});
  }
  console.info('[v238] Menu mobile Altro contenuto nel viewport con scroll interno');
})();

/* ═══ v239: spazi compatti nelle sezioni modificate v225–v238 ═══
   Causa principale dello screenshot Backup: i pannelli usavano la classe
   generica .main per la colonna testo; nel gestionale .main è però il
   layout principale con min-height:100vh. Ogni riga diventava alta quanto
   lo schermo. Qui la collisione viene neutralizzata solo dentro pannelli
   e sezioni modificate, senza toccare Dashboard/Immobili/Clienti. */
(function(){
  if(window.__v239CompactPatch) return; window.__v239CompactPatch=true;
  var style=document.createElement('style');
  style.id='v239-compact-style';
  style.textContent=[
    /* Collisione .main: mai altezza viewport dentro card/righe */
    '.v225 .main,.v226 .main,.v227 .main,.v228-panel .main,.v231 .main,.v232 .main,.v233 .main,.v234 .main,.v235-strip .main,.v236 .main,#ce-wrap .ce-rd-row .main{',
    '  display:block !important;flex:1 1 auto !important;min-height:0 !important;height:auto !important;',
    '  margin:0 !important;background:transparent !important;min-width:0;overflow-wrap:anywhere;',
    '}',
    /* Pannelli aggiunti: altezza = contenuto */
    '.v225,.v226,.v227,.v228-panel,.v231,.v232,.v233,.v234,.v235-strip,.v236{',
    '  height:auto !important;min-height:0 !important;align-self:start;',
    '  margin-bottom:8px !important;padding:9px 11px !important;line-height:1.35;',
    '}',
    '.v225 h3,.v226 h3,.v227 h3,.v228-panel h3,.v231 h3,.v233 h3,.v236 h3{margin:0 !important;line-height:1.2}',
    '.v225 .sub,.v226 .sub,.v227 .sub,.v231 .sub,.v233 .sub,.v234 .sub,.v236 .sub{margin:2px 0 6px !important;line-height:1.3}',
    '.v225-grid,.v226-grid,.v227-grid{align-items:start !important;gap:6px !important}',
    '.v225-box,.v226-box,.v227-box{height:auto !important;min-height:0 !important;align-self:start;padding:7px 9px !important}',
    '.v225-row,.v226-row,.v227-row,.v228-row,.v231-row,.v234-row,.v236-device{',
    '  height:auto !important;min-height:0 !important;align-items:flex-start !important;',
    '  gap:6px !important;padding:5px 0 !important;line-height:1.3;',
    '}',
    '.v225 .meta,.v226 .meta,.v227 .meta,.v228-row .meta,.v231 .meta,.v232 .meta,.v234 .meta{line-height:1.3;margin-top:1px}',
    '.v225-filters,.v226 .tools,.v227 .tools,.v228-tools,.v231-tools,.v233-tools,.v234-tools,.v236-tools{',
    '  gap:6px !important;margin:5px 0 !important;align-items:center;',
    '}',
    '.v228-kpis,.v231-kpis,.v234-kpis{gap:5px !important;margin:5px 0 !important}',
    '.v228-empty,.v231-empty,.v234-empty{height:auto !important;min-height:0 !important;padding:8px 10px !important}',
    '.v233 .msg,.v236 .msg{margin-top:6px !important}',
    '.v233-link{margin-top:7px !important;gap:8px !important}',
    '.v226 textarea{min-height:44px !important}',
    /* Backup/Sicurezza/passkey: niente stretch tra card affiancate */
    '#sec-backup .bk-griglia{align-items:start !important;gap:10px !important}',
    '#sec-backup .bk-griglia>.card{height:auto !important;min-height:0 !important;align-self:start;margin:0 !important}',
    '#sec-backup .card-header{padding:9px 12px !important}',
    '#sec-backup .card-body{height:auto !important;min-height:0 !important;padding:11px 12px !important;gap:9px !important}',
    '#sec-backup .card-body p{line-height:1.45 !important}',
    '#v225-sicurezza,#v236-passkey-panel{max-width:none}',
    /* Sezioni modificate: card e contenitori a contenuto */
    '#sec-opportunita .card,#sec-lead-web .card,#sec-richieste .card,#sec-pratiche .card,#sec-visite .card,#sec-provvigioni .card,#sec-fatture .card{',
    '  height:auto !important;min-height:0 !important;margin-bottom:10px !important;',
    '}',
    '#sec-opportunita .card-header,#sec-lead-web .card-header,#sec-richieste .card-header,#sec-pratiche .card-header,#sec-visite .card-header,#sec-provvigioni .card-header,#sec-fatture .card-header{padding:9px 12px !important}',
    '#sec-opportunita .card-body,#sec-lead-web .card-body,#sec-richieste .card-body,#sec-pratiche .card-body,#sec-visite .card-body,#sec-provvigioni .card-body,#sec-fatture .card-body{',
    '  height:auto !important;min-height:0 !important;padding:11px 12px !important;',
    '}',
    '#sec-lead-web .stats-grid,#sec-richieste .stats-grid,#sec-pratiche .stats-grid,#sec-visite .stats-grid{align-items:start !important;gap:8px !important;margin-bottom:10px !important}',
    '#sec-lead-web .stat-card,#sec-richieste .stat-card,#sec-pratiche .stat-card,#sec-visite .stat-card{height:auto !important;min-height:0 !important;align-self:start;padding:12px !important}',
    '#sec-opportunita{padding-bottom:12px}',
    '.v234-access{margin-bottom:6px !important}',
    /* Bilancio: colonne e riepiloghi non si allungano per pareggiare */
    '#ce-wrap .ce-grid{align-items:start !important}',
    '#ce-wrap .ce-col{height:auto !important;min-height:0 !important;align-self:start}',
    '#ce-wrap .ce-fine{margin-top:8px !important}',
    '#ce-wrap .ce-kpi{align-items:start !important;gap:8px !important;margin-bottom:10px !important}',
    '#ce-wrap .ce-card,#ce-wrap .ce-rd-card{height:auto !important;min-height:0 !important;align-self:start;padding:10px 12px !important}',
    '#ce-wrap .ce-rd{margin-bottom:6px !important}',
    '#ce-wrap .ce-rd-groups{margin:5px 0 !important}',
    '#ce-wrap .ce-rd-group{padding:5px 10px !important}',
    '#ce-wrap .ce-rd-row{padding:4px 0 !important;align-items:flex-start !important}',
    '#ce-wrap .ce-rd-nav{margin:5px 0 !important}',
    '#ce-wrap .ce-rd-actions{gap:6px !important;margin:6px 0 !important}',
    /* Menu Altro: voci compatte, resta lo scroll v238 */
    '#mob-more-panel>.mob-more-grid{gap:8px !important;padding:6px 8px 10px !important}',
    '#mob-more-panel .mob-more-item{height:auto !important;min-height:0 !important;padding:7px 4px !important;gap:5px !important}',
    '@media(max-width:640px){',
    '  .v225,.v226,.v227,.v228-panel,.v231,.v232,.v233,.v234,.v235-strip,.v236{padding:8px 9px !important;margin-bottom:7px !important}',
    '  .v225-row .main,.v226-row .main,.v227 .main,.v228-row .main,.v231-row .main,.v234-row .main,.v236-device .main{min-width:0 !important}',
    '  #sec-backup .bk-griglia{gap:8px !important}',
    '  #sec-backup .card-body,#sec-opportunita .card-body,#sec-lead-web .card-body,#sec-richieste .card-body,#sec-pratiche .card-body,#sec-visite .card-body{padding:10px !important}',
    '  #ce-wrap .ce-card,#ce-wrap .ce-rd-card{padding:9px 10px !important}',
    '}'
  ].join('\n');
  (document.head||document.documentElement).appendChild(style);
  console.info('[v239] Spazi compatti: collisione .main corretta in Backup e sezioni modificate');
})();

/* v240 Gobbo immobile: copione da scheda, registrazione robusta mobile.
   Override di mobApriGobbo (index.html) senza toccare Dashboard/Immobili/Clienti. */
(function(){
  if(window.__v240GobboPatch) return; window.__v240GobboPatch=true;
  var LS='v240-gobbo-bozza', IDB='v240-gobbo', STORE='clip';
  var S=null; /* stato sessione */

  function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  function norm(s){return String(s||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');}
  function slug(s){return norm(s).replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'')||'immobile';}
  function num(v){var n=parseFloat(String(v==null?'':v).replace(/\./g,'').replace(',','.'));return isFinite(n)&&n>0?n:0;}
  function txt(v){var s=String(v==null?'':v).trim();return /^(no|assente|nessuno|nessuna|-|\/)$/i.test(s)?'':s;}
  function si(v){return /^(si|sì|yes|true|1|presente)$/i.test(String(v==null?'':v).trim())||v===true;}
  function toast(m){try{if(typeof window.mobToast==='function')window.mobToast(m);else if(typeof window.showToast==='function')window.showToast(m);}catch(e){}}

  function statoEff(im,i){
    try{if(typeof window.statoImmobileEff==='function')return String(window.statoImmobileEff(im,i)||'').toLowerCase();}catch(e){}
    return String((im&&im.stato)||'').toLowerCase();
  }
  function attivi(){
    var D=window.D||{}, out=[];
    (Array.isArray(D.immobili)?D.immobili:[]).forEach(function(im,i){
      if(!im||im.eliminato||im.eliminata||im.archiviato) return;
      var st=statoEff(im,i);
      if(['venduto','archiviato','affittato','chiuso','non attivo'].indexOf(st)>=0) return;
      out.push({im:im,idx:i,uuid:String(im.uuid||('idx:'+i)),stato:st||'attivo'});
    });
    return out;
  }
  function label(x){var im=x.im;return [(im.ref?'Ref. '+im.ref:''),im.tipo,im.comune,im.zona].filter(Boolean).join(' · ')||'Immobile';}
  function zonaSicura(im){
    var z=txt(im.zona); if(!z) return '';
    if(/^(via|viale|corso|piazza|strada|contrada|c\.da)\b/i.test(z)) return ''; /* via/civico: fuori dal social */
    return z.replace(/\s+\d+[a-z]?\s*$/i,'').replace(/€\s*[\d.,]+/g,'').trim();
  }
  function pertinenze(im,usati){
    var p=[];
    function add(cond,nome,labelU){if(cond){p.push(nome);usati.push(labelU||nome);}}
    add(!!txt(im.terrazza),'terrazza'+(num(im.terrazza)?' di '+num(im.terrazza)+' metri quadrati':''),'terrazza');
    add(!!txt(im.giardino),'giardino'+(num(im.giardino)?' di '+num(im.giardino)+' metri quadrati':''),'giardino');
    add(!!txt(im.garage),'garage'+(num(im.garage)?' di '+num(im.garage)+' metri quadrati':''),'garage');
    add(si(im.piscina)||!!txt(im.piscina)&&!/^no$/i.test(String(im.piscina)),'piscina');
    add(si(im.ascensore)||/^si|sì$/i.test(String(im.ascensore||'')),'ascensore');
    add(si(im.arredato)||/^si|sì$/i.test(String(im.arredato||'')),'venduto arredato','arredato');
    return p;
  }
  /* Copione solo da campi strutturati: prezzo, indirizzo/civico, proprietario,
     telefono, note e descrizione libera NON entrano mai. */
  function genera(im,durata){
    var usati=[],mancanti=[];
    var tipo=txt(im.tipo)||'immobile'; if(!txt(im.tipo))mancanti.push('tipo');
    var comune=txt(im.comune); if(comune)usati.push('comune');else mancanti.push('comune');
    var zona=zonaSicura(im); if(zona)usati.push('zona');else mancanti.push('zona');
    var mq=num(im.mq||im.superficie); if(mq)usati.push('mq');else mancanti.push('mq');
    var locali=num(im.locali),camere=num(im.camere),bagni=num(im.bagni);
    if(locali)usati.push('locali');else mancanti.push('locali');
    if(camere)usati.push('camere');else mancanti.push('camere');
    if(bagni)usati.push('bagni');else mancanti.push('bagni');
    var piano=txt(im.piano); if(piano)usati.push('piano');else mancanti.push('piano');
    var cond=txt(im.condizioni); if(cond)usati.push('condizioni');
    var energia=txt(im.energia); if(energia)usati.push('classe energetica');else mancanti.push('classe energetica');
    var mare=txt(im.mare); if(mare)usati.push('vista/mare');
    var esp=txt(im.esposizione); if(esp)usati.push('esposizione');
    var risc=txt(im.riscaldamento); if(risc)usati.push('riscaldamento');
    var cucina=txt(im.cucina); if(cucina)usati.push('cucina');
    var anno=num(im.anno); if(anno)usati.push('anno');
    var distMare=im.distanze?num(im.distanze.mare):0; if(distMare)usati.push('distanza mare');
    var pert=pertinenze(im,usati);
    if(!pert.length)mancanti.push('pertinenze (terrazza/giardino/garage)');

    var dove=(comune?(/^[aeiou]/i.test(comune)?' ad ':' a ')+comune:'')+(zona?', zona '+zona:'');
    var frasi=[];
    frasi.push('Oggi vi porto a vedere '+( /^(a|e|i|o|u)/i.test(tipo)?'un ':'un ')+tipo.toLowerCase()+dove+'.');
    var dati=[];
    if(mq)dati.push(mq+' metri quadrati');
    if(locali)dati.push(locali+(locali===1?' locale':' locali'));
    if(camere)dati.push(camere+(camere===1?' camera':' camere'));
    if(bagni)dati.push(bagni+(bagni===1?' bagno':' bagni'));
    if(dati.length)frasi.push('Parliamo di '+dati.join(', ')+'.');
    if(piano)frasi.push('Si trova al piano '+String(piano).toLowerCase()+(pert.indexOf('ascensore')>=0?', con ascensore':'')+'.');
    if(cucina)frasi.push('La cucina è '+cucina.toLowerCase()+'.');
    var pertSenzaAsc=pert.filter(function(p){return p!=='ascensore';});
    if(pertSenzaAsc.length)frasi.push('Tra i punti forti: '+pertSenzaAsc.join(', ')+'.');
    if(mare)frasi.push(/mare/i.test(mare)?('E poi: '+mare.toLowerCase()+'.'):('Vista: '+mare.toLowerCase()+'.'));
    if(distMare)frasi.push('Il mare è a circa '+(distMare>=1000?(String(Math.round(distMare/100)/10).replace('.',',')+' chilometri'):(distMare+' metri'))+'.');
    if(cond)frasi.push('Le condizioni sono '+cond.toLowerCase()+'.');
    if(energia)frasi.push('Classe energetica '+energia.toUpperCase()+'.');
    if(esp)frasi.push('Esposizione '+esp.toLowerCase()+'.');
    if(risc)frasi.push('Riscaldamento '+risc.toLowerCase()+'.');
    if(anno)frasi.push('Costruzione del '+anno+'.');
    var cta='Scrivi INFO nei commenti e ti mando prezzo e dettagli in privato.';
    var target={20:48,35:82,60:138}[durata]||82;
    var scelte=[frasi[0]],parole=frasi[0].split(/\s+/).length+cta.split(/\s+/).length;
    for(var i=1;i<frasi.length;i++){
      var w=frasi[i].split(/\s+/).length;
      if(parole+w<=target||scelte.length<2){scelte.push(frasi[i]);parole+=w;}
    }
    if(durata===60&&parole<105){var extra='Se stai cercando casa'+(comune?(/^[aeiou]/i.test(comune)?' ad ':' a ')+comune:' in questa zona')+', questo è uno di quelli da vedere dal vivo, perché dal video non si capisce tutto.';scelte.push(extra);parole+=extra.split(/\s+/).length;}
    scelte.push(cta);
    return {testo:scelte.join('\n'),usati:usati,mancanti:mancanti,parole:parole};
  }
  function caption(im){
    var g=genera(im,35);
    var righe=g.testo.split('\n').filter(function(r){return r.indexOf('Scrivi INFO')<0;});
    var tag=['#CaseNelCilento'];
    if(txt(im.comune))tag.push('#'+slug(im.comune).replace(/-/g,''));
    tag.push('#Frimm','#Immobiliare');
    return righe.join(' ')+'\n\nScrivi INFO nei commenti e ti mando prezzo e dettagli in privato.\n'+tag.join(' ');
  }
  function nomeFile(im,mime){
    var ext=/mp4|mov|quicktime/i.test(mime||'')?'mp4':(/webm/i.test(mime||'')?'webm':'mp4');
    var d=new Date(),p=function(n){return(n<10?'0':'')+n;};
    return 'gobbo-'+slug((im&&im.ref)||'senza-ref')+'-'+slug((im&&im.comune)||'cilento')+'-'+
      d.getFullYear()+p(d.getMonth()+1)+p(d.getDate())+'-'+p(d.getHours())+p(d.getMinutes())+'.'+ext;
  }

  /* IndexedDB: ultima clip / recupero dopo chiusura accidentale */
  function idb(){return new Promise(function(res,rej){
    if(!window.indexedDB)return rej(new Error('IndexedDB non disponibile'));
    var r=indexedDB.open(IDB,1);
    r.onupgradeneeded=function(){r.result.createObjectStore(STORE);};
    r.onsuccess=function(){res(r.result);};r.onerror=function(){rej(r.error);};
  });}
  function idbPut(val){return idb().then(function(db){return new Promise(function(res,rej){
    var tx=db.transaction(STORE,'readwrite');tx.objectStore(STORE).put(val,'last');
    tx.oncomplete=res;tx.onerror=function(){rej(tx.error);};
  });}).catch(function(){});}
  function idbGet(){return idb().then(function(db){return new Promise(function(res){
    var rq=db.transaction(STORE,'readonly').objectStore(STORE).get('last');
    rq.onsuccess=function(){res(rq.result||null);};rq.onerror=function(){res(null);};
  });}).catch(function(){return null;});}
  function idbDel(){return idb().then(function(db){db.transaction(STORE,'readwrite').objectStore(STORE).delete('last');}).catch(function(){});}

  function bozzaSalva(){
    if(!S)return;
    try{localStorage.setItem(LS,JSON.stringify({
      uuid:S.uuid,durata:S.durata,testo:val('v240-testo'),caption:val('v240-caption'),
      velocita:val('v240-velocita'),dimensione:val('v240-dimensione'),facing:S.facing,
      modificato:!!S.modificato,ts:Date.now()
    }));}catch(e){}
  }
  function bozzaLeggi(){try{return JSON.parse(localStorage.getItem(LS)||'null');}catch(e){return null;}}
  function val(id){var e=document.getElementById(id);return e?e.value:'';}
  function setVal(id,v){var e=document.getElementById(id);if(e)e.value=v==null?'':v;}

  var CSS='#v240-gobbo{position:fixed;inset:0;z-index:100001;background:#05080C;display:flex;flex-direction:column;font-family:inherit}'+
  '#v240-gobbo .hd{display:flex;align-items:center;justify-content:space-between;padding:8px 12px;background:#0D1B2A;color:#fff;flex:0 0 auto}'+
  '#v240-gobbo .stage{flex:1;min-height:0;position:relative;background:#000}'+
  '#v240-gobbo video.live{width:100%;height:100%;object-fit:cover;background:#000}'+
  '#v240-prompt{position:absolute;top:3%;left:50%;transform:translateX(-50%);width:82%;max-height:52%;overflow:hidden;background:rgba(0,0,0,.55);border-radius:12px;padding:10px 14px;pointer-events:none;-webkit-mask-image:linear-gradient(to bottom,#000 82%,transparent);mask-image:linear-gradient(to bottom,#000 82%,transparent)}'+
  '#v240-prompt-testo{color:#fff;line-height:1.45;font-weight:600;white-space:pre-wrap;text-align:center}'+
  '#v240-rec{position:absolute;top:10px;left:10px;display:none;align-items:center;gap:6px;background:rgba(0,0,0,.6);color:#fff;border-radius:999px;padding:5px 10px;font-weight:800;font-size:.8rem}'+
  '#v240-rec .dot{width:10px;height:10px;border-radius:50%;background:#EF4444}'+
  '#v240-count{position:absolute;inset:0;display:none;align-items:center;justify-content:center;color:#fff;font-size:96px;font-weight:900;text-shadow:0 4px 24px rgba(0,0,0,.7)}'+
  '#v240-anteprima{display:none;position:absolute;inset:0;background:#000;align-items:center;justify-content:center}'+
  '#v240-anteprima video{max-width:100%;max-height:100%}'+
  '#v240-pannello{background:#0D1B2A;border-top:1px solid rgba(255,255,255,.1);padding:8px 10px calc(8px + env(safe-area-inset-bottom));display:flex;flex-direction:column;gap:7px;max-height:54dvh;overflow:auto;flex:0 0 auto}'+
  '#v240-gobbo input[type=search],#v240-gobbo select,#v240-gobbo textarea{width:100%;background:#152233;color:#fff;border:1px solid rgba(255,255,255,.16);border-radius:8px;padding:8px;font-size:.9rem;font-family:inherit;box-sizing:border-box}'+
  '#v240-gobbo textarea{resize:vertical}'+
  '#v240-gobbo .row{display:flex;gap:7px;align-items:center;flex-wrap:wrap}'+
  '#v240-gobbo .btn{flex:1;min-width:104px;padding:11px 8px;border-radius:10px;border:none;font-weight:700;font-size:.84rem;font-family:inherit;cursor:pointer;background:#1E3A5F;color:#fff}'+
  '#v240-gobbo .btn:disabled{opacity:.45;cursor:not-allowed}'+
  '#v240-gobbo .btn.primary{background:#1D4ED8}#v240-gobbo .btn.rec{background:#DC2626}#v240-gobbo .btn.ok{background:#16A34A}'+
  '#v240-gobbo .seg{flex:1;padding:8px 4px;border-radius:8px;border:1px solid rgba(255,255,255,.2);background:transparent;color:#CBD5E1;font-weight:700;cursor:pointer;font-family:inherit}'+
  '#v240-gobbo .seg.on{background:#F59E0B;color:#111827;border-color:#F59E0B}'+
  '#v240-gobbo .meta{color:#93A5B8;font-size:.74rem;line-height:1.4}'+
  '#v240-gobbo .warn{background:rgba(239,68,68,.16);border:1px solid rgba(239,68,68,.55);color:#FECACA;border-radius:8px;padding:8px 10px;font-size:.8rem;font-weight:700;line-height:1.4}'+
  '#v240-gobbo .info{background:rgba(245,158,11,.14);border:1px solid rgba(245,158,11,.5);color:#FDE68A;border-radius:8px;padding:8px 10px;font-size:.8rem;line-height:1.4}'+
  '#v240-gobbo label{color:#93A5B8;font-size:.74rem}';

  window.mobApriGobbo=function(){
    if(S){toast('Il gobbo è già aperto');return;}
    var b=bozzaLeggi()||{};
    S={stream:null,rec:null,chunks:[],mime:'',blob:null,scrollTimer:null,timer:null,
       registrando:false,counting:false,facing:b.facing||'user',uuid:b.uuid||'',
       durata:[20,35,60].indexOf(b.durata)>=0?b.durata:35,modificato:!!b.modificato,
       noAudio:false,inizio:0,lista:attivi()};
    var st=document.createElement('style');st.id='v240-style';st.textContent=CSS;document.head.appendChild(st);
    var ov=document.createElement('div');ov.id='v240-gobbo';
    ov.innerHTML=
    '<div class="hd"><b>🎤 Gobbo immobile</b><button id="v240-chiudi" class="btn" style="flex:0 0 auto;min-width:0;padding:7px 12px">Chiudi</button></div>'+
    '<div class="stage"><video id="v240-video" class="live" autoplay muted playsinline></video>'+
      '<div id="v240-prompt"><div id="v240-prompt-testo"></div></div>'+
      '<div id="v240-rec"><span class="dot"></span>REC <span id="v240-timer">00:00</span></div>'+
      '<div id="v240-count"></div>'+
      '<div id="v240-anteprima"><video id="v240-player" controls playsinline></video></div></div>'+
    '<div id="v240-pannello">'+
      '<div id="v240-alert"></div>'+
      '<div class="row"><input id="v240-cerca" type="search" placeholder="Cerca immobile: ref, comune, zona, tipo…" style="flex:1"></div>'+
      '<select id="v240-immobile" aria-label="Immobile"></select>'+
      '<div class="row" id="v240-durate">'+[20,35,60].map(function(d){return '<button type="button" class="seg'+(S.durata===d?' on':'')+'" data-durata="'+d+'">'+d+' sec</button>';}).join('')+
      '<button id="v240-genera" class="btn primary" style="flex:1.4">✨ Genera copione</button></div>'+
      '<div id="v240-dati" class="meta"></div>'+
      '<textarea id="v240-testo" rows="4" placeholder="Copione da leggere (modificabile)…"></textarea>'+
      '<div class="row"><label>Velocità</label><input id="v240-velocita" type="range" min="10" max="120" value="'+esc(b.velocita||40)+'" style="flex:1;min-width:70px">'+
      '<label>Testo</label><input id="v240-dimensione" type="range" min="14" max="30" value="'+esc(b.dimensione||19)+'" style="flex:1;min-width:70px"></div>'+
      '<textarea id="v240-caption" rows="3" placeholder="Caption pronta (senza prezzo)…"></textarea>'+
      '<div class="row"><button id="v240-copia-caption" class="btn">📋 Copia caption</button>'+
      '<button id="v240-scroll" class="btn">▶️ Scorri testo</button></div>'+
      '<div id="v240-azioni" class="row"></div>'+
    '</div>';
    document.body.appendChild(ov);S.overlay=ov;
    renderLista('');
    if(b.testo)setVal('v240-testo',b.testo);
    if(b.caption)setVal('v240-caption',b.caption);
    aggiornaPrompt();renderAzioni();aggiornaDati(false);
    document.getElementById('v240-chiudi').addEventListener('click',chiudi);
    document.getElementById('v240-cerca').addEventListener('input',function(){renderLista(this.value);});
    document.getElementById('v240-immobile').addEventListener('change',function(){
      S.uuid=this.value;S.modificato=false;aggiornaDati(true);bozzaSalva();
    });
    Array.prototype.forEach.call(document.querySelectorAll('#v240-durate .seg'),function(btn){
      btn.addEventListener('click',function(){
        S.durata=Number(btn.getAttribute('data-durata'));
        Array.prototype.forEach.call(document.querySelectorAll('#v240-durate .seg'),function(x){x.classList.toggle('on',x===btn);});
        if(sel())generaInUI(false);bozzaSalva();
      });
    });
    document.getElementById('v240-genera').addEventListener('click',function(){generaInUI(true);});
    document.getElementById('v240-testo').addEventListener('input',function(){S.modificato=true;aggiornaPrompt();bozzaSalva();});
    document.getElementById('v240-caption').addEventListener('input',bozzaSalva);
    document.getElementById('v240-velocita').addEventListener('input',bozzaSalva);
    document.getElementById('v240-dimensione').addEventListener('input',function(){aggiornaPrompt();bozzaSalva();});
    document.getElementById('v240-scroll').addEventListener('click',function(){toggleScroll();});
    document.getElementById('v240-copia-caption').addEventListener('click',copiaCaption);
    idbGet().then(function(rec){
      if(!S||!rec||!rec.blob)return;
      S.recovery=rec;
      alertBox('info','📼 Clip precedente recuperata ('+esc(rec.nome||'video')+'). '+
        '<button id="v240-recupera" class="btn ok" style="min-width:0;padding:6px 10px">Apri clip</button> '+
        '<button id="v240-scarta" class="btn" style="min-width:0;padding:6px 10px">Scarta</button>');
      var r=document.getElementById('v240-recupera'),d=document.getElementById('v240-scarta');
      if(r)r.addEventListener('click',function(){
        S.blob=rec.blob;S.mime=rec.mime||rec.blob.type||'';S.nomeRecuperato=rec.nome||'';
        if(rec.uuid)S.uuid=rec.uuid;mostraAnteprima();alertBox('','');
      });
      if(d)d.addEventListener('click',function(){idbDel();alertBox('','');});
    });
  };

  function sel(){return S?S.lista.filter(function(x){return x.uuid===S.uuid;})[0]||null:null;}
  function renderLista(q){
    var s=document.getElementById('v240-immobile');if(!s)return;
    var nq=norm(q);
    var rows=S.lista.filter(function(x){
      if(!nq)return true;
      return norm([x.im.ref,x.im.tipo,x.im.comune,x.im.zona].join(' ')).indexOf(nq)>=0;
    });
    s.innerHTML='<option value="">— Testo libero (nessun immobile) —</option>'+rows.map(function(x){
      return '<option value="'+esc(x.uuid)+'"'+(x.uuid===S.uuid?' selected':'')+'>'+esc(label(x))+(x.stato==='proposta'?' · in proposta':'')+'</option>';
    }).join('');
    if(S.uuid&&!rows.some(function(x){return x.uuid===S.uuid;}))s.value='';
  }
  function aggiornaDati(generaSeVuoto){
    var el=document.getElementById('v240-dati'),x=sel();
    if(!el)return;
    if(!x){el.textContent=S.lista.length?('Immobili attivi disponibili: '+S.lista.length+'. Scegline uno per il copione automatico.'):'Nessun immobile attivo trovato in gestione.';return;}
    var g=genera(x.im,S.durata);
    el.innerHTML='✅ Dati usati: '+esc(g.usati.join(', ')||'—')+'<br>⚠️ Mancanti (omessi, non inventati): '+esc(g.mancanti.join(', ')||'nessuno')+
      '<br>🔒 Prezzo, civico e proprietario esclusi · ~'+g.parole+' parole';
    if(generaSeVuoto&&!val('v240-testo').trim())generaInUI(false);
  }
  function generaInUI(chiedi){
    var x=sel();
    if(!x){toast('Scegli prima un immobile');return;}
    if(chiedi&&S.modificato&&val('v240-testo').trim()&&!window.confirm('Rigenero il copione? Le tue modifiche manuali andranno perse.'))return;
    var g=genera(x.im,S.durata);
    setVal('v240-testo',g.testo);setVal('v240-caption',caption(x.im));
    S.modificato=false;aggiornaPrompt();aggiornaDati(false);bozzaSalva();
    toast('Copione '+S.durata+' sec pronto');
  }
  function aggiornaPrompt(){
    var el=document.getElementById('v240-prompt-testo');if(!el)return;
    el.textContent=val('v240-testo');el.style.fontSize=(val('v240-dimensione')||19)+'px';
    var box=document.getElementById('v240-prompt');if(box)box.scrollTop=0;
  }
  function alertBox(tipo,html){
    var el=document.getElementById('v240-alert');if(!el)return;
    el.innerHTML=html?('<div class="'+(tipo==='warn'?'warn':'info')+'">'+html+'</div>'):'';
  }
  function renderAzioni(){
    var az=document.getElementById('v240-azioni');if(!az||!S)return;
    if(S.blob){
      az.innerHTML='<button id="v240-salva" class="btn ok">✅ Salva / condividi</button><button id="v240-rifai" class="btn">↩️ Rifai</button>';
      document.getElementById('v240-salva').addEventListener('click',salva);
      document.getElementById('v240-rifai').addEventListener('click',rifai);
      return;
    }
    if(!S.stream){
      az.innerHTML='<button id="v240-cam" class="btn primary">📷 Attiva videocamera</button>';
      document.getElementById('v240-cam').addEventListener('click',avviaCamera);
      return;
    }
    var busy=S.registrando||S.counting;
    az.innerHTML='<button id="v240-flip" class="btn"'+(busy?' disabled':'')+'>🔄 Cambia camera</button>'+
      (S.registrando?'<button id="v240-stop" class="btn rec">⏹ Ferma</button>'
                     :'<button id="v240-rec-btn" class="btn rec"'+(S.counting?' disabled':'')+'>⏺ Registra</button>');
    var f=document.getElementById('v240-flip');if(f)f.addEventListener('click',cambiaCamera);
    var r=document.getElementById('v240-rec-btn');if(r)r.addEventListener('click',registraConCountdown);
    var s2=document.getElementById('v240-stop');if(s2)s2.addEventListener('click',ferma);
  }
  async function avviaCamera(){
    if(!S)return;
    if(!window.isSecureContext){alertBox('warn','⚠️ Videocamera bloccata: serve https://');return;}
    if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia){alertBox('warn','⚠️ Questo browser non permette la videocamera.');return;}
    var stream=null,err=null;
    try{stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:S.facing},audio:true});}
    catch(e1){err=e1;
      try{stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:S.facing}});}catch(e2){err=e2;}
    }
    if(!stream){
      var nome=(err&&err.name)||'';
      alertBox('warn','⚠️ '+(nome==='NotAllowedError'?'Permesso camera negato: controlla i permessi del browser.':'Videocamera non disponibile'+(err&&err.message?': '+esc(err.message):'')));
      return;
    }
    S.stream=stream;
    S.noAudio=!stream.getAudioTracks||stream.getAudioTracks().length===0;
    var v=document.getElementById('v240-video');
    v.srcObject=stream;v.style.transform=S.facing==='user'?'scaleX(-1)':'none';
    try{var pp=v.play&&v.play();if(pp&&pp.catch)pp.catch(function(){});}catch(e){}
    if(S.noAudio)alertBox('warn','🔇 NESSUN AUDIO: microfono non disponibile. Il video sarà muto.');
    else if(!S.recovery)alertBox('','');
    renderAzioni();bozzaSalva();
  }
  function cambiaCamera(){
    if(!S||!S.stream||S.registrando||S.counting)return; /* bloccato in registrazione */
    S.facing=S.facing==='user'?'environment':'user';
    S.stream.getTracks().forEach(function(t){t.stop();});S.stream=null;
    avviaCamera();
  }
  function toggleScroll(force){
    var box=document.getElementById('v240-prompt'),btn=document.getElementById('v240-scroll');
    if(S.scrollTimer&&(force!==true)){
      clearInterval(S.scrollTimer);S.scrollTimer=null;
      if(btn)btn.textContent='▶️ Scorri testo';return;
    }
    if(S.scrollTimer)return;
    if(btn)btn.textContent='⏸ Ferma scorrimento';
    S.scrollTimer=setInterval(function(){
      var v=Number(val('v240-velocita')||40);
      if(box){box.scrollTop+=v/10;
        if(box.scrollTop+box.clientHeight>=box.scrollHeight)toggleScroll();}
    },100);
  }
  function mimeScelto(){
    if(!window.MediaRecorder||!MediaRecorder.isTypeSupported)return '';
    var tipi=['video/mp4;codecs=h264,aac','video/mp4','video/webm;codecs=vp9,opus','video/webm;codecs=vp8,opus','video/webm'];
    for(var i=0;i<tipi.length;i++)if(MediaRecorder.isTypeSupported(tipi[i]))return tipi[i];
    return '';
  }
  function registraConCountdown(){
    if(!S||!S.stream||S.registrando||S.counting)return;
    if(!window.MediaRecorder){alertBox('warn','⚠️ Questo browser non sa registrare video.');return;}
    if(S.noAudio&&!window.confirm('NESSUN AUDIO: registri comunque un video muto?'))return;
    S.counting=true;renderAzioni();
    var box=document.getElementById('v240-prompt');if(box)box.scrollTop=0;
    var c=document.getElementById('v240-count'),n=3;
    c.style.display='flex';c.textContent=n;
    var iv=setInterval(function(){
      n--;
      if(n<=0){clearInterval(iv);c.style.display='none';S.counting=false;inizia();}
      else c.textContent=n;
    },700);
    S.countTimer=iv;
  }
  function inizia(){
    var mime=mimeScelto();
    try{S.rec=mime?new MediaRecorder(S.stream,{mimeType:mime}):new MediaRecorder(S.stream);}
    catch(e){alertBox('warn','⚠️ Registrazione non avviata: '+esc(e.message||e));renderAzioni();return;}
    S.mime=S.rec.mimeType||mime||''; /* mime reale del browser */
    S.chunks=[];S.blob=null;S.nomeRecuperato='';
    S.rec.ondataavailable=function(e){
      if(e.data&&e.data.size){S.chunks.push(e.data);salvaClipLocale('recording');}
    };
    S.rec.onstop=finita;
    S.rec.start(1000); /* chunk periodici */
    S.registrando=true;S.inizio=Date.now();
    var rec=document.getElementById('v240-rec');rec.style.display='flex';
    aggiornaTimer();S.timer=setInterval(aggiornaTimer,250);
    toggleScroll(true);renderAzioni();toast('Registrazione avviata');
  }
  function aggiornaTimer(){
    var el=document.getElementById('v240-timer');if(!el)return;
    var s=Math.floor((Date.now()-S.inizio)/1000),p=function(n){return(n<10?'0':'')+n;};
    el.textContent=p(Math.floor(s/60))+':'+p(s%60);
  }
  function ferma(){
    if(!S||!S.rec||!S.registrando)return;
    try{S.rec.stop();}catch(e){}
  }
  function clipBlob(){return new Blob(S.chunks,{type:S.mime||'video/mp4'});}
  function salvaClipLocale(stato){
    if(!S||!S.chunks.length)return Promise.resolve();
    var x=sel();
    return idbPut({blob:clipBlob(),mime:S.mime,nome:nomeFile(x?x.im:null,S.mime),
      uuid:S.uuid,stato:stato,ts:Date.now()});
  }
  function finita(){
    if(!S)return;
    S.registrando=false;
    if(S.timer){clearInterval(S.timer);S.timer=null;}
    if(S.scrollTimer)toggleScroll();
    document.getElementById('v240-rec').style.display='none';
    S.blob=clipBlob();
    salvaClipLocale('done');
    mostraAnteprima();renderAzioni();
  }
  function mostraAnteprima(){
    var p=document.getElementById('v240-player'),a=document.getElementById('v240-anteprima');
    if(p&&S.blob){if(S.url)URL.revokeObjectURL(S.url);S.url=URL.createObjectURL(S.blob);p.src=S.url;}
    if(a)a.style.display='flex';
    renderAzioni();
  }
  function rifai(){
    S.blob=null;S.chunks=[];S.nomeRecuperato='';idbDel();
    var a=document.getElementById('v240-anteprima');if(a)a.style.display='none';
    aggiornaPrompt();renderAzioni();
  }
  async function copiaCaption(){
    var t=val('v240-caption');
    if(!t){toast('Caption vuota: genera prima il copione');return;}
    try{await navigator.clipboard.writeText(t);toast('Caption copiata');}
    catch(e){var el=document.getElementById('v240-caption');el.select();document.execCommand&&document.execCommand('copy');toast('Caption selezionata: copiala');}
  }
  async function salva(){
    if(!S||!S.blob)return;
    var x=sel(),nome=S.nomeRecuperato||nomeFile(x?x.im:null,S.mime||S.blob.type);
    try{
      var file=new File([S.blob],nome,{type:S.mime||S.blob.type||'video/mp4'});
      if(navigator.canShare&&navigator.canShare({files:[file]})){
        try{await navigator.share({files:[file],title:'Video immobile',text:val('v240-caption')||undefined});
          toast('Video condiviso');idbDel();chiudi(true);return;}
        catch(e){if(e&&e.name==='AbortError')return;}
      }
    }catch(e){}
    var url=URL.createObjectURL(S.blob),a=document.createElement('a');
    a.href=url;a.download=nome;document.body.appendChild(a);a.click();a.remove();
    setTimeout(function(){URL.revokeObjectURL(url);},4000);
    toast('Video scaricato: '+nome);idbDel();chiudi(true);
  }
  function chiudi(forza){
    if(!S)return;
    if(S.registrando&&!forza&&!window.confirm('Stai registrando: chiudo e fermo la registrazione? La clip resta recuperabile.'))return;
    bozzaSalva();
    if(S.countTimer)clearInterval(S.countTimer);
    if(S.timer)clearInterval(S.timer);
    if(S.scrollTimer)clearInterval(S.scrollTimer);
    try{if(S.rec&&S.registrando)S.rec.stop();}catch(e){}
    try{if(S.stream)S.stream.getTracks().forEach(function(t){t.stop();});}catch(e){}
    if(S.url)try{URL.revokeObjectURL(S.url);}catch(e){}
    try{S.overlay.remove();}catch(e){}
    var st=document.getElementById('v240-style');if(st)st.remove();
    S=null;
  }

  /* Hook per simulazione/test */
  window.__v240Gobbo={genera:genera,caption:caption,nomeFile:nomeFile,attivi:attivi,
    stato:function(){return S?{registrando:S.registrando,counting:S.counting,noAudio:S.noAudio,
      mime:S.mime,uuid:S.uuid,durata:S.durata,blob:!!S.blob,chunks:S.chunks.length}:null;}};
  console.info('[v240] Gobbo immobile pronto: copione da scheda senza prezzo, REC/countdown, recupero clip');
})();

/* ═══ v242: Widget Android "Cose da fare" ═══
   Pannello in Backup: genera/revoca token personale (mostrato una volta),
   invia snapshot top attività Centrale Opportunità al Worker (senza
   telefoni). L'app Android legge con quel token. Dashboard, Immobili e
   Clienti non toccate. */
(function(){
  if(window.__v242WidgetPatch) return; window.__v242WidgetPatch=true;
  var state={msg:'',token:'',status:null,busy:false};
  function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
  function toast(m,c){try{window.showToast&&window.showToast(m,'',c||'#15803D');}catch(e){}}
  function workerUrl(){
    try{var s=localStorage.getItem('v233_otp_worker');if(s)return s.replace(/\/+$/,'');}catch(e){}
    return 'https://fetch-site-emails.immobiliare-agropoli.workers.dev';
  }
  function user(){try{return window.firebase&&firebase.auth&&firebase.auth().currentUser;}catch(e){return null;}}
  async function api(action,extra){
    var u=user(); if(!u) throw new Error('Accedi prima al gestionale');
    var r=await fetch(workerUrl()+'/widget',{method:'POST',
      headers:{'Content-Type':'application/json','Authorization':'Bearer '+(await u.getIdToken())},
      body:JSON.stringify(Object.assign({action:action},extra||{}))});
    var d=await r.json().catch(function(){return{};});
    if(!r.ok||!d.ok) throw new Error(d.error||('Errore '+r.status));
    return d;
  }
  function tasks(){
    var items=[];
    try{ if(typeof window.__v234Items==='function') items=window.__v234Items()||[]; }catch(e){}
    return items.slice(0,8).map(function(o){
      return {title:String(o.name||o.type||'Attività').slice(0,90),
        detail:String(o.why||'').slice(0,140), type:String(o.type||'').slice(0,24),
        score:Number(o.score)||0, due:/^\d{4}-\d{2}-\d{2}$/.test(String(o.due||''))?o.due:''};
    });
  }
  /* v254: agenda di oggi per widget. Solo ora/tipo/nome/zona/stato:
     niente telefoni, note, indirizzi con civico o descrizioni private. */
  function agendaOggi(){
    var D=window.D||{}, now=new Date();
    var oggi=now.getFullYear()+'-'+String(now.getMonth()+1).padStart(2,'0')+'-'+String(now.getDate()).padStart(2,'0');
    function arr(k){return Array.isArray(D[k])?D[k]:[];}
    function d10(x){var v=String(x||'').slice(0,10);return /^\d{4}-\d{2}-\d{2}$/.test(v)?v:'';}
    function ora(x){var m=String(x||'').match(/(\d{1,2})[:.](\d{2})/);return m?String(Math.min(23,+m[1])).padStart(2,'0')+':'+m[2]:'';}
    function clean(x,n){return String(x||'').replace(/\s+/g,' ').trim().slice(0,n||90);}
    function immDi(ref,uuid){
      var list=arr('immobili');
      if(uuid){var f=list.find(function(im){return im&&String(im.uuid||im.id||'')===String(uuid);});if(f)return f;}
      var i=parseInt(ref);return isNaN(i)?null:(list[i]||null);
    }
    function cliDi(ref,uuid){
      var list=arr('clienti');
      if(uuid){var f=list.find(function(c){return c&&String(c.uuid||c.id||'')===String(uuid);});if(f)return f;}
      var i=parseInt(ref);return isNaN(i)?null:(list[i]||null);
    }
    function zona(im){return im?clean([im.zona,im.comune].filter(Boolean).join(' · '),70):'';}
    function stato(o){
      var raw=clean(o.stato||o.esito||o.status||'',40), low=raw.toLowerCase();
      if(o.annullata||o.annullato||low.indexOf('annull')>=0||low.indexOf('saltat')>=0)return 'Annullata';
      if(o.completata||o.completato||o.fatta||o.fatto||low.indexOf('complet')>=0||low.indexOf('fatta')>=0||low.indexOf('fatto')>=0)return 'Fatta';
      if(raw)return raw;
      return 'In programma';
    }
    function copre(e){
      try{if(typeof window._evCopreGiorno==='function')return !!window._evCopreGiorno(e,oggi);}catch(err){}
      try{
        if(e.ripeti&&e.ripeti.f&&typeof window._evOccorrenze==='function')
          return window._evOccorrenze(e,oggi,oggi,5).indexOf(oggi)>=0;
      }catch(err){}
      var ini=d10(e.data||e.dataInizio||e.inizio), fin=d10(e.dataFine||e.fine||e.data);
      return !!ini&&ini<=oggi&&(!fin||fin>=oggi);
    }
    var out=[], seen={};
    function add(o){
      var key=[o.time,o.type,o.title.toLowerCase(),o.place.toLowerCase()].join('|');
      if(!o.title||seen[key])return; seen[key]=1; out.push(o);
    }
    arr('visite').forEach(function(v){
      if(!v||d10(v.data)!==oggi)return;
      var im=immDi(v.immRef,v.immUuid||v.immobileUuid), cl=cliDi(v.cliRef,v.cliUuid||v.clienteUuid);
      add({time:ora(v.ora),type:'Visita',title:clean(v.cliente||(cl&&cl.nome)||'Visita',90),
        place:zona(im)||clean(v.zona||v.comune||'',70),status:stato(v)});
    });
    arr('eventi').forEach(function(e){
      if(!e||!copre(e))return;
      var tipo=clean(e.tipo||'Appuntamento',24);
      var low=tipo.toLowerCase();
      if(low==='compleanno')return;
      var title=clean(e.titolo||e.descrizione||e.cliente||'Appuntamento',90)
        .replace(/^\s*\[.*?(?:visita|appuntamento).*?\]\s*/i,'');
      var im=immDi(Array.isArray(e.immRefs)?e.immRefs[0]:e.immRef,e.immUuid||e.immobileUuid);
      var place=zona(im)||clean(e.zona||e.comune||'',70);
      /* Una visita già in D.visite non deve comparire anche come evento. */
      var dup=out.some(function(o){return o.type==='Visita'&&o.time===ora(e.ora)&&
        (title.toLowerCase().indexOf(o.title.toLowerCase())>=0||o.title.toLowerCase().indexOf(title.toLowerCase())>=0);});
      if(dup)return;
      add({time:ora(e.ora),type:tipo.charAt(0).toUpperCase()+tipo.slice(1),title:title,
        place:place,status:stato(e)});
    });
    out.sort(function(a,b){return (a.time||'99:99').localeCompare(b.time||'99:99')||a.title.localeCompare(b.title);});
    return out.slice(0,10);
  }
  window.__v254WidgetAgenda=agendaOggi;
  async function push(silent){
    var d=new Date();
    var label=d.toLocaleDateString('it-IT',{weekday:'long',day:'numeric',month:'long'});
    var agenda=agendaOggi();
    var r=await api('snapshot-push',{date:label,agenda:agenda,tasks:tasks()});
    try{localStorage.setItem('v242_widget_enabled','1');localStorage.setItem('v242_widget_last',String(Date.now()));}catch(e){}
    if(!silent) toast('Widget aggiornato: '+(r.agenda||agenda.length)+' appuntamenti/visite, '+r.tasks+' attività');
    return r;
  }
  window.__v242WidgetCreate=async function(){
    if(state.busy)return; state.busy=true; render();
    try{ var r=await api('token-create'); state.token=r.token; state.msg='Token generato: copialo ora, non verrà mostrato di nuovo. Il precedente è revocato.';
      await push(true); await refresh(); }
    catch(e){ state.msg=String(e.message||e); }
    state.busy=false; render();
  };
  window.__v242WidgetRevoke=async function(){
    if(!window.confirm('Revoco il token? Il widget sul telefono smetterà di aggiornarsi.'))return;
    try{ await api('token-revoke'); state.token=''; state.msg='Token revocato.';
      try{localStorage.removeItem('v242_widget_enabled');}catch(e){} await refresh(); }
    catch(e){ state.msg=String(e.message||e); }
    render();
  };
  window.__v242WidgetPush=async function(){
    try{ await push(false); await refresh(); }catch(e){ state.msg=String(e.message||e); }
    render();
  };
  window.__v242WidgetCopy=function(){
    if(state.token&&navigator.clipboard)navigator.clipboard.writeText(state.token).then(function(){toast('Token copiato');});
  };
  async function refresh(){
    try{ state.status=await api('token-status'); }catch(e){ state.status=null; }
  }
  function html(){
    var st=state.status;
    var stato=st?(st.active?'Token attivo'+(st.createdAt?' dal '+new Date(st.createdAt).toLocaleDateString('it-IT'):''):'Nessun token attivo')
      +(st.snapshotAt?' · ultimo invio '+new Date(st.snapshotAt).toLocaleString('it-IT')+' ('+(st.agenda||0)+' oggi, '+st.tasks+' attività)':' · nessuno snapshot inviato'):'Stato non letto (accedi e ricarica)';
    return '<h3>Widget Android · Cose da fare</h3>'
      +'<div class="sub">Widget sulla schermata del telefono con appuntamenti/visite di oggi e prime attività della Centrale Opportunità. '
      +'Genera il token, incollalo nell’app “Cose da fare” e aggiungi il widget alla home. Senza telefoni o note private nello snapshot.</div>'
      +'<div class="sub"><b>'+esc(stato)+'</b></div>'
      +(state.token?'<div style="display:flex;gap:6px;flex-wrap:wrap;margin:6px 0"><input readonly value="'+esc(state.token)+'" style="flex:1;min-width:200px;padding:7px;border:1px solid var(--border);border-radius:8px;background:var(--bg);color:var(--text)">'
        +'<button class="btn btn-primary btn-sm" onclick="__v242WidgetCopy()">Copia token</button></div>':'')
      +'<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">'
      +'<button class="btn btn-primary btn-sm" '+(state.busy?'disabled':'')+' onclick="__v242WidgetCreate()">Genera nuovo token</button>'
      +'<button class="btn btn-outline btn-sm" onclick="__v242WidgetPush()">Invia attività ora</button>'
      +'<button class="btn btn-outline btn-sm" onclick="__v242WidgetRevoke()">Revoca token</button></div>'
      +(state.msg?'<div class="sub" style="margin-top:6px">'+esc(state.msg)+'</div>':'');
  }
  function render(){
    var sec=document.getElementById('sec-backup'); if(!sec)return;
    var el=document.getElementById('v242-widget-panel');
    if(!el){ el=document.createElement('div'); el.id='v242-widget-panel'; el.className='card';
      el.style.cssText='padding:11px;margin:8px 0'; sec.appendChild(el); }
    var h=html(); if(el.innerHTML!==h) el.innerHTML=h;
    document.querySelectorAll('#sec-dashboard #v242-widget-panel,#sec-immobili #v242-widget-panel,#sec-clienti #v242-widget-panel')
      .forEach(function(x){x.remove();});
  }
  render(); refresh().then(render);
  /* Invio automatico: se il widget è stato attivato, snapshot fresco
     all'apertura e ogni 30 minuti mentre il gestionale è aperto. */
  setTimeout(function(){
    try{
      if(localStorage.getItem('v242_widget_enabled')==='1'&&user()){
        var last=Number(localStorage.getItem('v242_widget_last')||0);
        if(Date.now()-last>10*60000) push(true).catch(function(){});
      }
    }catch(e){}
  },6000);
  setInterval(function(){
    try{ if(localStorage.getItem('v242_widget_enabled')==='1'&&user()) push(true).catch(function(){}); }catch(e){}
  },30*60000);
  var tries=0,timer=setInterval(function(){render();if(++tries>=40)clearInterval(timer);},1500);
  console.info('[v254] Widget Android: agenda oggi + attività Centrale in Backup');
})();

/* ═══ v252: Statistiche Generali, incarichi in scadenza entro 30 giorni.
   Override nel modulo (monolite non toccato): il conteggio originale
   includeva anche scadenze già passate; qui contano solo oggi..+30. */
(function(){
  if(window.__v252StatsPatch) return; window.__v252StatsPatch=true;
  function dataISO(v){
    var x=String(v||'').trim();
    var m=x.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if(m) return m[1]+'-'+m[2].padStart(2,'0')+'-'+m[3].padStart(2,'0');
    m=x.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if(m) return m[3]+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0');
    return '';
  }
  function isoLocale(d){
    return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
  }
  function conta(){
    var oggi=new Date(); oggi.setHours(0,0,0,0);
    var limite=new Date(oggi); limite.setDate(limite.getDate()+30);
    var da=isoLocale(oggi), a=isoLocale(limite);
    var immobili=(window.D&&Array.isArray(D.immobili))?D.immobili:[];
    return immobili.filter(function(im){
      var d=im?dataISO(im.incFine):'';
      return !!d&&d>=da&&d<=a;
    }).length;
  }
  window.__v252IncScadenzaCount=conta;
  function correggi(){
    var cnt=document.getElementById('stats-container'); if(!cnt) return;
    var n=conta();
    var label=null;
    cnt.querySelectorAll('div').forEach(function(el){
      if(!label&&el.children.length===0&&el.textContent.trim()==='Inc. in Scadenza') label=el;
    });
    if(!label) return;
    var valore=label.nextElementSibling;
    if(valore&&valore.textContent!==String(n)) valore.textContent=String(n);
    var colore=n>0?'var(--red-l)':'var(--green-l)';
    if(valore) valore.style.color=colore;
    var card=label.closest?label.closest('.card'):null;
    if(card) card.style.borderTopColor=colore;
  }
  function wrap(){
    var fn=window.renderStatistiche;
    if(typeof fn==='function'&&!fn.__v252){
      var wrapped=function(){ var r=fn.apply(this,arguments); correggi(); return r; };
      wrapped.__v252=true;
      try{ window.renderStatistiche=wrapped; }catch(e){}
    }
    correggi();
  }
  wrap();
  var tries=0,timer=setInterval(function(){ wrap(); if(++tries>=40) clearInterval(timer); },1500);
  console.info('[v252] Statistiche: incarichi in scadenza solo oggi..+30 giorni');
})();

/* ═══ v253: Tasse e F24 organizzata per anno e commercialista.
   Override della sola lista nel modulo: dettaglio, import PDF e analisi
   originali restano. Nel dettaglio si aggiungono documento/protocollo e
   invio al commercialista. Nessun dato viene scritto al solo render:
   checklist e campi si salvano solo su azione dell'utente. Il Bilancio
   continua a leggere D.f24 e a ignorare la copia _fonteF24: nessun doppio. */
(function(){
  if(window.__v253F24) return; window.__v253F24=true;
  var annoSel=new Date().getFullYear();
  var CHECK=[
    ['f24','Modelli F24 dell’anno'],
    ['quietanze','Quietanze / ricevute di pagamento'],
    ['estratti','Estratti conto con i pagamenti F24'],
    ['fatture-emesse','Fatture emesse'],
    ['fatture-ricevute','Fatture e ricevute di spesa'],
    ['ritenute','Ritenute e certificazioni ricevute'],
    ['provvigioni','Prospetto provvigioni e incassi'],
    ['variazioni','Variazioni: nuovi contratti, beni, finanziamenti']
  ];
  function esc(s){return String(s==null?'':s).replace(/[&<>\"']/g,function(m){return{'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',"'":'&#039;'}[m];});}
  function isoLocale(d){d=d||new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
  function dataISO(v){
    var x=String(v||'').trim(),m=x.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if(m)return m[1]+'-'+m[2].padStart(2,'0')+'-'+m[3].padStart(2,'0');
    m=x.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    return m?m[3]+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0'):'';
  }
  function fmtData(v){var d=dataISO(v);return d?d.slice(8,10)+'/'+d.slice(5,7)+'/'+d.slice(0,4):'—';}
  function num(v){
    if(typeof window.importoDa==='function')return window.importoDa(v)||0;
    if(typeof v==='number')return isFinite(v)?v:0;
    var x=String(v||'').replace(/[€\s]/g,'');
    if(x.indexOf(',')>=0)x=x.replace(/\./g,'').replace(',','.');
    return parseFloat(x)||0;
  }
  function eur(n){return (Math.round((+n||0)*100)/100).toLocaleString('it-IT',{minimumFractionDigits:2,maximumFractionDigits:2})+' €';}
  function totale(f){
    var righe=Array.isArray(f&&f.righe)?f.righe:[];
    var somma=righe.reduce(function(s,r){return s+num(r&&r.importo);},0);
    var saldo=(f&&f.totale!==''&&f.totale!=null)?num(f.totale):null;
    return saldo==null?somma:saldo;
  }
  function annoF(f){var d=dataISO(f&&(f.scadenza||f.dataPagamento));return d?+d.slice(0,4):null;}
  function statoF(f,oggi){
    if(String(f&&f.stato||'')==='pagato')return 'pagata';
    var s=dataISO(f&&f.scadenza);
    return s&&s<oggi?'ritardo':'da-pagare';
  }
  function giorni(a,b){return Math.round((Date.parse(b+'T12:00:00')-Date.parse(a+'T12:00:00'))/86400000);}
  function riepilogo(lista,anno,oggi){
    oggi=oggi||isoLocale();
    var righe=(lista||[]).filter(Boolean).map(function(f){
      return {f:f,anno:annoF(f),stato:statoF(f,oggi),totale:totale(f),
        scadenza:dataISO(f.scadenza),pagamento:dataISO(f.dataPagamento)};
    });
    var annoRighe=righe.filter(function(r){return r.anno===anno;});
    function somma(rs){return Math.round(rs.reduce(function(s,r){return s+r.totale;},0)*100)/100;}
    var gruppi={
      ritardo:annoRighe.filter(function(r){return r.stato==='ritardo';}),
      daPagare:annoRighe.filter(function(r){return r.stato==='da-pagare';}),
      pagate:annoRighe.filter(function(r){return r.stato==='pagata';})
    };
    Object.keys(gruppi).forEach(function(k){
      gruppi[k].sort(function(a,b){return String(a.scadenza||'9999').localeCompare(String(b.scadenza||'9999'));});
    });
    var prossime=righe.filter(function(r){return r.stato==='da-pagare'&&r.scadenza&&r.scadenza>=oggi;})
      .sort(function(a,b){return a.scadenza.localeCompare(b.scadenza);}).slice(0,5);
    return {anno:anno,oggi:oggi,righe:annoRighe,gruppi:gruppi,prossime:prossime,
      totale:somma(annoRighe),totRitardo:somma(gruppi.ritardo),
      totDaPagare:somma(gruppi.daPagare),totPagate:somma(gruppi.pagate),
      senzaData:righe.filter(function(r){return !r.anno;}).length};
  }
  function csvVal(v){return '"'+String(v==null?'':v).replace(/"/g,'""')+'"';}
  function csv(lista,anno,oggi){
    var r=riepilogo(lista,anno,oggi),out=[['Anno','Stato','Descrizione F24','Scadenza','Data pagamento','Codice tributo','Tributo','Periodo','Importo','Totale F24','Documento','Protocollo/CRO','Inviato commercialista'].join(';')];
    r.righe.slice().sort(function(a,b){return String(a.scadenza||'9999').localeCompare(String(b.scadenza||'9999'));}).forEach(function(x){
      var f=x.f,stato=x.stato==='pagata'?'Pagata':x.stato==='ritardo'?'In ritardo':'Da pagare';
      var base=[anno,stato,f.descrizione||'F24',fmtData(f.scadenza),fmtData(f.dataPagamento)];
      var coda=[x.totale.toFixed(2).replace('.',','),f.documento||'',f.protocollo||'',f.inviatoCommercialista?'Sì':'No'];
      var righe=Array.isArray(f.righe)?f.righe.filter(function(z){return z&&(z.codice||z.descrizione||num(z.importo));}):[];
      if(!righe.length)out.push(base.concat(['','','',x.totale.toFixed(2).replace('.',',')]).concat(coda).map(csvVal).join(';'));
      else righe.forEach(function(z){
        out.push(base.concat([z.codice||'',z.descrizione||'',z.periodo||'',num(z.importo).toFixed(2).replace('.',',')]).concat(coda).map(csvVal).join(';'));
      });
    });
    return '\ufeff'+out.join('\r\n');
  }
  window.__v253F24Calc={riepilogo:riepilogo,csv:csv,totale:totale,stato:statoF,dataISO:dataISO};

  function f24s(){return (window.D&&Array.isArray(D.f24))?D.f24:[];}
  function salva(){try{if(typeof window.saveD==='function')window.saveD();}catch(e){}}
  function badge(){
    try{
      var oggi=isoLocale(),n=f24s().filter(function(f){
        var s=dataISO(f&&f.scadenza);
        return String(f&&f.stato||'')!=='pagato'&&s&&giorni(oggi,s)<=7;
      }).length,b=document.getElementById('nb-f24');
      if(b){b.textContent=n;b.classList.toggle('empty',n===0);b.title=n?n+' F24 in ritardo o in scadenza entro 7 giorni':'';}
    }catch(e){}
  }
  function anni(){
    var set={},corrente=new Date().getFullYear();
    [corrente-2,corrente-1,corrente,corrente+1,annoSel].forEach(function(a){set[a]=1;});
    f24s().forEach(function(f){var a=annoF(f);if(a)set[a]=1;});
    return Object.keys(set).map(Number).sort(function(a,b){return b-a;});
  }
  function checklist(){
    var salvata=(window.D&&D.tasseChecklist&&D.tasseChecklist[annoSel])||{};
    var fatte=CHECK.filter(function(c){return salvata[c[0]];}).length;
    return '<div class="card" style="padding:11px;margin:8px 0"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap">'
      +'<b>Pacchetto commercialista '+annoSel+'</b><span style="color:var(--text3)">'+fatte+'/'+CHECK.length+' pronti</span></div>'
      +'<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:5px 14px;margin-top:8px">'
      +CHECK.map(function(c){
        return '<label style="display:flex;gap:7px;align-items:flex-start;font-size:.86rem;cursor:pointer">'
          +'<input type="checkbox" '+(salvata[c[0]]?'checked':'')+' onchange="__v253F24Check(\''+c[0]+'\',this.checked)">'
          +'<span>'+esc(c[1])+'</span></label>';
      }).join('')+'</div>'
      +'<div style="color:var(--text3);font-size:.8rem;margin-top:8px">Invia pacchetto completo, non documenti sparsi. Ogni pagamento: F24 + quietanza + riga estratto conto.</div></div>';
  }
  function riga(x){
    var f=x.f,oggi=isoLocale(),g=x.scadenza?giorni(oggi,x.scadenza):null;
    var badge=x.stato==='pagata'?['Pagata','#15803D','#E5F6ED']:x.stato==='ritardo'?['In ritardo','#DC2626','#FDEBEA']:['Da pagare','#92400E','#FEF3C7'];
    var quando=x.stato==='pagata'?'Pagata '+fmtData(f.dataPagamento||f.scadenza)
      :'Scadenza '+fmtData(f.scadenza)+(g==null?'':g===0?' · oggi':g>0?' · tra '+g+' giorni':' · '+Math.abs(g)+' giorni fa');
    var tributi=(Array.isArray(f.righe)?f.righe:[]).filter(function(r){return r&&(r.codice||r.descrizione);})
      .map(function(r){return [r.codice,r.periodo].filter(Boolean).join(' · ');}).filter(Boolean).join(' | ');
    return '<div onclick="f24Apri(\''+esc(f.id)+'\')" style="background:var(--bg2);border:1px solid var(--border);border-radius:10px;padding:10px 12px;cursor:pointer">'
      +'<div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start;flex-wrap:wrap">'
      +'<div style="min-width:0;flex:1"><b>'+esc(f.descrizione||'F24')+'</b>'
      +'<div style="color:var(--text3);font-size:.82rem;margin-top:2px">'+esc(quando)+(tributi?' · '+esc(tributi):'')+'</div>'
      +'<div style="color:var(--text3);font-size:.78rem;margin-top:2px">'+(f.documento?'Documento: '+esc(f.documento):'Documento da collegare')
      +(f.protocollo?' · Protocollo/CRO '+esc(f.protocollo):'')+(f.inviatoCommercialista?' · inviato al commercialista':'')+'</div></div>'
      +'<div style="text-align:right"><b style="color:'+(x.stato==='pagata'?'#15803D':'#DC2626')+'">'+eur(x.totale)+'</b><br>'
      +'<span style="font-size:.72rem;font-weight:700;padding:2px 8px;border-radius:999px;background:'+badge[2]+';color:'+badge[1]+'">'+badge[0]+'</span></div>'
      +'</div></div>';
  }
  function gruppo(titolo,rs,colore){
    if(!rs.length)return '';
    var tot=rs.reduce(function(s,r){return s+r.totale;},0);
    return '<h3 style="margin:14px 0 7px;color:'+colore+'">'+titolo+' · '+rs.length+' · '+eur(tot)+'</h3>'
      +'<div style="display:grid;gap:7px">'+rs.map(riga).join('')+'</div>';
  }
  function renderLista(el){
    var r=riepilogo(f24s(),annoSel),oggi=r.oggi;
    var urgenti=r.gruppi.ritardo.length+r.prossime.filter(function(x){return giorni(oggi,x.scadenza)<=7;}).length;
    var html='<div style="max-width:1100px;margin:0 auto;font-family:inherit">'
      +'<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap">'
      +'<div><h2 style="margin:0;font-size:1.25rem">Tasse e F24 <span style="background:var(--brand,#0B2A5B);color:#fff;border-radius:8px;padding:2px 9px">'+annoSel+'</span></h2>'
      +'<div style="color:var(--text3);font-size:.85rem;margin-top:4px">Anno per scadenza. Bilancio: competenza alla scadenza, cassa al pagamento, senza doppi conteggi.</div></div>'
      +'<label style="font-weight:700">Anno contabile <select class="fselect" style="width:auto;min-width:105px;font-size:1rem;font-weight:800" onchange="__v253F24Anno(this.value)">'
      +anni().map(function(a){return '<option value="'+a+'"'+(a===annoSel?' selected':'')+'>'+a+'</option>';}).join('')+'</select></label></div>'
      +'<div style="display:flex;gap:7px;flex-wrap:wrap;margin:11px 0">'
      +'<button class="btn btn-primary btn-sm" onclick="f24Nuovo()">+ Nuovo F24</button>'
      +'<button class="btn btn-outline btn-sm" onclick="f24Import()">Importa da PDF</button>'
      +'<button class="btn btn-outline btn-sm" onclick="f24Analisi()">Analisi costi</button>'
      +'<button class="btn btn-outline btn-sm" onclick="__v253F24Csv()">Export CSV commercialista</button>'
      +'<button class="btn btn-outline btn-sm" onclick="__v253F24Stampa()">Stampa / PDF pacchetto</button></div>';
    if(urgenti)html+='<div style="background:#FEF2F2;border:1px solid #FECACA;color:#991B1B;border-radius:10px;padding:10px 12px;margin-bottom:9px"><b>Promemoria:</b> '
      +r.gruppi.ritardo.length+' in ritardo, '+r.prossime.filter(function(x){return giorni(oggi,x.scadenza)<=7;}).length+' in scadenza entro 7 giorni.</div>';
    html+='<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px">'
      +[['Totale '+annoSel,r.totale,'var(--text)'],['In ritardo',r.totRitardo,'#DC2626'],['Da pagare',r.totDaPagare,'#B45309'],['Pagate',r.totPagate,'#15803D']]
        .map(function(c){return '<div class="card" style="padding:11px"><div style="font-size:.72rem;text-transform:uppercase;color:var(--text3)">'+c[0]+'</div><div style="font-size:1.3rem;font-weight:850;color:'+c[2]+'">'+eur(c[1])+'</div></div>';}).join('')
      +'</div>';
    if(r.prossime.length)html+='<div class="card" style="padding:11px;margin-top:8px"><b>Prossime scadenze</b><div style="display:grid;gap:5px;margin-top:7px">'
      +r.prossime.map(function(x){return '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><span>'+fmtData(x.scadenza)+' · '+esc(x.f.descrizione||'F24')+'</span><b>'+eur(x.totale)+'</b></div>';}).join('')
      +'</div></div>';
    html+=checklist();
    if(r.senzaData)html+='<div style="color:#92400E;background:#FFFBEB;border:1px solid #FDE68A;border-radius:9px;padding:9px;margin:8px 0">'+r.senzaData+' F24 senza scadenza: non entrano nei totali anno.</div>';
    if(!r.righe.length)html+='<div class="card" style="padding:24px;text-align:center;color:var(--text3)">Nessun F24 con scadenza nel '+annoSel+'.</div>';
    html+=gruppo('In ritardo',r.gruppi.ritardo,'#DC2626')
      +gruppo('Da pagare',r.gruppi.daPagare,'#B45309')
      +gruppo('Pagate',r.gruppi.pagate,'#15803D')
      +'</div>';
    el.innerHTML=html;badge();
  }
  function dettaglioExtra(){
    var el=document.getElementById('sec-tasse-f24');
    if(!el||document.getElementById('v253-f24-extra'))return;
    var saveBtn=el.querySelector('button[onclick^="f24Salva"]');
    if(!saveBtn)return;
    var m=String(saveBtn.getAttribute('onclick')||'').match(/f24Salva\('([^']+)'\)/);
    if(!m)return;
    var f=f24s().find(function(x){return x&&x.id===m[1];});if(!f)return;
    var box=document.createElement('div');
    box.id='v253-f24-extra';box.className='card';box.style.cssText='padding:12px;margin:0 0 14px';
    box.innerHTML='<b>Documento e commercialista</b>'
      +'<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px;margin-top:9px">'
      +'<div><label class="flabel">Documento F24 / quietanza (nome o link)</label><input class="finput" value="'+esc(f.documento||'')+'" onchange="__v253F24Campo(\''+esc(f.id)+'\',\'documento\',this.value)" placeholder="Es. F24-2027-01-16.pdf"></div>'
      +'<div><label class="flabel">Protocollo / CRO pagamento</label><input class="finput" value="'+esc(f.protocollo||'')+'" onchange="__v253F24Campo(\''+esc(f.id)+'\',\'protocollo\',this.value)"></div>'
      +'<label style="display:flex;gap:7px;align-items:center;padding-top:22px;cursor:pointer"><input type="checkbox" '+(f.inviatoCommercialista?'checked':'')+' onchange="__v253F24Campo(\''+esc(f.id)+'\',\'inviatoCommercialista\',this.checked)"> Inviato al commercialista</label>'
      +'</div><div style="color:var(--text3);font-size:.8rem;margin-top:7px">Conserva insieme modello F24, quietanza e riga estratto conto.</div>';
    var notes=el.querySelector('textarea');
    var anchor=notes&&notes.closest?notes.closest('div[style]'):null;
    if(anchor&&anchor.parentNode)anchor.parentNode.insertBefore(box,anchor);else el.firstElementChild.appendChild(box);
  }
  function wrap(){
    if(typeof window.renderTasseF24!=='function'||window.renderTasseF24.__v253)return false;
    var originale=window.renderTasseF24;
    var wrapped=function(){
      var el=document.getElementById('sec-tasse-f24');if(!el)return;
      /* Se dettaglio/import/analisi sono aperti, originale li gestisce.
         La lista originale ha Analisi+Importa+Nuovo; dettaglio ha Elenco. */
      originale.apply(this,arguments);
      var testo=el.textContent||'';
      if(testo.indexOf('Analisi costi')>=0&&testo.indexOf('Nuovo F24')>=0)renderLista(el);
      else dettaglioExtra();
      badge();
    };
    wrapped.__v253=true;window.renderTasseF24=wrapped;
    if(typeof window.f24Campo==='function'&&!window.f24Campo.__v253){
      var campoOriginale=window.f24Campo;
      var campo=function(id,nome,val){
        var f=f24s().find(function(x){return x&&x.id===id;});
        if(f&&nome==='stato'&&val==='pagato'&&!f.dataPagamento)f.dataPagamento=isoLocale();
        return campoOriginale.apply(this,arguments);
      };
      campo.__v253=true;window.f24Campo=campo;
    }
    return true;
  }
  window.__v253F24Anno=function(v){annoSel=+v||new Date().getFullYear();window.renderTasseF24();};
  window.__v253F24Check=function(k,val){
    if(!window.D)return;
    if(!D.tasseChecklist||typeof D.tasseChecklist!=='object')D.tasseChecklist={};
    if(!D.tasseChecklist[annoSel])D.tasseChecklist[annoSel]={};
    D.tasseChecklist[annoSel][k]=!!val;salva();window.renderTasseF24();
  };
  window.__v253F24Campo=function(id,k,val){
    var f=f24s().find(function(x){return x&&x.id===id;});if(!f)return;
    f[k]=val;salva();
    try{if(typeof window.pnSyncF24==='function')window.pnSyncF24(id);}catch(e){}
  };
  window.__v253F24Csv=function(){
    var blob=new Blob([csv(f24s(),annoSel)],{type:'text/csv;charset=utf-8'});
    var a=document.createElement('a');a.href=URL.createObjectURL(blob);
    a.download='tasse-f24-'+annoSel+'-commercialista.csv';document.body.appendChild(a);a.click();
    setTimeout(function(){URL.revokeObjectURL(a.href);a.remove();},500);
  };
  window.__v253F24Stampa=function(){
    var r=riepilogo(f24s(),annoSel),salvata=(window.D&&D.tasseChecklist&&D.tasseChecklist[annoSel])||{};
    var rows=r.righe.slice().sort(function(a,b){return String(a.scadenza||'9999').localeCompare(String(b.scadenza||'9999'));}).map(function(x){
      var f=x.f,tributi=(Array.isArray(f.righe)?f.righe:[]).map(function(z){
        return esc([z.codice,z.descrizione,z.periodo].filter(Boolean).join(' · '))+' '+eur(num(z.importo));
      }).join('<br>');
      return '<tr><td>'+fmtData(f.scadenza)+'</td><td><b>'+esc(f.descrizione||'F24')+'</b><br>'+tributi+'</td><td>'+x.stato+'</td><td>'+fmtData(f.dataPagamento)+'</td><td style="text-align:right">'+eur(x.totale)+'</td><td>'+esc(f.documento||'')+'<br>'+esc(f.protocollo||'')+'</td></tr>';
    }).join('');
    var w=window.open('','_blank');if(!w)return;
    w.document.write('<!doctype html><html lang="it"><head><meta charset="utf-8"><title>Tasse e F24 '+annoSel+'</title>'
      +'<style>body{font-family:Arial,sans-serif;color:#111}table{width:100%;border-collapse:collapse;font-size:12px}th,td{border:1px solid #bbb;padding:6px;vertical-align:top}th{background:#eee}@media print{button{display:none}}</style></head><body>'
      +'<h1>Tasse e F24 '+annoSel+'</h1><p>Totale '+eur(r.totale)+' · In ritardo '+eur(r.totRitardo)+' · Da pagare '+eur(r.totDaPagare)+' · Pagate '+eur(r.totPagate)+'</p>'
      +'<table><thead><tr><th>Scadenza</th><th>F24 / tributi</th><th>Stato</th><th>Pagamento</th><th>Importo</th><th>Documento / protocollo</th></tr></thead><tbody>'+rows+'</tbody></table>'
      +'<h2>Checklist documenti</h2><ul>'+CHECK.map(function(c){return '<li>'+(salvata[c[0]]?'☑':'☐')+' '+esc(c[1])+'</li>';}).join('')+'</ul>'
      +'<button onclick="window.print()">Stampa / salva PDF</button></body></html>');
    w.document.close();
  };
  wrap();
  var tries=0,timer=setInterval(function(){if(wrap()||++tries>=40)clearInterval(timer);badge();},1200);
  console.info('[v253] Tasse e F24: anno, scadenze, gruppi, checklist, export commercialista');
})();

/* ═══ v255: Backup/impronta mobile a tutta larghezza ═══
   La voce mobile apriva Backup con mobApriDesktop(): su telefono restava
   sidebar desktop e pannello passkey stretto/tagliato. In viewport mobile,
   quando Backup è la sezione attiva, sidebar nascosta e contenuto full width.
   Dashboard/Immobili/Clienti non toccate. */
(function(){
  if(window.__v255MobileBackupPatch)return;window.__v255MobileBackupPatch=true;
  var style=document.createElement('style');style.id='v255-mobile-backup-style';
  style.textContent=[
    '@media(max-width:820px){',
    ' body.v255-mobile-backup #app-sidebar,body.v255-mobile-backup .sidebar{display:none !important}',
    ' body.v255-mobile-backup .main{margin-left:0 !important;width:100% !important;max-width:100vw !important;min-width:0 !important;overflow-x:hidden !important}',
    ' body.v255-mobile-backup .topbar{width:100%;box-sizing:border-box;padding-left:10px !important;padding-right:10px !important;gap:8px}',
    ' body.v255-mobile-backup .topbar-right{display:none !important}',
    ' body.v255-mobile-backup #sec-backup{width:100% !important;max-width:100% !important;box-sizing:border-box;padding:10px 10px 92px !important;overflow-x:hidden !important}',
    ' body.v255-mobile-backup #sec-backup .bk-griglia{grid-template-columns:1fr !important;width:100%}',
    ' body.v255-mobile-backup #v236-passkey-panel{width:100% !important;max-width:100% !important;box-sizing:border-box;overflow-wrap:anywhere}',
    ' body.v255-mobile-backup #v236-passkey-panel .v236-tools{display:grid !important;grid-template-columns:1fr !important;width:100%}',
    ' body.v255-mobile-backup #v236-passkey-panel .v236-tools>*{width:100% !important;max-width:100% !important;min-width:0 !important;box-sizing:border-box}',
    ' body.v255-mobile-backup #v236-passkey-panel input,body.v255-mobile-backup #v236-passkey-panel select,body.v255-mobile-backup #v236-passkey-panel button{width:100% !important;min-height:44px;box-sizing:border-box;white-space:normal !important}',
    ' body.v255-mobile-backup #v236-passkey-panel .v236-register{font-size:1rem;font-weight:800}',
    ' body.v255-mobile-backup #v236-passkey-panel .v236-status{grid-template-columns:1fr !important}',
    ' body.v255-mobile-backup .wa-fab{display:none !important}',
    '}'
  ].join('\n');
  (document.head||document.documentElement).appendChild(style);
  function isPhone(){return Math.min(window.innerWidth||9999,document.documentElement.clientWidth||9999)<=820;}
  function sync(){
    var sec=document.getElementById('sec-backup');
    var on=!!(isPhone()&&sec&&sec.classList.contains('active'));
    document.body.classList.toggle('v255-mobile-backup',on);
    return on;
  }
  var previousOpen=window.__v237OpenBiometric;
  window.__v237OpenBiometric=function(){
    try{sessionStorage.setItem('v255_backup_from_mobile','1');}catch(e){}
    if(typeof previousOpen==='function')previousOpen();
    else if(typeof window.mobApriDesktop==='function')window.mobApriDesktop('backup');
    var tries=0,timer=setInterval(function(){
      sync();
      var panel=document.getElementById('v236-passkey-panel');
      if(panel&&sync()){clearInterval(timer);panel.scrollIntoView({block:'start'});}
      else if(++tries>=30)clearInterval(timer);
    },120);
  };
  sync();
  window.addEventListener('resize',sync,{passive:true});
  try{new MutationObserver(sync).observe(document.documentElement,{attributes:true,subtree:true,attributeFilter:['class']});}catch(e){}
  setInterval(sync,800);
  console.info('[v255] Backup/impronta mobile full width, sidebar desktop nascosta');
})();

/* ═══ v256: collegamento agente + watchdog sync ═══
   Screenshot 25/12: home con "Agente non collegato", sync idle e KPI
   parziali. Il resolver originale collega solo usrRef o nome identico.
   Qui aggiungiamo solo match univoci (email, nome normalizzato/invertito,
   unico agente attivo senza usrRef per manager). Il collegamento viene
   salvato in D.agenti SOLO dopo sync cloud ok: con dati parziali non si
   scrive nulla, per non spingere un archivio incompleto sul cloud.
   Dashboard/Clienti/Immobili non vengono ridisegnate o alterate. */
(function(){
  if(window.__v256AgentSync) return; window.__v256AgentSync=true;
  var original=window._agenteCorrente;
  var attempts=0,lastAttempt=0,persistedFor='';
  function norm(s){return String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9@.]+/g,' ').trim();}
  function tokens(s){return norm(s).split(/\s+/).filter(Boolean);}
  function sameTokens(a,b){var x=tokens(a).sort(),y=tokens(b).sort();return x.length>1&&x.length===y.length&&x.every(function(v,i){return v===y[i];});}
  function user(){try{return window._currentUser||null;}catch(e){return null;}}
  function agents(){return (window.D&&Array.isArray(window.D.agenti))?window.D.agenti:[];}
  function active(a){var s=norm(a&&(a.stato||a.status));return !a||(!a.archiviato&&!a.eliminato&&s!=='inattivo'&&s!=='archiviato'&&s!=='eliminato');}
  function result(a,i,via){return {uuid:a.uuid||'',nome:a.nome||'',ref:i,_via:via};}
  function unique(list,via){return list.length===1?result(list[0].a,list[0].i,via):null;}
  function resolve(){
    try{if(typeof original==='function'){var o=original();if(o&&o.nome)return o;}}catch(e){}
    var u=user();if(!u)return null;
    var list=agents().map(function(a,i){return {a:a,i:i};}).filter(function(x){return x.a&&active(x.a);});
    var ids=[u.id,u.email,u.user].map(norm).filter(Boolean);
    var byRef=list.filter(function(x){return x.a.usrRef&&ids.indexOf(norm(x.a.usrRef))>=0;});
    var found=unique(byRef,'usrRef-email');if(found)return found;
    var email=norm(u.email||u.user);
    if(email&&email.indexOf('@')>0){
      found=unique(list.filter(function(x){return norm(x.a.email)===email;}),'email');if(found)return found;
    }
    var nome=u.nome||'';
    if(nome){
      found=unique(list.filter(function(x){return sameTokens(x.a.nome,nome);}),'nome-normalizzato');if(found)return found;
      var ut=tokens(nome);
      found=unique(list.filter(function(x){var at=tokens(x.a.nome);return ut.length>1&&ut.every(function(t){return at.indexOf(t)>=0;});}),'nome-token');if(found)return found;
    }
    var role=norm(u.ruolo||u.role);
    if(role==='manager'||role==='titolare'||role==='admin'){
      found=unique(list.filter(function(x){return !x.a.usrRef;}),'unico-agente-manager');if(found)return found;
    }
    return null;
  }
  window._agenteCorrente=resolve;
  window.__v256ResolveAgent=resolve;
  function persistIfSafe(){
    var u=user(),s=window._cloudSyncStatus||{};
    if(!u||!u.id||s.state!=='ok')return false;
    var key=String(u.id)+'|'+String(s.lastOk||'');
    if(persistedFor===key)return false;
    var r=resolve();if(!r)return false;
    var a=agents()[r.ref];if(!a)return false;
    persistedFor=key;
    if(!a.usrRef){
      a.usrRef=String(u.id);
      try{if(typeof window.saveD==='function')window.saveD();}catch(e){console.warn('[v256] salvataggio collegamento agente',e);}
      console.info('[v256] agente collegato a utente',r.nome,r._via);
    }
    return true;
  }
  function loggedIn(){
    var u=user();if(!u||!(u.id||u.email||u.user))return false;
    var ls=document.getElementById('login-screen');
    return !ls||ls.style.display==='none'||getComputedStyle(ls).display==='none';
  }
  function refresh(){
    persistIfSafe();
    try{if(typeof window.mobRefresh==='function')window.mobRefresh();}catch(e){}
    try{if(typeof window._updateSyncBadge==='function')window._updateSyncBadge();}catch(e){}
  }
  function watchdog(){
    if(!loggedIn())return;
    var s=window._cloudSyncStatus||{state:'idle'};
    if(s.state==='ok'){persistIfSafe();return;}
    if(s.state!=='idle')return;
    if(!window._cloudReady||typeof window._cloudPullWithRetry!=='function')return;
    var now=Date.now();
    if(attempts>=3||now-lastAttempt<15000)return;
    attempts++;lastAttempt=now;
    console.warn('[v256] sync idle dopo login: avvio pull cloud, tentativo',attempts);
    Promise.resolve(window._cloudPullWithRetry({fromLogin:false})).then(function(ok){
      if(ok){attempts=0;refresh();}
    }).catch(function(e){console.warn('[v256] pull watchdog',e);});
  }
  window.__v256SyncWatchdog=watchdog;
  setTimeout(watchdog,1200);
  setInterval(watchdog,5000);
  document.addEventListener('visibilitychange',function(){if(!document.hidden)setTimeout(watchdog,300);});
  console.info('[v256] collegamento agente robusto e watchdog sync attivi');
})();


/* ═══ v265: testata minimal bianca centrata con logo Frimm ═══
   Solo testata mobile/desktop: contenuti Dashboard/Immobili/Clienti invariati. */
(function(){
  if(window.__v265Header) return; window.__v265Header=true;
  var style=document.createElement('style'); style.id='v265-header-style';
  style.textContent=[
    'html body #mobile-app #mob-header{background:#ffffff!important;background-color:#ffffff!important;background-image:none!important;color:#10233f!important;border-bottom:1px solid #e5eaf2!important;box-shadow:0 6px 22px rgba(16,35,63,.07)!important;padding:calc(12px + env(safe-area-inset-top,0px)) 16px 14px!important;text-align:center}',
    'html body #mobile-app #mob-header-top,html body #mobile-app .mob-hdr-brand{background:transparent!important;background-image:none!important}',
    '#v265-frimm-logo{display:block!important;width:min(150px,43vw)!important;height:48px!important;max-width:150px!important;max-height:48px!important;object-fit:contain!important;object-position:center!important;margin:0 auto 8px!important;padding:0!important;border:0!important;border-radius:0!important;background:transparent!important}',
    '#mob-header::before,#mob-header::after{display:none!important}',
    '#mob-header-top{display:block!important;margin:0!important;position:relative;min-height:34px}',
    '.mob-hdr-brand{text-align:center!important;padding:0 8px 13px;background:linear-gradient(#f5c542,#f5c542) center bottom/54px 4px no-repeat}',
    '#mob-agency{max-width:calc(100% - 156px);margin:0 auto;font-family:var(--font-ui),system-ui,sans-serif!important;font-size:.72rem!important;font-weight:850!important;letter-spacing:.16em!important;color:#315b8f!important;text-shadow:none!important;line-height:1.25!important}',
    '#mob-agency-sub{font-size:1.42rem!important;font-weight:850!important;color:#10233f!important;line-height:1.15!important;margin-top:7px!important;letter-spacing:-.02em}',
    '.mob-hdr-brand::after{content:"Frimm Capital Casa Paestum";display:block;color:#6b7a90;font-size:.82rem;font-weight:600;margin-top:3px}',
    '.mob-hdr-actions{position:absolute!important;right:0;top:0;gap:6px!important}',
    '#mob-build-badge{display:none!important}',
    '#mob-header .mob-icon-btn{width:34px!important;height:34px!important;border-radius:50%!important;background:#f4f7fb!important;border:1px solid #e5eaf2!important;color:#315b8f!important;box-shadow:none!important;backdrop-filter:none!important}',
    '#mob-header .mob-icon-btn-gold{background:#fff7d6!important;border-color:#f1d77a!important;color:#9a6b00!important}',
    '#mob-sync-badge{margin:13px 0 0!important;padding:8px 11px!important;background:#f4f7fb!important;border:1px solid #e5eaf2!important;color:#315b8f!important;box-shadow:none!important;backdrop-filter:none!important;border-radius:999px!important;font-size:.72rem!important}',
    '#mob-search-wrap{margin-top:9px}',
    '#mob-search{background:#f4f7fb!important;border:1px solid #e5eaf2!important;color:#10233f!important;border-radius:14px!important;padding:12px 12px 12px 40px!important;backdrop-filter:none!important;font-size:16px!important}',
    '#mob-search:focus{background:#fff!important;border-color:#b9c9de!important;box-shadow:0 0 0 3px rgba(49,91,143,.09)!important}',
    '#mob-search::placeholder{color:#7a8799!important}',
    '#mob-search-wrap svg{color:#7a8799!important;left:14px!important}',
    'html body #app-sidebar .sb-logo{display:flex!important;flex-direction:column!important;align-items:center!important;background:#ffffff!important;background-color:#ffffff!important;background-image:none!important;text-align:center!important;padding:18px 16px 16px!important;border-bottom:1px solid #e5eaf2!important}',
    '.sb-logo::before{content:"LE CASE DALLA A ALLO Z";order:2;display:block;font-size:.66rem;font-weight:850;letter-spacing:.16em;color:#315b8f;margin:0 0 7px}',
    '#brand-logo-img{order:1;display:block!important;width:min(164px,100%)!important;height:54px!important;max-width:164px!important;max-height:54px!important;object-fit:contain!important;object-position:center!important;margin:0 auto 9px!important;padding:0!important;border:0!important;border-radius:0!important;background:transparent!important}',
    '#brand-logo-agency{display:none!important}',
    '#brand-logo-agent{order:3;display:block!important;justify-content:center!important;font-size:1.05rem!important;font-weight:850!important;color:#10233f!important;margin:0!important}',
    '.sb-logo small::before{display:none!important}',
    '.sb-logo::after{order:4;content:"Frimm Capital Casa Paestum";display:block;color:#6b7a90;font-size:.76rem;font-weight:600;margin-top:3px;padding-bottom:11px;background:linear-gradient(#f5c542,#f5c542) center bottom/54px 4px no-repeat}',
    '#app-version-badge{order:5;margin-top:10px!important;background:#f4f7fb!important;color:#315b8f!important;border:1px solid #e5eaf2}',
    '@media(max-width:380px){.mob-hdr-brand{padding-left:4px;padding-right:4px}#mob-agency{font-size:.64rem!important}#mob-agency-sub{font-size:1.22rem!important}.mob-hdr-brand::after{font-size:.76rem}}'
  ].join('\n');
  (document.body||document.head||document.documentElement).appendChild(style);
  var logoSrc='';
  function findLogo(){
    var imgs=[document.getElementById('brand-logo-img'),document.getElementById('brand-login-logo')];
    for(var i=0;i<imgs.length;i++){var src=imgs[i]&&(imgs[i].currentSrc||imgs[i].src);if(src&&src.length>20&&src!==location.href)return src;}
    if(logoSrc)return logoSrc;
    var scripts=document.scripts||[];
    for(var j=0;j<scripts.length;j++){var m=(scripts[j].textContent||'').match(/KA_LOGO_FRIMM='(data:image\/png;base64,[^']+)'/);if(m){logoSrc=m[1];return logoSrc;}}
    return '';
  }
  function apply(){
    if(style.parentNode&&document.body&&style!==document.body.lastElementChild)document.body.appendChild(style);
    var header=document.getElementById('mob-header');
    if(header){header.style.setProperty('background','#ffffff','important');header.style.setProperty('background-color','#ffffff','important');header.style.setProperty('background-image','none','important');}
    var a=document.getElementById('mob-agency'), sub=document.getElementById('mob-agency-sub');
    if(a&&a.textContent!=='LE CASE DALLA A ALLO Z')a.textContent='LE CASE DALLA A ALLO Z';
    if(sub&&sub.textContent!=='Vincenzo Carnicelli')sub.textContent='Vincenzo Carnicelli';
    var src=findLogo(), brand=document.querySelector('.mob-hdr-brand'), logo=document.getElementById('v265-frimm-logo');
    if(brand&&src){
      if(!logo){logo=document.createElement('img');logo.id='v265-frimm-logo';logo.alt='Logo Frimm';brand.insertBefore(logo,brand.firstChild);}
      if(logo.getAttribute('src')!==src)logo.src=src;
    }
    var side=document.getElementById('brand-logo-img');
    if(side&&src){if(side.getAttribute('src')!==src)side.src=src;side.alt='Logo Frimm';side.style.setProperty('display','block','important');}
    var search=document.getElementById('mob-search');
    if(search&&search.placeholder.indexOf('Cerca clienti')!==0)search.placeholder='Cerca clienti, immobili…';
  }
  apply();
  try{new MutationObserver(apply).observe(document.documentElement,{childList:true,subtree:true,characterData:true});}catch(e){}
  setInterval(apply,1200);
  console.info('[v265] testata bianca con logo Frimm attiva');
})();

/* ═══ v266: login sempre sopra testata/logo e input inseribili ═══
   Urgente 25/12: dopo v265 Vincenzo non riusciva a inserire accesso.
   La testata resta visiva; quando login è aperto non intercetta tocchi.
   Overlay biometrico resta sopra login, fallback password lo nasconde. */
(function(){
  if(window.__v266LoginFix) return; window.__v266LoginFix=true;
  var style=document.createElement('style'); style.id='v266-login-fix-style';
  style.textContent=[
    'html body #login-screen{position:fixed!important;inset:0!important;z-index:200000!important;pointer-events:auto!important;touch-action:manipulation!important}',
    'html body #login-screen input,html body #login-screen button,html body #login-screen a{pointer-events:auto!important;touch-action:manipulation!important;-webkit-tap-highlight-color:transparent}',
    'html body #login-screen #login-user,html body #login-screen #login-pwd{position:relative!important;z-index:3!important;font-size:16px!important;-webkit-user-select:text!important;user-select:text!important;caret-color:#10233f!important}',
    'html body.v266-login-open #mob-header,html body.v266-login-open #app-sidebar,html body.v266-login-open #v265-frimm-logo{pointer-events:none!important}',
    'html body #v236-lock{z-index:200001!important;pointer-events:auto!important}',
    'html body #v236-lock button{pointer-events:auto!important;touch-action:manipulation!important}'
  ].join('\n');
  (document.head||document.documentElement).appendChild(style);
  function visible(el){return !!el&&getComputedStyle(el).display!=='none'&&getComputedStyle(el).visibility!=='hidden';}
  function sync(){
    var login=document.getElementById('login-screen'), lock=document.getElementById('v236-lock');
    var lockOpen=visible(lock), loginOpen=!!login&&getComputedStyle(login).display!=='none';
    document.body.classList.toggle('v266-login-open',loginOpen&&!lockOpen);
    if(login){
      if(document.body&&login.parentNode===document.body&&document.body.lastElementChild!==login&&!lockOpen)document.body.appendChild(login);
      login.style.setProperty('z-index','200000','important');
      login.style.setProperty('pointer-events',lockOpen?'none':'auto','important');
      if(!lockOpen&&loginOpen)login.style.setProperty('visibility','visible','important');
    }
    ['login-user','login-pwd'].forEach(function(id){
      var input=document.getElementById(id); if(!input)return;
      input.disabled=false; input.readOnly=false;
      input.removeAttribute('disabled'); input.removeAttribute('readonly');
      input.style.setProperty('pointer-events','auto','important');
      input.style.setProperty('position','relative','important');
      input.style.setProperty('z-index','3','important');
    });
  }
  document.addEventListener('pointerdown',function(e){
    var input=e.target&&e.target.closest&&e.target.closest('#login-user,#login-pwd');
    if(input){sync();setTimeout(function(){try{input.focus({preventScroll:true});}catch(err){input.focus();}},0);}
  },true);
  sync();
  try{new MutationObserver(sync).observe(document.documentElement,{childList:true,subtree:true});}catch(e){}
  setInterval(sync,500);
  console.info('[v266] login sopra testata/logo, input email/password attivi');
})();
