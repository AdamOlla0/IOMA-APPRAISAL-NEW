import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import './styles.css';
import { AppProvider, useApp } from './store';
import { Shell } from './components/Shell';
import { ChangePassword, Login, Setup } from './pages/Auth';
import { Home } from './pages/Home';
const Workspace = lazy(() => import('./pages/Workspace').then(m => ({ default: m.Workspace })));
const Team = lazy(() => import('./pages/Team').then(m => ({ default: m.Team })));
const People = lazy(() => import('./pages/People').then(m => ({ default: m.People })));
const Cycles = lazy(() => import('./pages/Cycles').then(m => ({ default: m.Cycles })));
const Templates = lazy(() => import('./pages/Templates').then(m => ({ default: m.Templates })));
const Reports = lazy(() => import('./pages/Reports').then(m => ({ default: m.Reports })));
const Audit = lazy(() => import('./pages/Audit').then(m => ({ default: m.Audit })));
const SettingsPage = lazy(() => import('./pages/Settings').then(m => ({ default: m.SettingsPage })));
const Profile = lazy(() => import('./pages/Profile').then(m => ({ default: m.Profile })));
import { Loading } from './ui';
import { AliveGlow } from './effects';

function Gate() {
  const { booting, initialized, user, mustChangePassword } = useApp();
  if (booting) return <><AliveGlow/><div className="auth"><Loading /></div></>;
  if (!initialized) return <Setup />;
  if (!user) return <Login />;
  if (mustChangePassword) return <ChangePassword forced />;
  const hr = user.systemRole === 'hr_admin';
  return (
    <Suspense fallback={<Loading />}>
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<Home />} />
        <Route path="appraisals/:id" element={<Workspace />} />
        <Route path="team" element={<Team />} />
        <Route path="reports" element={['hr_admin', 'hod', 'snr_hod'].includes(user.systemRole) ? <Reports /> : <Navigate to="/" replace />} />
        <Route path="people" element={hr ? <People /> : <Navigate to="/" replace />} />
        <Route path="cycles" element={hr ? <Cycles /> : <Navigate to="/" replace />} />
        <Route path="templates" element={hr ? <Templates /> : <Navigate to="/" replace />} />
        <Route path="audit" element={hr ? <Audit /> : <Navigate to="/" replace />} />
        <Route path="settings" element={hr ? <SettingsPage /> : <Navigate to="/" replace />} />
        <Route path="me" element={<Profile />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
    </Suspense>
  );
}

export default function V2App() {
  return <BrowserRouter><AppProvider><Gate /></AppProvider></BrowserRouter>;
}
