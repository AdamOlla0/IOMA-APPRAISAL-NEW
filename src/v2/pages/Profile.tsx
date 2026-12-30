import React from 'react';
import { useApp } from '../store';
import { Card } from '../ui';
import { ChangePassword } from './Auth';
import { post } from '../api';
import { Btn } from '../ui';
import { useNavigate } from 'react-router-dom';

export function Profile() {
  const { user, t, setUser } = useApp();
  const nav = useNavigate();
  return (
    <div className="fadein" style={{ maxWidth: 640 }}>
      <div className="page-head"><div><h1>Profile and security</h1></div></div>
      <Card title="Account">
        <div className="grid cols-2 small">
          <div><div className="faint">Name</div><b>{user!.name}</b></div><div><div className="faint">{t('staffId')}</div><b>{user!.id}</b></div>
          <div><div className="faint">Role</div><b>{t(user!.systemRole)}</b></div><div><div className="faint">Department</div><b>{user!.department || '—'}</b></div>
        </div>
      </Card>
      <Card title="Change password"><ChangePassword /></Card>
      <Card title="Session"><Btn variant="danger" onClick={async () => { await post('/api/logout').catch(() => {}); setUser(null); nav('/'); }}>Sign out</Btn></Card>
    </div>
  );
}
