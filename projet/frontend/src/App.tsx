import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { useAuth } from "./lib/auth";
import Shell from "./shell/Shell";
const Landing = lazy(() => import("./pages/landing/Landing"));
const Auth = lazy(() => import("./pages/auth/Auth"));
const PublicCall = lazy(() => import("./pages/public/PublicCall"));
const Wizard = lazy(() => import("./pages/onboarding/Wizard"));
const Dashboard = lazy(() => import("./pages/app/Dashboard"));
const Agent = lazy(() => import("./pages/app/Agent"));
const Links = lazy(() => import("./pages/app/Links"));
const Atelier = lazy(() => import("./pages/app/Atelier"));
const Calls = lazy(() => import("./pages/app/Calls"));
const Memory = lazy(() => import("./pages/memory/Memory"));
const Mascotte = lazy(() => import("./pages/landing/Mascotte"));
const Brand = lazy(() => import("./pages/landing/Brand"));

function Protected({ children }: { children: JSX.Element }) {
  const { session } = useAuth();
  return session ? children : <Navigate to="/connexion" replace />;
}
function Guest({ children }: { children: JSX.Element }) {
  const { session } = useAuth();
  return session ? <Navigate to="/app" replace /> : children;
}

export default function App() {
  return (
    <Suspense fallback={<div className="spinner" style={{ minHeight: "100vh", alignItems: "center" }}>Chargement…</div>}>
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/connexion" element={<Guest><Auth mode="login" /></Guest>} />
      <Route path="/inscription" element={<Guest><Auth mode="signup" /></Guest>} />
      <Route path="/mascotte" element={<Mascotte />} />
      <Route path="/marque" element={<Brand />} />
      <Route path="/appel/:slug" element={<PublicCall />} />
      <Route path="/app" element={<Protected><Shell /></Protected>}>
        <Route index element={<Dashboard />} />
        <Route path="demarrage" element={<Wizard />} />
        <Route path="agent" element={<Agent />} />
        <Route path="memoire" element={<Memory />} />
        <Route path="memoire/:docId" element={<Memory />} />
        <Route path="liens" element={<Links />} />
        <Route path="atelier" element={<Atelier />} />
        <Route path="appels" element={<Calls />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </Suspense>
  );
}
