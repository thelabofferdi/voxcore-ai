/** Préchargement des pages de l'app : une fois les chunks en cache, la navigation SPA
 *  (React Router, aucun rechargement) est instantanée, sans barre de chargement. */
export function prefetchAppPages() {
  import("../pages/app/Dashboard");
  import("../pages/app/Agent");
  import("../pages/app/Links");
  import("../pages/app/Atelier");
  import("../pages/app/Calls");
  import("../pages/memory/Memory");
  import("../pages/onboarding/Wizard");
}
