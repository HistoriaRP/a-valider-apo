// À valider : ouvre les paquets chiffrés, montre les sujets, garde les réponses du staff.
const $ = (s, r = document) => r.querySelector(s), S = crypto.subtle, dec = new TextDecoder(), enc = new TextEncoder();
const d64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)), e64 = (u) => btoa(String.fromCharCode(...u));
const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const simple = (n) => n.normalize("NFD").replace(/[^A-Za-z0-9]/g, "").toUpperCase(), plat = (t) => String(t).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const garde = { lire(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }, poser(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } }, oter(k) { try { localStorage.removeItem(k); } catch { /* rien à ôter */ } } };
const DEFAUT = ["On garde", "On change", "À discuter"], QUI = { ia: "Choisi par l'IA", enzo: "Choisi par Enzo, à confirmer", mod: "Réglage d'un mod", attente: "Pas encore décidé", staff: "Question du staff" };
const DEPART = Date.UTC(2026, 11, 28), minute = () => Math.floor((Date.now() - DEPART) / 60000), MOTS = 600;
const vierge = () => ({ v: {}, a: {}, d: {}, f: {} }); // v : id -> [choix, minute, mot] ; a : question ajoutée -> [titre, minute] ; d : décision -> [texte, minute] ; f : fichier proposé -> [titre, minute, sujet, chemin]
let M, SUJ = [], CHAP = [], VILLES = [], TOUS = {}, moi, chapitre = "", filtre = "premier", mot = "", envoi, enCours = false, rate = false;

// ---------------------------------------------------------------- ouverture
async function ouvrir(cle, iv, c) { return new Uint8Array(await S.decrypt({ name: "AES-GCM", iv }, await S.importKey("raw", cle, "AES-GCM", false, ["decrypt"]), c)); }
async function fichier(k, f) { const r = await fetch("d/" + f); if (!r.ok) throw new Error("fichier absent"); const u = new Uint8Array(await r.arrayBuffer()); return ouvrir(d64(k), u.subarray(0, 12), u.subarray(12)); }
async function entrer(ident) {
  const r = await fetch("d/k.json", { cache: "no-store" }); if (!r.ok) throw new Error("Le site ne répond pas. Réessaie dans une minute."); const t = await r.json();
  if (ident.nom !== undefined) {
    const b = new Uint8Array(await S.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: d64(t.sel), iterations: t.iter }, await S.importKey("raw", enc.encode(simple(ident.nom) + ":" + ident.mdp), "PBKDF2", false, ["deriveBits"]), 512));
    ident = { i: e64(b.subarray(0, 16)), k: e64(b.subarray(32, 64)) };
  }
  const e = t.m.find((x) => x.i === ident.i); if (!e) return false;
  M = JSON.parse(dec.decode(await ouvrir(d64(ident.k), d64(e.v), d64(e.c)))); garde.poser("av_i", ident);
  SUJ = []; CHAP = [{ id: "direct", t: "En direct" }, { id: "questions", t: "Vos questions" }];
  for (const p of M.packs) { const x = JSON.parse(dec.decode(await fichier(p.k, p.f))); VILLES = x.villes; CHAP.push(...x.chapitres); SUJ.push(...x.sujets.map((s) => ({ ...s, k: p.k }))); }
  moi = Object.assign(vierge(), garde.lire("av_r_" + M.nom)); TOUS = { [M.nom]: moi };
  $("#copier").hidden = !!M.relais && !M.chef; $("#entree").hidden = true; $("#appli").hidden = false; dessiner(); await relire(); return true;
}
$("#porte").addEventListener("submit", async (ev) => {
  ev.preventDefault(); const b = $("#porte button"); b.disabled = true; b.textContent = "Vérification…"; $("#erreur").textContent = "";
  try { if (!await entrer({ nom: $("#nom").value, mdp: $("#mdp").value.trim() })) $("#erreur").textContent = "Nom ou mot de passe inconnu."; else $("#mdp").value = ""; }
  catch (e) { $("#erreur").textContent = e.name === "OperationError" ? "Nom ou mot de passe inconnu." : e.message; } finally { b.disabled = false; b.textContent = "Entrer"; }
});
$("#sortir").onclick = async () => { clearTimeout(envoi); if (aEnvoyer()) await envoyer(); garde.oter("av_i"); location.reload(); };

// ---------------------------------------------------------------- réponses partagées : un dépôt GitHub privé, un fichier par membre (r/), les sons et images proposés (f/)
const ouSuisJe = () => M.relais.url + "/contents/" + (M.relais.d || "");
async function appel(chemin, o = {}) {
  for (let n = 0; ; n++) {
    const r = await fetch(ouSuisJe() + chemin, { cache: "no-store", ...o, headers: { Accept: "application/vnd.github+json", ...(M.relais.cle ? { Authorization: "Bearer " + M.relais.cle } : {}), ...o.headers } });
    const frein = r.status === 429 || (r.status === 403 && (r.headers.get("retry-after") || r.headers.get("x-ratelimit-remaining") === "0"));
    reste = +(r.headers.get("x-ratelimit-remaining") ?? reste); if (!frein || n > 3) return r; lent = 4; setTimeout(() => { lent = 1; }, 600000); await dodo(1000 * Math.min(60, +r.headers.get("retry-after") || 20));
  }
}
let reste = 5000, lent = 1; // requêtes encore permises cette heure par GitHub ; lent : après un frein, on écrit quatre fois moins souvent
const dodo = (ms) => new Promise((f) => setTimeout(f, ms));
const enB64 = (b) => new Promise((ok, non) => { const f = new FileReader(); f.onload = () => ok(f.result.slice(f.result.indexOf(",") + 1)); f.onerror = () => non(new Error("fichier illisible")); f.readAsDataURL(b); });
const ecrire = async (chemin, corps, message, plus = {}) => appel(chemin, { method: "PUT", body: JSON.stringify({ message, content: await enB64(corps), ...plus }) });
const brut = (chemin) => appel(chemin, { headers: { Accept: "application/vnd.github.raw+json" } });
const fiche = (nom) => simple(nom) + ".json", SHA = {};
function reunir(a, b) { const r = vierge(); for (const q of Object.keys(r)) for (const x of [a, b]) for (const [k, l] of Object.entries(x[q] || {})) if (!r[q][k] || l[1] >= r[q][k][1]) r[q][k] = l; return r; } // deux appareils : la réponse la plus récente gagne
const range = (x) => JSON.stringify(Object.values(reunir(x, vierge())).map((q) => Object.entries(q).sort(([a], [b]) => (a < b ? -1 : 1))));
let enLigne = null, premier = 0, envoiFichier = false; const aEnvoyer = () => !!M?.relais && range(enLigne || vierge()) !== range(moi), ecritLa = () => $("#liste").contains(document.activeElement) && document.activeElement.matches("textarea,input:not([type=radio])");
let lecture = false;
async function relire(discret = false) {
  if (!M.relais) return etat("Gardé sur cet appareil : copie ton bilan à la fin", false);
  if (lecture) return; lecture = true; if (!discret) etat("Lecture des avis…"); const avant = discret ? new Set(journal().map((e) => e.k)) : null, moiAvant = range(moi), questions = ajoutes().length;
  try {
    const r = await appel("r", { cache: "no-cache" }); if (!r.ok && r.status !== 404) throw new Error(r.status);
    const la = new Map((r.ok ? await r.json() : []).map((f) => [f.name, f.sha])), noms = M.membres.filter((n) => la.has(fiche(n)) && la.get(fiche(n)) !== SHA[n]);
    await Promise.all([0, 1, 2, 3].map(async () => { while (noms.length) { const n = noms.shift(), q = await brut("r/" + fiche(n)); if (!q.ok) throw new Error(q.status); const x = Object.assign(vierge(), await q.json()); SHA[n] = la.get(fiche(n)); if (n === M.nom) { enLigne = x; moi = TOUS[n] = reunir(x, moi); garde.poser("av_r_" + M.nom, moi); } else TOUS[n] = x; } }));
    enLigne ??= vierge(); lecture = false;
    if (!ecritLa() && !bouton && (!discret || range(moi) !== moiAvant || ajoutes().length !== questions)) dessiner(); else rafraichir();
    if (avant) annoncer(journal().filter((e) => e.n !== M.nom && !avant.has(e.k)));
    if (aEnvoyer()) { if (discret) bientot(); else await envoyer(); } else etat("Enregistré, en direct");
  } catch { lecture = false; etat("Avis des autres illisibles : nouvel essai bientôt", true); }
}
async function envoyer() {
  clearTimeout(envoi); premier = 0; if (!M.relais || enCours) return; if (!enLigne) return relire(); // jamais écrire par-dessus un fichier qu'on n'a pas lu
  if (!aEnvoyer()) return etat("Enregistré, en direct");
  const x = structuredClone(moi), n = Object.keys(x.v).length; enCours = true; etat("Envoi…"); let conflit = false;
  try {
    const r = await ecrire("r/" + fiche(M.nom), new Blob([JSON.stringify(x)]), `${M.nom} : ${n} réponse${n > 1 ? "s" : ""}`, SHA[M.nom] ? { sha: SHA[M.nom] } : {});
    if (r.ok) { SHA[M.nom] = (await r.json()).content.sha; enLigne = x; rate = false; etat("Enregistré, en direct"); }
    else if (r.status === 409 || r.status === 422) conflit = true; // un autre appareil ou un autre membre vient d'écrire : on relit, on réunit, on renvoie
    else throw new Error(r.status);
  } catch { rate = true; etat("Pas envoyé : gardé ici, nouvel essai bientôt", true); }
  enCours = false; if (conflit) { delete SHA[M.nom]; enLigne = null; await dodo(1000 + 2000 * Math.random()); return relire(); }
  if (aEnvoyer()) { if (!rate) etat("Gardé, envoi dans un instant"); bientot(rate ? 30000 : 6000); }
}
function bientot(d = 6000) { premier ||= Date.now(); clearTimeout(envoi); envoi = setTimeout(envoyer, Math.max(0, Math.min(d * lent, premier + 25000 * lent - Date.now()))); } // GitHub accepte 500 écritures par heure : on groupe les clics
function changer() { if (!garde.poser("av_r_" + M.nom, moi) && !M.relais) etat("Ce navigateur refuse de garder tes réponses", true); jauge(); if (M.relais) { etat("Gardé, envoi dans un instant"); bientot(); } else etat("Gardé sur cet appareil : copie ton bilan à la fin"); }
const etat = (t, mal = false) => { $("#etat").textContent = t; $("#etat").classList.toggle("mal", mal); };
const SORTES = { mp3: "audio/mpeg", ogg: "audio/ogg", opus: "audio/ogg", wav: "audio/wav", m4a: "audio/mp4", aac: "audio/aac", flac: "audio/flac", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" }, sorte = (f) => SORTES[f.split(".").pop().toLowerCase()], LOURD = 20;
addEventListener("beforeunload", (e) => { if (envoiFichier || (rate && aEnvoyer())) e.preventDefault(); });
document.addEventListener("visibilitychange", () => { if (document.hidden && M?.relais && aEnvoyer()) return envoyer(); if (!document.hidden && M?.relais && !document.activeElement?.matches("textarea,input") && Date.now() - (relire.t || 0) > 5000) { relire.t = Date.now(); relire(true); } });
async function direct() { for (;;) { await dodo(reste < 1500 ? 60000 : 12000); if (M?.relais && !document.hidden && !enCours) await relire(true); } } // en direct : une lecture toutes les 12 s, page visible
direct();

// ---------------------------------------------------------------- sujets, avis, décisions
const ajoutes = () => Object.entries(TOUS).flatMap(([n, x]) => Object.entries(x.a).filter(([, l]) => l[0]).map(([id, l]) => ({ id, ch: "questions", qui: "staff", t: l[0], p: "Demandé par " + n + ".", o: ["Oui", "Non", "À discuter"] })));
const sujets = () => [...ajoutes(), ...SUJ], options = (s) => s.o || DEFAUT;
const avis = (id) => Object.entries(TOUS).filter(([, x]) => x.v[id] && (x.v[id][0] >= 0 || x.v[id][2])).map(([n, x]) => ({ n, c: x.v[id][0], m: x.v[id][2] || "" }));
const decision = (id) => Object.values(TOUS).map((x) => x.d[id]).filter((l) => l?.[0]).sort((a, b) => b[1] - a[1])[0]?.[0] || "";
const desaccord = (id) => new Set(avis(id).filter((a) => a.c >= 0).map((a) => a.c)).size > 1, repondu = (id) => { const r = moi.v[id]; return !!r && (r[0] >= 0 || !!r[2]); };
const proposes = (id) => Object.entries(TOUS).flatMap(([n, x]) => Object.entries(x.f || {}).filter(([, l]) => l[0] && l[2] === id && /^f\/[a-z0-9]+\.[a-z0-9]+$/.test(l[3]) && sorte(l[3])).map(([k, l]) => ({ k, n, t: l[0], q: l[1], c: l[3], son: sorte(l[3]).startsWith("audio") }))).sort((a, b) => a.q - b.q);
const journal = () => { const par = new Map(sujets().map((s) => [s.id, s])), l = []; for (const [n, x] of Object.entries(TOUS)) {
  for (const [id, r] of Object.entries(x.v)) if (id.startsWith("f:") && r[0] === 1) { const q = Object.values(TOUS).map((y) => y.f?.[id.slice(2)]).find((y) => y?.[0]); if (q && par.has(q[2])) l.push({ k: n + "p" + id, n, q: r[1], id: q[2], t: `choisit « ${q[0]} »` }); } else if (par.has(id) && (r[0] >= 0 || r[2])) l.push({ k: `${n}v${id}${r[1]}${r[0]}`, n, q: r[1], id, t: r[0] >= 0 ? `a répondu « ${options(par.get(id))[r[0]]} »` : "a laissé un mot", m: r[2] });
  for (const [id, r] of Object.entries(x.a)) if (r[0]) l.push({ k: `${n}a${id}`, n, q: r[1], id, t: "a ajouté une question" });
  for (const [id, r] of Object.entries(x.d)) if (r[0] && par.has(id)) l.push({ k: `${n}d${id}${r[1]}`, n, q: r[1], id, t: `a décidé « ${r[0]} »`, fort: 1 });
  for (const [id, r] of Object.entries(x.f || {})) if (r[0] && par.has(r[2]) && sorte(r[3])) l.push({ k: `${n}f${id}`, n, q: r[1], id: r[2], t: `a ajouté ${sorte(r[3]).startsWith("audio") ? "un son" : "une image"} « ${r[0]} »`, fort: 1 });
} return l.map((e) => ({ ...e, s: par.get(e.id) })).filter((e) => e.s).sort((a, b) => b.q - a.q); };
const quand = (q) => { const d = Math.max(0, minute() - q); return d < 2 ? "à l'instant" : d < 60 ? `il y a ${d} min` : d < 1440 ? `il y a ${Math.floor(d / 60)} h` : new Date(DEPART + q * 60000).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" }); };
function leDirect() {
  const l = journal(), t = sujets().length; if (!M.relais) return `<h2>En direct</h2><p class="vide">Le direct n'est pas encore branché.</p>`;
  return `<h2>En direct</h2><h4>Qui a répondu</h4><div class="qui-la">${M.membres.map((n) => { const v = sujets().filter((s) => { const r = TOUS[n]?.v[s.id]; return r && (r[0] >= 0 || r[2]); }).length, f = proposesPar(n), d = l.find((e) => e.n === n); return `<div><b>${esc(n)}</b><span>${v} réponse${v > 1 ? "s" : ""}${f ? `, ${f} fichier${f > 1 ? "s" : ""}` : ""}</span><i><u style="width:${Math.min(100, 100 * v / t)}%"></u></i><small>${d ? quand(d.q) : "rien coché pour l'instant"}</small></div>`; }).join("")}</div>
<h4>Ce qui vient de se passer</h4><ol class="fil-direct">${l.slice(0, 80).map((e) => `<li class="${e.fort ? "fort" : ""}"><button type="button" data-aller="${esc(e.id)}"><b>${esc(e.n)}</b> ${esc(e.t)}<span>${esc(CHAP.find((x) => x.id === e.s.ch).t)} : ${esc(e.s.t)}</span>${e.m ? `<q>${esc(e.m)}</q>` : ""}<small>${quand(e.q)}</small></button></li>`).join("") || `<li class="vide">Personne n'a encore répondu.</li>`}</ol>`;
}
const proposesPar = (n) => Object.values(TOUS[n]?.f || {}).filter((r) => r[0]).length;
function rafraichir() { // en direct, sans toucher à ce que la personne écrit ou écoute
  const poser = (e, h) => { if (e && e.dataset.h !== h) { e.innerHTML = h; e.dataset.h = h; } };
  if (chapitre === "direct") { const y = scrollY; $("#liste").innerHTML = leDirect(); scrollTo(0, y); }
  else for (const s of voulus()) { const a = document.getElementById("s-" + s.id); if (!a) continue; poser($(".avis", a), lesAvis(s)); poser($(".fin", a), laDecision(s)); if (!bouton || !a.contains(bouton)) poser($(".propos", a), lesPropos(s)); }
  nav(); jauge();
}
let bulle; function annoncer(l) { if (!l.length) return; const e = l[0], b = $("#nouveau"); b.innerHTML = `<b>${esc(e.n)}</b> ${esc(e.t)} <span>${esc(e.s.t)}</span>${l.length > 1 ? ` <small>et ${l.length - 1} autre${l.length > 2 ? "s" : ""}</small>` : ""}`; b.dataset.aller = l.length > 1 ? "" : e.id; b.hidden = false; clearTimeout(bulle); bulle = setTimeout(() => { b.hidden = true; }, 7000); }
function aller(id) { $("#nouveau").hidden = true; mot = $("#cherche").value = ""; if (!id) { chapitre = "direct"; dessiner(); return scrollTo(0, 0); } chapitre = sujets().find((s) => s.id === id).ch; filtre = "tout"; dessiner(); document.getElementById("s-" + id)?.scrollIntoView(); }
document.addEventListener("click", (e) => { const b = e.target.closest("[data-aller]"); if (b) aller(b.dataset.aller); });
const FILTRES = { premier: ["En premier", (s) => s.u || s.ch === "questions"], reste: ["Sans ma réponse", (s) => !repondu(s.id)], desaccord: ["Pas d'accord", (s) => desaccord(s.id) && !decision(s.id)], tranche: ["Tranchés", (s) => !!decision(s.id)], tout: ["Tout", () => true] };
const voulus = () => sujets().filter((s) => (!chapitre || s.ch === chapitre) && (mot ? plat([s.gr, s.t, s.p, s.c, ...(s.x || []), ...(s.l || []).flat(), ...(s.m || []).map((q) => q[0]), ...(s.son || []).flatMap((q) => [q.t, q.dit])].join(" ")).includes(mot) : FILTRES[filtre][1](s)));

const JOUE = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 1v14l11-7z"/></svg>', PAUSE = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 1h4v14H3zM9 1h4v14H9z"/></svg>';
const lesAvis = (s) => { const l = avis(s.id), n = l.filter((a) => a.c >= 0).length, noms = (x) => x.map((a) => a.n === M.nom ? "toi" : a.n).join(", ");
  return (n ? `<h4>${n} voix</h4>` + options(s).map((o, i) => [o, l.filter((a) => a.c === i)]).filter(([, x]) => x.length).map(([o, x]) => `<div class="voix"><span>${esc(o)}</span><i><u style="width:${100 * x.length / n}%"></u></i><b>${x.length}</b><small>${esc(noms(x))}</small></div>`).join("") : "") + l.filter((a) => a.m).map((a) => `<div class="mot"><b>${esc(a.n === M.nom ? "Toi" : a.n)}</b> : ${esc(a.m)}</div>`).join(""); };
const laDecision = (s) => { const d = decision(s.id); return d ? `<div class="tranche"><b>Décidé :</b> ${esc(d)}</div>` : ""; };
const FORME = [(x, y) => `<circle cx="${x}" cy="${y}" r="75"/>`, (x, y) => `<rect x="${x - 70}" y="${y - 70}" width="140" height="140"/>`, (x, y) => `<path d="M${x} ${y - 95}l90 160h-180z"/>`, (x, y) => `<path d="M${x} ${y - 100}l100 100l-100 100l-100-100z"/>`];
const plan = (s) => { let n = 0; const nb = s.m.filter((q) => q[0]).length; // 10 240 m de côté, nord en haut
  return `<figure class="plan"><div class="fond" tabindex="0" role="group" aria-label="Carte : ${esc(s.t)}"><div><img alt="" data-img="${esc(s.plan)}"><svg viewBox="0 0 10240 10240" aria-hidden="true">${VILLES.map(([v, x, z]) => `<text class="ville" x="${x}" y="${10240 - z - 130}">${esc(v)}</text>`).join("")}${s.m.map(([nom, x, z, g = 0]) => nom ? `<g class="lieu"><circle cx="${x}" cy="${10240 - z}" r="190"/><text x="${x}" y="${10240 - z + 88}">${++n}</text></g>` : `<g class="pt g${g}">${FORME[g](x, 10240 - z)}</g>`).join("")}</svg></div></div>
<figcaption>${nb ? `<ol>${s.m.map((q) => `<li>${esc(q[0])}</li>`).join("")}</ol>` : `<ul>${s.lg.map((t, g) => `<li><svg viewBox="-110 -110 220 220" aria-hidden="true"><g class="pt g${g}">${FORME[g](0, 0)}</g></svg>${esc(t)}</li>`).join("")}</ul>`}<small>Carte Green County par Hellmaker2a</small></figcaption></figure>`; };
const BANDEAU = { serveur: "En ce moment sur le serveur, provisoire", regle: "En ce moment dans le règlement, provisoire", eteint: "Pas en jeu pour le moment", rien: "Pour le moment" };
const lecteur = (q, attr) => `<div class="son"><button type="button" ${attr} aria-label="Écouter : ${esc(q.t)}">${JOUE}</button><div>${esc(q.t)}${q.dit ? `<small>${esc(q.dit)}</small>` : ""}<div class="fil"><i></i></div></div></div>`;
const lesPropos = (s) => { const l = proposes(s.id); return l.length ? `<h4>Proposé par le staff</h4><div class="sons">${l.map((q) => { const e = { t: q.t, dit: "Par " + q.n }, o = q.n === M.nom ? `<button type="button" class="oter" data-oter="${esc(q.k)}">Retirer</button>` : ""; const pour = avis("f:" + q.k), moiAussi = pour.some((a) => a.n === M.nom); return `<div class="propo">${q.son ? lecteur(e, `data-son data-propo="${esc(q.c)}"`) : `<div class="son"><button type="button" class="voir" data-voir="${esc(q.c)}">Voir</button><div>${esc(q.t)}<small>Par ${esc(q.n)}</small></div></div>`}<div class="choisir"><button type="button" data-pour="${esc(q.k)}" aria-pressed="${moiAussi}">${moiAussi ? "Choisi" : "Je choisis celui-là"}</button>${o}${pour.length ? `<small>${pour.length} voix : ${esc(pour.map((a) => a.n === M.nom ? "toi" : a.n).join(", "))}</small>` : ""}</div></div>`; }).join("")}</div>` : ""; };
const formFichier = (s) => M.relais ? `<details class="aj" ${s.aj ? "open" : ""}><summary>${s.son || s.aj ? "Proposer un autre son" : "Ajouter un son ou une image"}</summary><form class="envoi"><label>Le fichier (mp3, ogg, wav, m4a, flac, png, jpg, webp ; ${LOURD} Mo au plus)<input type="file" accept="audio/*,image/png,image/jpeg,image/webp,image/gif,.mp3,.ogg,.opus,.wav,.m4a,.flac"></label><label>Son titre, et à quoi il sert<input type="text" maxlength="120"></label><button class="plein">Envoyer au staff</button><output></output></form></details>` : s.aj ? `<p class="aj">L'envoi de fichiers ouvre bientôt.</p>` : "";
const textes = (x) => { const l = `<ul class="mots">${x.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>`; return x.length > 12 ? `<details class="longue"><summary>Lire les ${x.length} phrases</summary>${l}</details>` : l; };
function carte(s) {
  const r = moi.v[s.id] || [-1, 0, ""], corps = `<div class="texte">${BANDEAU[s.et] ? `<div class="enplace ${s.et}">${BANDEAU[s.et]}</div>` : ""}<p>${esc(s.p)}</p>${s.c ? `<p>${esc(s.c)}</p>` : ""}${s.x ? textes(s.x) : ""}${s.l ? `<dl>${s.l.map(([a, b]) => `<dt>${esc(a)}</dt><dd>${esc(b)}</dd>`).join("")}</dl>` : ""}</div>`;
  return `<article id="s-${esc(s.id)}" data-id="${esc(s.id)}"><div class="num">${s.no || "?"}</div><div class="corps">
<div class="tete"><h3>${esc(s.t)}</h3><span class="qui ${s.qui}">${QUI[s.qui]}</span></div>
${s.img ? `<div class="deux">${corps}<button type="button" class="photo" data-grand aria-label="Voir la photo en grand : ${esc(s.t)}"><img alt="" data-img="${esc(s.img)}"></button></div>` : corps}
${s.m ? plan(s) : ""}
${s.son ? `<h4>${s.et === "serveur" ? "Les sons en place en ce moment" : "Les sons"}</h4><div class="sons">${s.son.map((q, i) => lecteur(q, `data-son="${i}"`)).join("")}</div>` : ""}
<div class="propos">${lesPropos(s)}</div>${formFichier(s)}
<fieldset><legend>${esc(s.q || "On garde comme ça ?")}</legend><div class="choix">${options(s).map((o, i) => `<label><input type="radio" name="c-${esc(s.id)}" value="${i}" ${r[0] === i ? "checked" : ""}>${esc(o)}</label>`).join("")}</div>
<textarea rows="1" maxlength="${MOTS}" placeholder="Un mot à ajouter ? (facultatif)" aria-label="Ton mot sur : ${esc(s.t)}">${esc(r[2])}</textarea></fieldset>
<div class="avis">${lesAvis(s)}</div><div class="fin">${laDecision(s)}</div>
${M.chef ? `<details><summary>${decision(s.id) ? "Changer la décision" : "Trancher"}</summary><form><input maxlength="${MOTS}" aria-label="Décision finale" placeholder="La décision finale" value="${esc(decision(s.id))}"><button class="plein">Trancher</button></form></details>` : ""}
</div></article>`;
}
const formAjout = () => `<form id="ajout"><h3>Une question en plus ?</h3><p>Ce que tu as demandé en réunion et qui n'est pas dans la liste.</p><textarea id="question" maxlength="${MOTS}" required aria-label="Ta question" placeholder="Exemple : est-ce qu'on autorise les alliances entre groupes ?"></textarea><div><button class="plein">Ajouter la question</button></div></form>`;
function dessiner() {
  const y = scrollY, l = voulus(); nav(); $(".tri").hidden = chapitre === "direct"; if (chapitre === "direct") { arreter(); $("#liste").innerHTML = leDirect(); return jauge(); }
  $("#filtres").innerHTML = Object.entries(FILTRES).map(([k, [t]]) => `<button type="button" data-f="${k}" aria-pressed="${!mot && k === filtre}">${t} (<b></b>)</button>`).join("");
  let h = "", c = "", g = ""; for (const s of l) { if (s.ch !== c) { c = s.ch; g = ""; h += `<h2>${esc(CHAP.find((x) => x.id === c).t)}</h2>`; } if (s.gr && s.gr !== g) { g = s.gr; h += `<div class="groupe" role="heading" aria-level="3">${esc(g)}</div>`; } h += carte(s); }
  $("#liste").innerHTML = (h || `<p class="vide">${mot ? "Aucun sujet avec ce mot." : filtre === "desaccord" ? "Aucun désaccord pour l'instant." : filtre === "tranche" ? "Rien n'est encore tranché." : filtre === "reste" ? "Tu as répondu à tout ici. Merci !" : "Rien ici."}</p>`) + (!chapitre || chapitre === "questions" ? formAjout() : "");
  arreter(); for (const i of document.querySelectorAll("[data-img]")) vue.observe(i); jauge(); scrollTo(0, y);
}
function nav() { const f = (id) => sujets().filter((s) => !id || s.ch === id); $("#chapitres").innerHTML = [{ id: "", t: "Tous les chapitres" }, ...CHAP].map((c) => `<button type="button" data-c="${c.id}" aria-current="${c.id === chapitre}">${esc(c.t)}${c.id === "direct" ? "" : `<span>${f(c.id).filter((s) => repondu(s.id)).length}/${f(c.id).length}</span>`}</button>`).join(""); }
function jauge() { const t = sujets(), n = t.filter((s) => repondu(s.id)).length; for (const b of document.querySelectorAll("#filtres button")) $("b", b).textContent = t.filter((s) => (!chapitre || s.ch === chapitre) && FILTRES[b.dataset.f][1](s)).length; $("#compte").textContent = `${n} sur ${t.length}`; $("#barre").style.width = 100 * n / t.length + "%"; for (const b of document.querySelectorAll("#chapitres button")) { if (b.dataset.c === "direct") continue; const l = t.filter((s) => !b.dataset.c || s.ch === b.dataset.c); $("span", b).textContent = `${l.filter((s) => repondu(s.id)).length}/${l.length}`; } }

// ---------------------------------------------------------------- gestes
const sujetDe = (el) => { const id = el.closest("article")?.dataset.id; return sujets().find((s) => s.id === id); };
function noter(s, c, m) { const r = moi.v[s.id] || [-1, 0, ""]; moi.v[s.id] = [c ?? r[0], minute(), m ?? r[2] ?? ""]; changer(); const a = $(`#s-${CSS.escape(s.id)} .avis`); if (a) a.innerHTML = a.dataset.h = lesAvis(s); }
$("#liste").addEventListener("change", (e) => { if (e.target.type === "radio") noter(sujetDe(e.target), +e.target.value); });
$("#liste").addEventListener("input", (e) => { if (e.target.matches("article textarea")) noter(sujetDe(e.target), null, e.target.value.trim()); });
$("#liste").addEventListener("submit", (e) => {
  e.preventDefault();
  if (e.target.id === "ajout") { const t = $("#question").value.trim(); if (!t) return; moi.a[`x${simple(M.nom).toLowerCase()}${Date.now().toString(36)}`] = [t, minute()]; changer(); dessiner(); return; }
  if (e.target.matches(".envoi")) return void proposer(e.target);
  const s = sujetDe(e.target); moi.d[s.id] = [$("input", e.target).value.trim(), minute()]; changer(); $(`#s-${CSS.escape(s.id)} .fin`).innerHTML = laDecision(s); e.target.closest("details").open = false;
});
async function proposer(f) {
  const s = sujetDe(f), fi = $("input[type=file]", f).files[0], titre = $("input[type=text]", f).value.trim(), dit = $("output", f), b = $("button", f), non = (t) => { dit.textContent = t; };
  if (!fi) return non("Choisis d'abord un fichier."); if (!sorte(fi.name)) return non("Ce fichier n'est ni un son ni une image que le site sait lire."); if (!fi.size || fi.size > LOURD * 1048576) return non(`Fichier trop lourd : ${LOURD} Mo au plus.`); if (!titre) return non("Donne-lui un titre.");
  const id = simple(M.nom).toLowerCase() + Date.now().toString(36), chemin = `f/${id}.${fi.name.split(".").pop().toLowerCase()}`; b.disabled = envoiFichier = true; non("Envoi en cours, ne ferme pas la page…");
  try {
    let r; for (let n = 0; n < 5; n++) { r = await ecrire(chemin, fi, `${M.nom} propose : ${titre}`); if (r.status !== 409) break; await dodo(800 + 1500 * Math.random()); } // 409 : quelqu'un écrit au même instant
    if (!r.ok) throw new Error(r.status); moi.f[id] = [titre, minute(), s.id, chemin]; garde.poser("av_r_" + M.nom, moi); envoiFichier = false; refaire(s); await envoyer();
  } catch { non("L'envoi a raté. Réessaie dans une minute."); } finally { envoiFichier = false; b.disabled = false; }
}
function refaire(s) { arreter(); const a = $(`#s-${CSS.escape(s.id)}`), h = document.createElement("div"); $(".propos", a).innerHTML = lesPropos(s); h.innerHTML = formFichier(s); $("details.aj", a).replaceWith(h.firstChild); }
$("#liste").addEventListener("click", async (e) => {
  const p = e.target.closest("[data-pour]"); if (p) { const s = sujetDe(p), k = "f:" + p.dataset.pour; moi.v[k] = [moi.v[k]?.[0] === 1 ? -1 : 1, minute(), ""]; changer(); arreter(); const z = p.closest(".propos"); z.innerHTML = z.dataset.h = lesPropos(s); return; }
  const o = e.target.closest("[data-oter]"), v = e.target.closest("[data-voir]"), s = (o || v) && sujetDe(e.target);
  if (o) { const l = moi.f[o.dataset.oter]; if (!confirm(`Retirer « ${l[0]} » ?`)) return; moi.f[o.dataset.oter] = ["", minute(), l[2], l[3]]; changer(); refaire(s); await envoyer(); }
  if (v) try { $("#grand img").src = await recu(v.dataset.voir); $("#grand").showModal(); } catch { etat("Cette image ne s'ouvre pas", true); }
});
$("#chapitres").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; chapitre = b.dataset.c; if (chapitre && filtre === "premier") filtre = "tout"; dessiner(); scrollTo(0, 0); };
$("#filtres").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; filtre = b.dataset.f; mot = $("#cherche").value = ""; dessiner(); };
$("#cherche").oninput = (e) => { mot = plat(e.target.value.trim()); dessiner(); };
$("#copier").onclick = async () => {
  const l = sujets().filter((s) => avis(s.id).length || decision(s.id)).map((s) => { const d = decision(s.id), o = options(s); return `${s.t}\n` + (d ? `  DÉCIDÉ : ${d}\n` : "") + avis(s.id).map((a) => `  ${a.n} : ${[o[a.c], a.m].filter(Boolean).join(". ")}`).join("\n"); });
  l.push(...sujets().flatMap((s) => proposes(s.id).map((q) => `${s.t}\n  ${q.n} propose un ${q.son ? "son" : "fichier image"} : ${q.t}`)));
  const t = `À valider, bilan de ${M.nom} (${$("#compte").textContent})\n\n${l.join("\n") || "Aucune réponse."}`;
  try { await navigator.clipboard.writeText(t); $("#copier").textContent = "Copié"; } catch { const f = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([t], { type: "text/plain" })), download: "bilan_a_valider.txt" }); f.click(); $("#copier").textContent = "Téléchargé"; }
  setTimeout(() => { $("#copier").textContent = "Copier le bilan"; }, 2500);
};

// ---------------------------------------------------------------- photos et sons, déchiffrés à la demande
const blobs = new Map(), blob = (k, f, type) => { if (!blobs.has(f)) blobs.set(f, fichier(k, f).then((u) => URL.createObjectURL(new Blob([u], { type }))).catch((e) => { blobs.delete(f); throw e; })); return blobs.get(f); };
const recu = (c) => { if (!blobs.has(c)) blobs.set(c, brut(c).then(async (r) => { if (!r.ok) throw new Error(r.status); return URL.createObjectURL(new Blob([await r.arrayBuffer()], { type: sorte(c) })); }).catch((e) => { blobs.delete(c); throw e; })); return blobs.get(c); };
const vue = new IntersectionObserver((l) => l.forEach(async (x) => { if (!x.isIntersecting) return; vue.unobserve(x.target); try { x.target.src = await blob(sujetDe(x.target).k, x.target.dataset.img, "image/webp"); } catch { (x.target.closest(".photo") || x.target).remove(); } }), { rootMargin: "400px" });
$("#liste").addEventListener("click", (e) => { const i = e.target.closest("[data-grand]")?.querySelector("img"); if (!i?.src) return; $("#grand img").src = i.src; $("#grand").showModal(); });
$("#grand").onclick = () => $("#grand").close();
const son = new Audio(); let bouton = null;
function arreter() { son.pause(); if (bouton) { bouton.innerHTML = JOUE; bouton.dataset.joue = 0; } bouton = null; }
son.ontimeupdate = () => { if (bouton) $(".fil i", bouton.parentNode).style.width = 100 * son.currentTime / (son.duration || 1) + "%"; }; son.onended = arreter;
$("#liste").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-son]"); if (!b) return; if (b === bouton) return arreter(); arreter(); bouton = b; b.innerHTML = PAUSE; b.dataset.joue = 1; const s = sujetDe(b);
  try { const u = b.dataset.propo ? await recu(b.dataset.propo) : await blob(s.k, s.son[b.dataset.son].f, "audio/mpeg"); if (bouton !== b) return; son.src = u; await son.play(); } catch { if (bouton === b) { arreter(); etat("Ce son ne se lit pas", true); } }
});

const ident = garde.lire("av_i"); let dedans = false; if (ident?.i) try { dedans = await entrer(ident); } catch { /* clé changée ou hors ligne : on redemande */ }
if (!dedans) { $("#entree").hidden = false; $("#nom").focus(); }
