/** Typographie française appliquée au texte déjà rendu : espaces insécables avant « : ; ? ! » et dans « 20 h 40 », « 150 000 FCFA »,
 *  pour qu'un chiffre, une heure ou un montant ne soient jamais coupés en fin de ligne. Idempotent. */
const NB = "\u00a0", NNB = "\u202f";
export function fr(s: string): string {
  return s
    .replace(/(\d) h(?=[\s.,;:)\u00a0]|$)/g, `$1${NB}h`)
    .replace(/h (?=\d)/g, `h${NB}`)
    .replace(/(\d) (?=\d{3}(?!\d))/g, `$1${NNB}`)
    .replace(/(\d) (?=FCFA|%|jours|k\u00a0|pièces|sec)/g, `$1${NB}`)
    .replace(/ ([?!:;»])/g, `${NB}$1`)
    .replace(/« /g, `«${NB}`)
    .replace(/\b(p\.) (?=\d)/g, `$1${NB}`);
}
const SKIP = new Set(["SCRIPT", "STYLE", "TEXTAREA", "CODE"]);
function walk(root: Node) {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    const t = n as Text;
    if (t.parentElement && SKIP.has(t.parentElement.tagName)) continue;
    const v = fr(t.data);
    if (v !== t.data) t.data = v;
  }
}
/** Applique `fr` à `root` et le maintient à jour quand React change le texte. Renvoie la fonction d'arrêt. */
export function frenchTypography(root: HTMLElement): () => void {
  walk(root);
  const mo = new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === "characterData") { const t = m.target as Text; const v = fr(t.data); if (v !== t.data) t.data = v; }
      else m.addedNodes.forEach((n) => (n.nodeType === 3 ? walk(n.parentNode as Node) : n.nodeType === 1 && walk(n)));
    }
  });
  mo.observe(root, { childList: true, subtree: true, characterData: true });
  return () => mo.disconnect();
}
