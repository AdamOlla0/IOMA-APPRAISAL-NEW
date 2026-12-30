import React, { useState } from 'react';
import { useApp } from '../store';
import { useFetch } from '../data';
import { errorText, post } from '../api';
import { Banner, Btn, Card, Tabs } from '../ui';
import { FormBuilderPanel } from '../../components/FormBuilderPanel';

export function Templates() {
  const { toast } = useApp();
  const [tab, setTab] = useState<'forms' | 'pdf' | 'presets'>('forms');
  const [nonce, setNonce] = useState(0);
  const presets = useFetch<any[]>('/api/presets');
  const use = async (p: any) => {
    try { const r = await post('/api/form-templates', { presetId: p.id, id: `${p.id.replace('preset-', '')}-${Date.now().toString(36).slice(-4)}`, name: p.name }); toast(`Draft “${r.name}” created. Edit it, then publish.`, 'success'); setNonce(n => n + 1); setTab('forms'); }
    catch (e) { toast(errorText(e), 'error'); }
  };
  return (
    <div className="fadein">
      <div className="page-head"><div><h1>Appraisal forms</h1><p>Build forms without code, version them, and publish. Published versions are frozen onto each appraisal when it opens.</p></div></div>
      <Tabs value={tab} onChange={setTab} items={[{ id: 'forms', label: 'Form builder' }, { id: 'presets', label: 'Start from a preset' }, { id: 'pdf', label: 'PDF and reporting' }]} />
      {tab === 'presets' && (
        <div className="stack">
          <Banner tone="info" title="Presets are starting points">Choose the one closest to how your organisation works, then change anything. Nothing is published until you publish it.</Banner>
          <div className="grid cols-3">{(presets.data || []).map(p => (
            <Card key={p.id} title={p.name}>
              <div className="stack"><span className="faint">{p.archetype}</span><p className="small muted">{p.description}</p><p className="small"><b>Cadence:</b> {p.cadence}</p><p className="small"><b>Suggested flow:</b> {p.suggestedWorkflow}</p><Btn variant="primary" onClick={() => use(p)}>Use this preset</Btn></div>
            </Card>))}</div>
        </div>
      )}
      {tab === 'forms' && <div key={`f${nonce}`}><FormBuilderPanel authToken={null} section="form" /></div>}
      {tab === 'pdf' && <div key={`p${nonce}`}><FormBuilderPanel authToken={null} section="pdf" /></div>}
    </div>
  );
}
