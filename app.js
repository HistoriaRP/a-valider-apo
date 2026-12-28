// À valider : ouvre les paquets chiffrés, montre les sujets, garde les réponses du staff.
const $ = (s, r = document) => r.querySelector(s), S = crypto.subtle, dec = new TextDecoder(), enc = new TextEncoder();
const d64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)), e64 = (u) => btoa(String.fromCharCode(...u));
const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const simple = (n) => n.normalize("NFD").replace(/[^A-Za-z0-9]/g, "").toUpperCase(), plat = (t) => String(t).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const garde = { lire(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }, poser(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } }, oter(k) { try { localStorage.removeItem(k); } catch { /* rien à ôter */ } } };
const DEFAUT = ["On garde", "On change", "À discuter"], QUI = { ia: "Choisi par l'IA", enzo: "Choisi par Enzo, à confirmer", mod: "Réglage d'un mod", attente: "Pas encore décidé", staff: "Question du staff" };
const DEPART = Date.UTC(2026, 11, 28), minute = () => Math.floor((Date.now() - DEPART) / 60000), PLACE = 5800, MOTS = 300; // place d'une réponse dans un message Discord : 6 000 signes
const vierge = () => ({ v: {}, a: {}, d: {} }); // v : id -> [choix, minute, mot] ; a : question ajoutée -> [titre, minute] ; d : décision -> [texte, minute]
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
  SUJ = []; CHAP = [{ id: "questions", t: "Vos questions" }];
  for (const p of M.packs) { const x = JSON.parse(dec.decode(await fichier(p.k, p.f))); VILLES = x.villes; CHAP.push(...x.chapitres); SUJ.push(...x.sujets.map((s) => ({ ...s, k: p.k }))); }
  moi = Object.assign(vierge(), garde.lire("av_r_" + M.nom)); TOUS = { [M.nom]: moi };
  $("#entree").hidden = true; $("#appli").hidden = false; dessiner(); await relire(); return true;
}
$("#porte").addEventListener("submit", async (ev) => {
  ev.preventDefault(); const b = $("#porte button"); b.disabled = true; b.textContent = "Vérification…"; $("#erreur").textContent = "";
  try { if (!await entrer({ nom: $("#nom").value, mdp: $("#mdp").value.trim() })) $("#erreur").textContent = "Nom ou mot de passe inconnu."; else $("#mdp").value = ""; }
  catch (e) { $("#erreur").textContent = e.name === "OperationError" ? "Nom ou mot de passe inconnu." : e.message; } finally { b.disabled = false; b.textContent = "Entrer"; }
});
$("#sortir").onclick = async () => { clearTimeout(envoi); if (aEnvoyer()) await envoyer(); garde.oter("av_i"); location.reload(); };

// ---------------------------------------------------------------- réponses partagées : un message Discord par membre, lu et réécrit par le relais
const adresse = (nom) => `${M.relais.url}/messages/${M.relais.m[nom]}`;
async function appel(u, o) {
  for (let n = 0; n < 6; n++) { const r = await fetch(u, o); if (r.status !== 429) return r; const { retry_after: w = 1 } = await r.json().catch(() => ({})); await new Promise((f) => setTimeout(f, 1000 * w + 150)); }
  throw new Error("Discord est occupé");
}
const plier = (x) => { const t = JSON.stringify(x), l = []; for (let i = 0; i < t.length; i += 4000) l.push({ description: "|" + t.slice(i, i + 4000) + "|" }); return l; }; // les barres gardent les espaces du bord, que Discord retire
const deplier = (m) => { const t = (m.embeds || []).map((e) => (e.description || "").slice(1, -1)).join(""); return t ? Object.assign(vierge(), JSON.parse(t)) : vierge(); };
function reunir(a, b) { const r = vierge(); for (const q of ["v", "a", "d"]) for (const x of [a, b]) for (const [k, l] of Object.entries(x[q] || {})) if (!r[q][k] || l[1] >= r[q][k][1]) r[q][k] = l; return r; } // deux appareils : la réponse la plus récente gagne
const pareil = (a, b) => JSON.stringify(reunir(a, vierge())) === JSON.stringify(reunir(b, vierge()));
let enLigne = null; const aEnvoyer = () => !!M?.relais && (!enLigne || !pareil(enLigne, moi));
async function relire() {
  if (!M.relais) return etat("Gardé sur cet appareil : copie ton bilan à la fin", false);
  etat("Lecture des avis…");
  try {
    const noms = M.membres.filter((n) => M.relais.m[n]);
    await Promise.all([0, 1, 2].map(async () => { while (noms.length) { const n = noms.shift(), r = await appel(adresse(n), { cache: "no-store" }); if (!r.ok) throw new Error("lecture refusée"); const x = deplier(await r.json()); if (n === M.nom) { enLigne = x; moi = TOUS[n] = reunir(x, moi); garde.poser("av_r_" + M.nom, moi); } else TOUS[n] = x; } }));
    dessiner(); if (aEnvoyer()) await envoyer(); else etat("À jour");
  } catch { etat("Avis des autres illisibles : réessaie", true); }
}
async function envoyer() {
  if (!M.relais || enCours) return; if (!enLigne) return relire(); // jamais écrire par-dessus un message qu'on n'a pas lu
  const x = structuredClone(moi), t = JSON.stringify(x);
  if (t.length > PLACE) return etat("Trop de texte : raccourcis un de tes mots", true); // shortcut: 6 000 signes par membre, passer à deux messages si le staff écrit plus
  enCours = true; etat("Envoi…");
  try {
    const n = Object.keys(x.v).length, r = await appel(adresse(M.nom), { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: `**${M.nom}** : ${n} réponse${n > 1 ? "s" : ""}`, embeds: plier(x), allowed_mentions: { parse: [] } }) });
    if (!r.ok) throw new Error(); enLigne = x; etat("Enregistré"); rate = false;
  } catch { rate = true; etat("Pas envoyé : gardé ici, nouvel essai bientôt", true); }
  enCours = false; if (aEnvoyer()) { clearTimeout(envoi); envoi = setTimeout(envoyer, rate ? 15000 : 1200); }
}
function changer() { if (!garde.poser("av_r_" + M.nom, moi) && !M.relais) etat("Ce navigateur refuse de garder tes réponses", true); jauge(); if (M.relais) { etat("Envoi…"); clearTimeout(envoi); envoi = setTimeout(envoyer, 1200); } else etat("Gardé sur cet appareil : copie ton bilan à la fin"); }
const etat = (t, mal = false) => { $("#etat").textContent = t; $("#etat").classList.toggle("mal", mal); };
addEventListener("beforeunload", (e) => { if (aEnvoyer()) e.preventDefault(); });
document.addEventListener("visibilitychange", () => { if (!document.hidden && M?.relais && !document.activeElement?.matches("textarea,input") && Date.now() - (relire.t || 0) > 120000) { relire.t = Date.now(); relire(); } });

// ---------------------------------------------------------------- sujets, avis, décisions
const ajoutes = () => Object.entries(TOUS).flatMap(([n, x]) => Object.entries(x.a).filter(([, l]) => l[0]).map(([id, l]) => ({ id, ch: "questions", qui: "staff", t: l[0], p: "Demandé par " + n + ".", o: ["Oui", "Non", "À discuter"] })));
const sujets = () => [...ajoutes(), ...SUJ], options = (s) => s.o || DEFAUT;
const avis = (id) => Object.entries(TOUS).filter(([, x]) => x.v[id] && (x.v[id][0] >= 0 || x.v[id][2])).map(([n, x]) => ({ n, c: x.v[id][0], m: x.v[id][2] || "" }));
const decision = (id) => Object.values(TOUS).map((x) => x.d[id]).filter((l) => l?.[0]).sort((a, b) => b[1] - a[1])[0]?.[0] || "";
const desaccord = (id) => new Set(avis(id).filter((a) => a.c >= 0).map((a) => a.c)).size > 1, repondu = (id) => { const r = moi.v[id]; return !!r && (r[0] >= 0 || !!r[2]); };
const FILTRES = { premier: ["En premier", (s) => s.u || s.ch === "questions"], reste: ["Sans ma réponse", (s) => !repondu(s.id)], desaccord: ["Pas d'accord", (s) => desaccord(s.id) && !decision(s.id)], tranche: ["Tranchés", (s) => !!decision(s.id)], tout: ["Tout", () => true] };
const voulus = () => sujets().filter((s) => (!chapitre || s.ch === chapitre) && (mot ? plat([s.id, s.t, s.p, s.c, ...(s.x || []), ...(s.l || []).flat(), ...(s.m || []).map((q) => q[0]), ...(s.son || []).flatMap((q) => [q.t, q.dit])].join(" ")).includes(mot) : FILTRES[filtre][1](s)));

const JOUE = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 1v14l11-7z"/></svg>', PAUSE = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 1h4v14H3zM9 1h4v14H9z"/></svg>';
const lesAvis = (s) => { const l = avis(s.id).filter((a) => a.n !== M.nom), o = options(s); return l.map((a) => `<div><b>${esc(a.n)}</b> : ${esc([o[a.c], a.m].filter(Boolean).join(". "))}</div>`).join(""); };
const laDecision = (s) => { const d = decision(s.id); return d ? `<div class="tranche"><b>Décidé :</b> ${esc(d)}</div>` : ""; };
const FORME = [(x, y) => `<circle cx="${x}" cy="${y}" r="75"/>`, (x, y) => `<rect x="${x - 70}" y="${y - 70}" width="140" height="140"/>`, (x, y) => `<path d="M${x} ${y - 95}l90 160h-180z"/>`, (x, y) => `<path d="M${x} ${y - 100}l100 100l-100 100l-100-100z"/>`];
const plan = (s) => { let n = 0; const nb = s.m.filter((q) => q[0]).length; // 10 240 m de côté, nord en haut
  return `<figure class="plan"><div class="fond" tabindex="0" role="group" aria-label="Carte : ${esc(s.t)}"><div><img alt="" data-img="${esc(s.plan)}"><svg viewBox="0 0 10240 10240" aria-hidden="true">${VILLES.map(([v, x, z]) => `<text class="ville" x="${x}" y="${10240 - z - 130}">${esc(v)}</text>`).join("")}${s.m.map(([nom, x, z, g = 0]) => nom ? `<g class="lieu"><circle cx="${x}" cy="${10240 - z}" r="190"/><text x="${x}" y="${10240 - z + 88}">${++n}</text></g>` : `<g class="pt g${g}">${FORME[g](x, 10240 - z)}</g>`).join("")}</svg></div></div>
<figcaption>${nb ? `<ol>${s.m.map((q) => `<li>${esc(q[0])}</li>`).join("")}</ol>` : `<ul>${s.lg.map((t, g) => `<li><svg viewBox="-110 -110 220 220" aria-hidden="true"><g class="pt g${g}">${FORME[g](0, 0)}</g></svg>${esc(t)}</li>`).join("")}</ul>`}<small>Carte Green County par Hellmaker2a</small></figcaption></figure>`; };
function carte(s) {
  const r = moi.v[s.id] || [-1, 0, ""], corps = `<div class="texte"><p>${esc(s.p)}</p>${s.c ? `<p>${esc(s.c)}</p>` : ""}${s.x ? `<ul class="mots">${s.x.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : ""}${s.l ? `<dl>${s.l.map(([a, b]) => `<dt>${esc(a)}</dt><dd>${esc(b)}</dd>`).join("")}</dl>` : ""}</div>`;
  return `<article id="s-${esc(s.id)}" data-id="${esc(s.id)}"><div class="num">${s.ch === "questions" ? "?" : esc(s.id)}</div><div class="corps">
<div class="tete"><h3>${esc(s.t)}</h3><span class="qui ${s.qui}">${QUI[s.qui]}</span></div>
${s.img ? `<div class="deux">${corps}<button type="button" class="photo" data-grand aria-label="Voir la photo en grand : ${esc(s.t)}"><img alt="" data-img="${esc(s.img)}"></button></div>` : corps}
${s.m ? plan(s) : ""}
${s.son ? `<div class="sons">${s.son.map((q, i) => `<div class="son"><button type="button" data-son="${i}" aria-label="Écouter : ${esc(q.t)}">${JOUE}</button><div>${esc(q.t)}${q.dit ? `<small>${esc(q.dit)}</small>` : ""}<div class="fil"><i></i></div></div></div>`).join("")}</div>` : ""}
<fieldset><legend>${esc(s.q || "On garde comme ça ?")}</legend><div class="choix">${options(s).map((o, i) => `<label><input type="radio" name="c-${esc(s.id)}" value="${i}" ${r[0] === i ? "checked" : ""}>${esc(o)}</label>`).join("")}</div>
<textarea rows="1" maxlength="${MOTS}" placeholder="Un mot à ajouter ? (facultatif)" aria-label="Ton mot sur : ${esc(s.t)}">${esc(r[2])}</textarea></fieldset>
<div class="avis">${lesAvis(s)}</div><div class="fin">${laDecision(s)}</div>
${M.chef ? `<details><summary>${decision(s.id) ? "Changer la décision" : "Trancher"}</summary><form><input maxlength="${MOTS}" aria-label="Décision finale" placeholder="La décision finale" value="${esc(decision(s.id))}"><button class="plein">Trancher</button></form></details>` : ""}
</div></article>`;
}
const formAjout = () => `<form id="ajout"><h3>Une question en plus ?</h3><p>Ce que tu as demandé en réunion et qui n'est pas dans la liste.</p><textarea id="question" maxlength="${MOTS}" required aria-label="Ta question" placeholder="Exemple : est-ce qu'on autorise les alliances entre groupes ?"></textarea><div><button class="plein">Ajouter la question</button></div></form>`;
function dessiner() {
  const y = scrollY, l = voulus(); nav();
  $("#filtres").innerHTML = Object.entries(FILTRES).map(([k, [t]]) => `<button type="button" data-f="${k}" aria-pressed="${!mot && k === filtre}">${t} (<b></b>)</button>`).join("");
  let h = "", c = ""; for (const s of l) { if (s.ch !== c) { c = s.ch; h += `<h2>${esc(CHAP.find((x) => x.id === c).t)}</h2>`; } h += carte(s); }
  $("#liste").innerHTML = (h || `<p class="vide">${mot ? "Aucun sujet avec ce mot." : filtre === "desaccord" ? "Aucun désaccord pour l'instant." : filtre === "tranche" ? "Rien n'est encore tranché." : filtre === "reste" ? "Tu as répondu à tout ici. Merci !" : "Rien ici."}</p>`) + (!chapitre || chapitre === "questions" ? formAjout() : "");
  arreter(); for (const i of document.querySelectorAll("[data-img]")) vue.observe(i); jauge(); scrollTo(0, y);
}
function nav() { const f = (id) => sujets().filter((s) => !id || s.ch === id); $("#chapitres").innerHTML = [{ id: "", t: "Tous les chapitres" }, ...CHAP].map((c) => `<button type="button" data-c="${c.id}" aria-current="${c.id === chapitre}">${esc(c.t)}<span>${f(c.id).filter((s) => repondu(s.id)).length}/${f(c.id).length}</span></button>`).join(""); }
function jauge() { const t = sujets(), n = t.filter((s) => repondu(s.id)).length; for (const b of document.querySelectorAll("#filtres button")) $("b", b).textContent = t.filter((s) => (!chapitre || s.ch === chapitre) && FILTRES[b.dataset.f][1](s)).length; $("#compte").textContent = `${n} sur ${t.length}`; $("#barre").style.width = 100 * n / t.length + "%"; for (const b of document.querySelectorAll("#chapitres button")) { const l = t.filter((s) => !b.dataset.c || s.ch === b.dataset.c); $("span", b).textContent = `${l.filter((s) => repondu(s.id)).length}/${l.length}`; } }

// ---------------------------------------------------------------- gestes
const sujetDe = (el) => { const id = el.closest("article")?.dataset.id; return sujets().find((s) => s.id === id); };
function noter(s, c, m) { const r = moi.v[s.id] || [-1, 0, ""]; moi.v[s.id] = [c ?? r[0], minute(), m ?? r[2] ?? ""]; changer(); }
$("#liste").addEventListener("change", (e) => { if (e.target.type === "radio") noter(sujetDe(e.target), +e.target.value); });
$("#liste").addEventListener("input", (e) => { if (e.target.matches("article textarea")) noter(sujetDe(e.target), null, e.target.value.trim()); });
$("#liste").addEventListener("submit", (e) => {
  e.preventDefault();
  if (e.target.id === "ajout") { const t = $("#question").value.trim(); if (!t) return; moi.a[`x${simple(M.nom).toLowerCase()}${Date.now().toString(36)}`] = [t, minute()]; changer(); dessiner(); return; }
  const s = sujetDe(e.target); moi.d[s.id] = [$("input", e.target).value.trim(), minute()]; changer(); $(`#s-${CSS.escape(s.id)} .fin`).innerHTML = laDecision(s); e.target.closest("details").open = false;
});
$("#chapitres").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; chapitre = b.dataset.c; if (chapitre && filtre === "premier") filtre = "tout"; dessiner(); scrollTo(0, 0); };
$("#filtres").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; filtre = b.dataset.f; mot = $("#cherche").value = ""; dessiner(); };
$("#cherche").oninput = (e) => { mot = plat(e.target.value.trim()); dessiner(); };
$("#copier").onclick = async () => {
  const l = sujets().filter((s) => avis(s.id).length || decision(s.id)).map((s) => { const d = decision(s.id), o = options(s); return `${s.id.toUpperCase()} ${s.t}\n` + (d ? `  DÉCIDÉ : ${d}\n` : "") + avis(s.id).map((a) => `  ${a.n} : ${[o[a.c], a.m].filter(Boolean).join(". ")}`).join("\n"); });
  const t = `À valider, bilan de ${M.nom} (${$("#compte").textContent})\n\n${l.join("\n") || "Aucune réponse."}`;
  try { await navigator.clipboard.writeText(t); $("#copier").textContent = "Copié"; } catch { const f = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([t], { type: "text/plain" })), download: "bilan_a_valider.txt" }); f.click(); $("#copier").textContent = "Téléchargé"; }
  setTimeout(() => { $("#copier").textContent = "Copier le bilan"; }, 2500);
};

// ---------------------------------------------------------------- photos et sons, déchiffrés à la demande
const blobs = new Map(), blob = (k, f, type) => { if (!blobs.has(f)) blobs.set(f, fichier(k, f).then((u) => URL.createObjectURL(new Blob([u], { type }))).catch((e) => { blobs.delete(f); throw e; })); return blobs.get(f); };
const vue = new IntersectionObserver((l) => l.forEach(async (x) => { if (!x.isIntersecting) return; vue.unobserve(x.target); try { x.target.src = await blob(sujetDe(x.target).k, x.target.dataset.img, "image/webp"); } catch { (x.target.closest(".photo") || x.target).remove(); } }), { rootMargin: "400px" });
$("#liste").addEventListener("click", (e) => { const i = e.target.closest("[data-grand]")?.querySelector("img"); if (!i?.src) return; $("#grand img").src = i.src; $("#grand").showModal(); });
$("#grand").onclick = () => $("#grand").close();
const son = new Audio(); let bouton = null;
function arreter() { son.pause(); if (bouton) { bouton.innerHTML = JOUE; bouton.dataset.joue = 0; } bouton = null; }
son.ontimeupdate = () => { if (bouton) $(".fil i", bouton.parentNode).style.width = 100 * son.currentTime / (son.duration || 1) + "%"; }; son.onended = arreter;
$("#liste").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-son]"); if (!b) return; if (b === bouton) return arreter(); arreter(); bouton = b; b.innerHTML = PAUSE; b.dataset.joue = 1; const s = sujetDe(b);
  try { const u = await blob(s.k, s.son[b.dataset.son].f, "audio/mpeg"); if (bouton !== b) return; son.src = u; await son.play(); } catch { if (bouton === b) { arreter(); etat("Ce son ne se lit pas", true); } }
});

const ident = garde.lire("av_i"); let dedans = false; if (ident?.i) try { dedans = await entrer(ident); } catch { /* clé changée ou hors ligne : on redemande */ }
if (!dedans) { $("#entree").hidden = false; $("#nom").focus(); }
