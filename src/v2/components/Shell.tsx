import {Mark,Mode} from '../Identity';
import React, { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { BarChart3, Bell, CalendarRange, ClipboardList, FileText, Home, LogOut, Moon, ChevronsLeft, ChevronsRight, PanelLeftClose, PanelLeftOpen, Settings, ShieldCheck, Sun, UserRound, Users, Layers } from 'lucide-react';
import { useApp } from '../store';
import { post } from '../api';
import { Avatar, Btn } from '../ui';
import { fmtDateTime } from '../lib';
import { post as apiPost } from '../api';
import { AliveGlow, EdgeTravel } from '../effects';

type NavItem = { to: string; label: string; icon: React.ReactNode; end?: boolean; badge?: number };

export function Shell() {
  const { user, settings, t, unread, notices, refreshNotices, setUser, theme, toggleTheme } = useApp();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const loc = useLocation();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('v2_nav') === 'collapsed');
  const [drawer,showDrawer]=useState(false);
  useEffect(()=>{showDrawer(false)},[loc.pathname]);
  const toggleNav = () => window.innerWidth<=820?showDrawer(v=>!v):setCollapsed(c => { const n = !c; localStorage.setItem('v2_nav', n ? 'collapsed' : 'open'); return n; });
  useEffect(() => { const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') { e.preventDefault(); toggleNav(); } }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, []);
  useEffect(() => { const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) { setOpen(false); setMenu(false); } }; document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h); }, []);
  if (!user) return null;

  const role = user.systemRole;
  const hasOwn = ['employee', 'supervisor', 'hod'].includes(role);
  const items: NavItem[] = [{ to: '/', label: role === 'hr_admin' ? 'Control room' : 'Home', icon: <Home size={20} />, end: true }];
  if (hasOwn) items.push({ to: `/appraisals/${user.id}`, label: `My ${t('appraisal').toLowerCase()}`, icon: <ClipboardList size={20} /> });
  if (role !== 'employee') items.push({ to: '/team', label: role === 'hr_admin' ? 'All appraisals' : 'My team', icon: <Users size={20} /> });
  if (['hr_admin', 'hod', 'snr_hod'].includes(role)) items.push({ to: '/reports', label: 'Reports', icon: <BarChart3 size={20} /> });
  const admin: NavItem[] = role === 'hr_admin' ? [
    { to: '/people', label: 'People', icon: <UserRound size={20} /> },
    { to: '/cycles', label: 'Cycles', icon: <CalendarRange size={20} /> },
    { to: '/templates', label: 'Forms', icon: <Layers size={20} /> },
    { to: '/audit', label: 'Audit log', icon: <ShieldCheck size={20} /> },
    { to: '/settings', label: 'Settings', icon: <Settings size={20} /> },
  ] : [];
  const brand = settings.branding || {};
  const crumbs: [string, string][] = [['/appraisals', t('appraisal')], ['/team', role === 'hr_admin' ? `All ${t('appraisal').toLowerCase()}s` : 'My team'], ['/reports', 'Reports'], ['/people', 'People'], ['/cycles', `${t('cycle')}s`], ['/templates', 'Forms'], ['/audit', 'Audit log'], ['/settings', 'Settings'], ['/me', 'Profile and security']];
  const page = loc.pathname === '/' ? (role === 'hr_admin' ? 'Control room' : 'Home') : (crumbs.find(([p]) => loc.pathname.startsWith(p))?.[1] || '');
  const signOut = async () => { await post('/api/logout').catch(() => {}); setUser(null); nav('/'); };

  const open1 = async (id?: string, noteId?: string) => {
    setOpen(false);
    if (noteId) await apiPost('/api/notifications/read', { ids: [noteId] }).catch(() => {});
    void refreshNotices();
    if (id) nav(`/appraisals/${id}`);
  };

  const link = (i: NavItem) => (
    <NavLink key={i.to} to={i.to} end={i.end} aria-label={i.label} title={collapsed ? i.label : undefined} className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>{i.icon}<span>{i.label}</span>{i.badge ? <span className="nav-badge">{i.badge}</span> : null}</NavLink>
  );

  return (
    <div className={`app${collapsed&&!drawer ? ' collapsed' : ''}`}>
      <AliveGlow/>
      {drawer&&<button className="scrim" aria-label="Close navigation" onClick={()=>showDrawer(false)}/>}
      <aside className={drawer?'sidebar revealed':'sidebar'} aria-label="Main navigation">
        <EdgeTravel/>
        <div className="brand">
          <Mark b={brand} compact={collapsed&&!drawer} dark={(brand.themeMode==='user'||!brand.themeMode?theme:brand.themeMode)==='dark'}/>
        </div>
        {items.map(link)}
        {admin.length > 0 && <><div className="nav-divider" /><div className="nav-section">Administration</div></>}
        {admin.map(link)}
        <div style={{ flex: 1 }} />
        <div className="nav-divider" />
        <NavLink to="/me" title={collapsed ? 'Profile and security' : undefined} className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}><FileText size={20} /><span>Profile and security</span></NavLink>
        <button type="button" className="nav-link" style={{ border: 0, background: 'none', font: 'inherit', cursor: 'pointer', width: '100%' }} onClick={toggleNav} title={collapsed ? 'Expand sidebar (Ctrl+B)' : 'Collapse sidebar (Ctrl+B)'} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>{collapsed ? <ChevronsRight size={20} /> : <ChevronsLeft size={20} />}<span>{collapsed ? 'Expand' : 'Collapse'}<span className="kbd">Ctrl B</span></span></button>
        {brand.footerText && <div className="side-foot">{brand.footerText}</div>}
      </aside>
      <div className="main">
        <header className="topbar" ref={ref}>
          <div className="topbar-pill">
            <button type="button" className="icon-btn" onClick={toggleNav} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-pressed={!collapsed} title="Toggle sidebar (Ctrl+B)">{collapsed ? <PanelLeftOpen size={19} /> : <PanelLeftClose size={19} />}</button>
            <span className="crumb"><small>{brand.orgName || 'Appraisal'} /</small>{page}</span>
          </div>
          <div className="grow" />
          <div className="topbar-pill">
            <Mode/>
            <div style={{ position: 'relative' }}>
              <button type="button" className="icon-btn" aria-label={`Notifications, ${unread} unread`} aria-expanded={open} aria-haspopup="menu" onPointerDown={e => e.stopPropagation()} onClick={() => { setOpen(o => !o); setMenu(false); }}>
                <Bell size={18} />{unread > 0 && <span className="nav-badge" style={{ position: 'absolute', top: 2, right: 0, margin: 0 }}>{unread}</span>}
              </button>
              {open && (
                <div className="dropdown" role="menu">
                  <div className="row between" style={{ padding: '14px 16px', borderBottom: '1px solid var(--border)' }}>
                    <b>Notifications</b>
                    {unread > 0 && <Btn size="sm" variant="ghost" onClick={async () => { await apiPost('/api/notifications/read', {}); void refreshNotices(); }}>Mark all read</Btn>}
                  </div>
                  {notices.length === 0 ? <div className="empty small">You are all caught up.</div> : notices.slice(0, 20).map(n => (
                    <button type="button" key={n.id} onPointerDown={e => e.stopPropagation()} onClick={() => open1(n.appraisalId, n.id)} style={{ display: 'block', width: '100%', textAlign: 'left', padding: '13px 16px', border: 0, borderBottom: '1px solid var(--border)', background: n.readAt ? 'transparent' : 'color-mix(in srgb, var(--accent) 9%, transparent)', font: 'inherit', color: 'inherit', cursor: 'pointer', position: 'relative', zIndex: 2 }}>
                      <div style={{ fontWeight: n.readAt ? 500 : 650 }}>{n.title}</div>
                      <div className="small muted">{n.body}</div>
                      <div className="faint">{fmtDateTime(n.createdAt)}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div style={{ position: 'relative' }}>
              <button type="button" className="btn ghost" onPointerDown={e => e.stopPropagation()} onClick={() => { setMenu(m => !m); setOpen(false); }} aria-haspopup="menu" aria-expanded={menu} style={{ gap: 10, padding: '4px 10px 4px 6px', minHeight: 40 }}>
                <Avatar name={user.name} /><span className="small who" style={{ textAlign: 'left', lineHeight: 1.2 }}><b style={{ display: 'block' }}>{user.name}</b><span className="muted" style={{ fontSize: '.75rem' }}>{t(user.systemRole)}</span></span>
              </button>
              {menu && (
                <div className="dropdown" style={{ width: 232, padding: 6 }} role="menu">
                  <button type="button" className="nav-link" style={{ width: '100%', border: 0, background: 'none', font: 'inherit', cursor: 'pointer' }} onClick={() => { setMenu(false); nav('/me'); }}><UserRound size={18} /><span>Profile and security</span></button>
                  <button type="button" className="nav-link" style={{ width: '100%', border: 0, background: 'none', font: 'inherit', color: 'var(--danger)', cursor: 'pointer' }} onClick={signOut}><LogOut size={18} /><span>Sign out</span></button>
                </div>
              )}
            </div>
          </div>
        </header>
        <main className="content"><Outlet /></main>
      </div>
      <nav className="bottom-nav" aria-label="Primary">
        {[...items, ...admin].slice(0, 5).map(i => <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => (isActive ? 'active' : '')}>{i.icon}<span>{i.label}</span></NavLink>)}
        <NavLink to="/me" className={({ isActive }) => (isActive ? 'active' : '')}><UserRound size={20} /><span>Me</span></NavLink>
      </nav>
    </div>
  );
}
