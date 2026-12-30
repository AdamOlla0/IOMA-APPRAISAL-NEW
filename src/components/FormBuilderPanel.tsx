import React from 'react';
import mammoth from 'mammoth';
import { FormTemplate, FormTemplateItem, FormTemplateSection } from '../types';
import { DEFAULT_PDF_REPORT_SETTINGS, equalTemplateItemWeights, ensureVisibleKraSection, validateFormTemplate, simulateTemplate, templateWarnings } from '../formTemplate';
import { aiInputMode, aiItemDescription, aiItemLabel, finiteNumber, itemsFromAiSection, resolveAiSectionType } from '../aiAppraisalFormat';

type Props = {
  authToken?: string | null;
  onTemplatesChanged?: () => void;
  section?: 'form' | 'pdf';
};

const inputStyle: React.CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  border: '1px solid var(--card-border)',
  borderRadius: 9,
  background: 'var(--input-bg)',
  color: 'var(--text-primary)',
  padding: '9px 10px',
  font: 'inherit',
};

const buttonStyle: React.CSSProperties = {
  border: '1px solid var(--card-border)',
  borderRadius: 9,
  background: 'var(--input-bg)',
  color: 'var(--text-primary)',
  padding: '8px 11px',
  fontSize: 12,
  fontWeight: 750,
  cursor: 'pointer',
};

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `item-${Date.now()}`;
}

export function FormBuilderPanel({ authToken, onTemplatesChanged, section }: Props) {
  const [templates, setTemplates] = React.useState<FormTemplate[]>([]);
  const [selectedKey, setSelectedKey] = React.useState('');
  const [draft, setDraft] = React.useState<FormTemplate | null>(null);
  const [busy, setBusy] = React.useState('');
  const [editorView, setEditorView] = React.useState<'form' | 'pdf'>(section || 'form');
  const [message, setMessage] = React.useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const importInputRef = React.useRef<HTMLInputElement | null>(null);

  const headers = React.useMemo(() => ({
    'Content-Type': 'application/json',
    ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
  }), [authToken]);

  const load = React.useCallback(async () => {
    const response = await fetch('/api/form-templates?full=1');
    const values = await response.json();
    const list = Array.isArray(values) ? values as FormTemplate[] : [];
    setTemplates(list);
    const selected = list.find(entry => `${entry.id}@${entry.version}` === selectedKey)
      || list.filter(entry => entry.status === 'draft')[0]
      || list.filter(entry => entry.status === 'published')[0];
    if (selected) {
      setSelectedKey(`${selected.id}@${selected.version}`);
      setDraft(ensureVisibleKraSection(clone(selected)));
    }
  }, [selectedKey]);

  React.useEffect(() => { void load(); }, []);
  React.useEffect(() => { if (section) setEditorView(section); }, [section]);

  const selectTemplate = (key: string) => {
    const selected = templates.find(entry => `${entry.id}@${entry.version}` === key);
    setSelectedKey(key);
    setDraft(selected ? ensureVisibleKraSection(clone(selected)) : null);
    setMessage(null);
  };

  const createDraft = async (copyFrom = 'default') => {
    const name = window.prompt('Name for the new appraisal form');
    if (!name?.trim()) return;
    const id = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    setBusy('create');
    try {
      const response = await fetch('/api/form-templates', { method: 'POST', headers, body: JSON.stringify({ id, name, copyFrom }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Unable to create form.');
      await load();
      setSelectedKey(`${result.id}@${result.version}`);
      setDraft(ensureVisibleKraSection(result));
      setMessage({ type: 'ok', text: 'Draft created. Edit it and publish when ready.' });
    } catch (error) {
      setMessage({ type: 'error', text: error instanceof Error ? error.message : 'Unable to create form.' });
    } finally {
      setBusy('');
    }
  };

  const importDocument = async (file: File) => {
    setBusy('import');
    setMessage(null);
    try {
      const extension = file.name.split('.').pop()?.toLowerCase();
      let contentPart: any;
      if (extension === 'pdf') {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(file);
        });
        contentPart = { inlineData: { data: dataUrl.split(',')[1], mimeType: 'application/pdf' } };
      } else if (extension === 'docx') {
        const result = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() });
        contentPart = { text: `Document Name: ${file.name}\n\nContent format: HTML with table structure preserved.\n\nContent:\n${result.value}` };
      } else if (['txt', 'md'].includes(extension || '')) {
        contentPart = { text: `Document Name: ${file.name}\n\nContent:\n${await file.text()}` };
      } else {
        throw new Error('Use a PDF, DOCX, TXT or Markdown document.');
      }

      const parseResponse = await fetch('/api/parse-document', {
        method: 'POST',
        headers,
        body: JSON.stringify({ contentPart }),
      });
      const extracted = await parseResponse.json().catch(() => ({}));
      if (!parseResponse.ok) throw new Error(extracted.error || 'The document could not be interpreted.');
      const extractedSections = Array.isArray(extracted.sections)
        ? extracted.sections.filter((section: any) => itemsFromAiSection(section).length > 0)
        : [];
      if (extractedSections.length === 0) throw new Error('No appraisal sections or items were found in the document.');

      const name = String(extracted.name || file.name.replace(/\.[^.]+$/, '') || 'Imported Appraisal Form');
      const id = `${slug(name)}-${Date.now()}`;
      const createResponse = await fetch('/api/form-templates', {
        method: 'POST',
        headers,
        body: JSON.stringify({ id, name, copyFrom: 'default' }),
      });
      const created = await createResponse.json();
      if (!createResponse.ok) throw new Error(created.error || 'Unable to create the imported draft.');

      const counts = extractedSections.reduce((result: Record<string, number>, section: any) => {
        const type = resolveAiSectionType(section.type, section.title);
        result[type] = (result[type] || 0) + 1;
        return result;
      }, {});
      const allocation: Record<string, number> = { kra: 30, technical: 40, behavioural: 30, narrative: 0 };
      const importedSections: FormTemplateSection[] = extractedSections.map((section: any, sectionIndex: number) => {
        const type = resolveAiSectionType(section.type, section.title);
        const sourceItems = itemsFromAiSection(section);
        const items = sourceItems.map((competency: any, itemIndex: number) => ({
          id: `${slug(String(competency.id || aiItemLabel(competency, itemIndex)))}-${sectionIndex}-${itemIndex}`,
          label: aiItemLabel(competency, itemIndex),
          description: aiItemDescription(competency),
          helpText: '',
          weight: type === 'narrative'
            ? 0
            : (finiteNumber(competency.itemWeight ?? competency.weight) ?? (100 / sourceItems.length)),
          required: true,
          visible: true,
          selfInput: aiInputMode(competency.inputs?.employee, type === 'kra' ? 'percentage' : type === 'narrative' ? 'text' : 'rating'),
          reviewerInput: aiInputMode(competency.inputs?.supervisor ?? competency.inputs?.nextLine, type === 'narrative' ? 'text' : 'rating'),
        }));
        return {
          id: `${slug(String(section.id || section.title || 'section'))}-${sectionIndex}`,
          title: String(section.title || `Section ${sectionIndex + 1}`),
          description: String(section.description || `Imported from ${file.name}. Review before publishing.`),
          type,
          weight: finiteNumber(section.weight) ?? (allocation[type] / (counts[type] || 1)),
          required: true,
          visible: true,
          items,
        };
      });
      const importedTypes = new Set(importedSections.map(section => section.type));
      const preservedDefaults = created.sections.filter((section: FormTemplateSection) => section.type !== 'narrative' && !importedTypes.has(section.type));
      const updated: FormTemplate = ensureVisibleKraSection({
        ...created,
        name,
        sections: [...importedSections, ...preservedDefaults],
      });
      const saveResponse = await fetch(`/api/form-templates/${encodeURIComponent(id)}/draft`, {
        method: 'PUT',
        headers,
        body: JSON.stringify(updated),
      });
      const imported = await saveResponse.json();
      if (!saveResponse.ok) throw new Error(imported.error || 'Unable to save the imported draft.');
      await load();
      setSelectedKey(`${imported.id}@${imported.version}`);
      setDraft(ensureVisibleKraSection(imported));
      onTemplatesChanged?.();
      setMessage({ type: 'ok', text: `Imported ${importedSections.length} section(s) from ${file.name}. Review all fields and weights, then validate and publish.` });
    } catch (error) {
      setMessage({ type: 'error', text: error instanceof Error ? error.message : 'Document import failed.' });
    } finally {
      setBusy('');
      if (importInputRef.current) importInputRef.current.value = '';
    }
  };

  const createNewVersion = async () => {
    if (!draft) return;
    setBusy('version');
    try {
      const response = await fetch('/api/form-templates', {
        method: 'POST',
        headers,
        body: JSON.stringify({ id: draft.id, name: draft.name, department: draft.department, copyFrom: draft.id }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Unable to create version.');
      await load();
      setSelectedKey(`${result.id}@${result.version}`);
      setDraft(ensureVisibleKraSection(result));
    } catch (error) {
      setMessage({ type: 'error', text: error instanceof Error ? error.message : 'Unable to create version.' });
    } finally {
      setBusy('');
    }
  };

  const saveDraft = async (successText = 'Draft saved.') => {
    if (!draft || draft.status !== 'draft') return;
    setBusy('save');
    try {
      const response = await fetch(`/api/form-templates/${encodeURIComponent(draft.id)}/draft`, { method: 'PUT', headers, body: JSON.stringify(draft) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Unable to save draft.');
      setDraft(ensureVisibleKraSection(result));
      setTemplates(values => values.map(entry => entry.id === result.id && entry.version === result.version ? result : entry));
      setMessage({ type: 'ok', text: successText });
    } catch (error) {
      setMessage({ type: 'error', text: error instanceof Error ? error.message : 'Unable to save draft.' });
    } finally {
      setBusy('');
    }
  };

  const publish = async () => {
    if (!draft || draft.status !== 'draft') return;
    const errors = validateFormTemplate(draft);
    if (errors.length) {
      setMessage({ type: 'error', text: errors.join(' ') });
      return;
    }
    if (!window.confirm(`Publish ${draft.name} version ${draft.version}? Existing appraisal cycles will remain unchanged.`)) return;
    setBusy('publish');
    try {
      await saveDraft();
      const response = await fetch(`/api/form-templates/${encodeURIComponent(draft.id)}/publish`, { method: 'POST', headers, body: JSON.stringify({ version: draft.version }) });
      const result = await response.json();
      if (!response.ok) throw new Error([result.error, ...(result.errors || [])].filter(Boolean).join(' '));
      setDraft(ensureVisibleKraSection(result));
      await load();
      onTemplatesChanged?.();
      setMessage({ type: 'ok', text: `Published version ${result.version}. New and restarted cycles will use it.` });
    } catch (error) {
      setMessage({ type: 'error', text: error instanceof Error ? error.message : 'Unable to publish form.' });
    } finally {
      setBusy('');
    }
  };

  const archive = async () => {
    if (!draft || !window.confirm(`Archive ${draft.name} version ${draft.version}?`)) return;
    setBusy('archive');
    try {
      const response = await fetch(`/api/form-templates/${encodeURIComponent(draft.id)}/archive`, { method: 'POST', headers, body: JSON.stringify({ version: draft.version }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Unable to archive form.');
      await load();
      onTemplatesChanged?.();
    } catch (error) {
      setMessage({ type: 'error', text: error instanceof Error ? error.message : 'Unable to archive form.' });
    } finally {
      setBusy('');
    }
  };

  const updateSection = (index: number, change: Partial<FormTemplateSection>) => {
    if (!draft) return;
    setDraft({ ...draft, sections: draft.sections.map((section, sectionIndex) => sectionIndex === index ? { ...section, ...change } : section) });
  };

  const moveSection = (index: number, direction: -1 | 1) => {
    if (!draft) return;
    const target = index + direction;
    if (target < 0 || target >= draft.sections.length) return;
    if (draft.sections[index].type === 'kra' && target !== 0) return;
    if (draft.sections[0]?.type === 'kra' && (index === 0 || target === 0)) return;
    const sections = [...draft.sections];
    [sections[index], sections[target]] = [sections[target], sections[index]];
    setDraft({ ...draft, sections });
  };

  const addSection = () => {
    if (!draft) return;
    if (!draft.sections.some(section => section.type === 'kra')) {
      setDraft(ensureVisibleKraSection(draft));
      return;
    }
    const id = `section-${Date.now()}`;
    setDraft({
      ...draft,
      sections: [...draft.sections, { id, title: 'New Section', description: '', type: 'narrative', weight: 0, required: false, visible: true, items: [] }],
    });
  };

  const removeSection = (sectionIndex: number) => {
    if (!draft) return;
    const section = draft.sections[sectionIndex];
    if (section.type === 'kra' && draft.sections.filter(entry => entry.type === 'kra').length <= 1) return;
    setDraft({ ...draft, sections: draft.sections.filter((_, index) => index !== sectionIndex) });
  };

  const builderSectionNo = (section: FormTemplateSection) => {
    if (!section.visible || section.type === 'narrative') return 0;
    const scored = ['kra', 'technical', 'behavioural'] as const;
    const present = scored.filter(type => draft?.sections.some(entry => entry.visible && entry.type === type));
    return present.indexOf(section.type as typeof scored[number]) + 1;
  };

  const updateItem = (sectionIndex: number, itemIndex: number, change: Partial<FormTemplateItem>) => {
    if (!draft) return;
    const section = draft.sections[sectionIndex];
    updateSection(sectionIndex, { items: section.items.map((item, index) => index === itemIndex ? { ...item, ...change } : item) });
  };

  const addItem = (sectionIndex: number) => {
    if (!draft) return;
    const section = draft.sections[sectionIndex];
    const item: FormTemplateItem = {
      id: `item-${Date.now()}`,
      label: section.type === 'kra' ? 'New KRA' : 'New Item',
      description: '',
      helpText: '',
      weight: 0,
      required: true,
      visible: true,
      selfInput: section.type === 'kra' ? 'percentage' : section.type === 'narrative' ? 'text' : 'rating',
      reviewerInput: section.type === 'narrative' ? 'text' : 'rating',
    };
    const weighted = section.type === 'narrative' ? [...section.items, item] : equalTemplateItemWeights([...section.items, item]);
    updateSection(sectionIndex, { items: weighted });
  };

  const validationErrors = draft ? validateFormTemplate(draft) : [];
  const scoredSections = draft?.sections.filter(section => section.visible && section.type !== 'narrative') || [];
  const pdfReport = { ...DEFAULT_PDF_REPORT_SETTINGS, ...(draft?.pdfReport || {}) };
  const updatePdfReport = (change: Partial<typeof pdfReport>) => {
    if (!draft) return;
    setDraft({ ...draft, pdfReport: { ...pdfReport, ...change } });
  };
  const sampleRating = 3;
  const projected = scoredSections.reduce((total, section) => total + section.weight * (sampleRating / (draft?.ratingScale.max || 5)), 0);
  const previewPanel = (
    <aside className="glass-card" style={{ padding: 16 }}>
      <h3 style={{ margin: '0 0 12px', fontSize: 14 }}>Validation & Preview</h3>
      {draft && <>
        <div style={{ padding: 12, borderRadius: 10, background: validationErrors.length ? 'rgba(231,76,60,.08)' : 'rgba(16,185,129,.08)', fontSize: 12 }}>
          {validationErrors.length ? <ul style={{ paddingLeft: 17, margin: 0 }}>{validationErrors.map(error => <li key={error}>{error}</li>)}</ul> : 'Ready to publish. All totals and required settings are valid.'}
        </div>
        <div style={{ marginTop: 14, fontSize: 12, color: 'var(--text-secondary)' }}>Scored section total: <strong>{scoredSections.reduce((sum, section) => sum + Number(section.weight), 0).toFixed(1)}%</strong></div>
        {validationErrors.length === 0 && (() => {
          const sims = simulateTemplate(draft);
          const warns = templateWarnings(draft);
          return (
            <div style={{ marginTop: 12 }}>
              <div style={{ padding: 13, borderRadius: 10, background: 'var(--input-bg)' }}>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 700 }}>SCORING SIMULATOR</div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>What an employee scores if every item gets the same rating.</div>
                {sims.map(row => <div key={row.rating} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginTop: 8, fontSize: 13 }}><span>All {row.rating}{row.label ? ` (${row.label})` : ''}</span><strong>{row.score} <span style={{ fontWeight: 500, color: 'var(--text-secondary)' }}>{row.band || ''}</span></strong></div>)}
              </div>
              {warns.length > 0 && <div style={{ marginTop: 10, padding: 12, borderRadius: 10, background: 'rgba(245,166,35,.12)', fontSize: 12 }}><strong>Check before publishing</strong><ul style={{ margin: '6px 0 0', paddingLeft: 17 }}>{warns.map(w => <li key={w}>{w}</li>)}</ul></div>}
            </div>
          );
        })()}
        <div style={{ display: 'grid', gap: 8, marginTop: 14 }}>
          {draft.status === 'draft' ? <><button style={{ ...buttonStyle, background: 'var(--brand-glow)', color: '#fff' }} disabled={!!busy} onClick={() => void saveDraft()}>{busy === 'save' ? 'Saving…' : 'Save Draft'}</button><button style={buttonStyle} disabled={!!busy || validationErrors.length > 0} onClick={() => void publish()}>{busy === 'publish' ? 'Publishing…' : 'Validate & Publish'}</button></> : <button style={buttonStyle} disabled={!!busy} onClick={() => void createNewVersion()}>{busy === 'version' ? 'Creating…' : 'Create Editable Version'}</button>}
          <button style={{ ...buttonStyle, color: '#b91c1c' }} disabled={!!busy} onClick={() => void archive()}>Archive Version</button>
        </div>
      </>}
    </aside>
  );

  return (
    <div className="fadein">
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, alignItems: 'flex-start', marginBottom: 18, flexWrap: 'wrap' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 20 }}>{section === 'pdf' ? 'PDF & Reporting Settings' : 'No-Code Appraisal Form Builder'}</h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: 12, margin: '5px 0 0' }}>{section === 'pdf' ? 'Configure the contents and layout of completed appraisal reports for each form template.' : 'Design, validate and publish versioned appraisal forms. Existing cycles keep their original snapshot.'}</p>
        </div>
        {section !== 'pdf' && <div style={{ display: 'flex', gap: 8 }}>
          <input
            ref={importInputRef}
            type="file"
            accept=".pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            style={{ display: 'none' }}
            onChange={event => {
              const file = event.target.files?.[0];
              if (file) void importDocument(file);
            }}
          />
          <button style={buttonStyle} disabled={!!busy} onClick={() => importInputRef.current?.click()}>{busy === 'import' ? 'Importing…' : '↑ Import Word/PDF'}</button>
          <button style={{ ...buttonStyle, background: 'var(--brand-glow)', color: '#fff' }} disabled={!!busy} onClick={() => void createDraft()}>+ New Form</button>
        </div>}
      </div>

      {message && <div style={{ padding: 12, borderRadius: 10, marginBottom: 14, background: message.type === 'ok' ? 'rgba(16,185,129,.1)' : 'rgba(231,76,60,.1)', color: message.type === 'ok' ? '#0f766e' : '#b91c1c', fontSize: 12, fontWeight: 700 }}>{message.text}</div>}

      <div className="builder-grid" style={{ display: 'grid', gridTemplateColumns: '260px minmax(0, 1fr)', gap: 16, alignItems: 'start' }}>
        <div style={{ display: 'grid', gap: 16, alignSelf: 'start' }}>
          <aside className="glass-card" style={{ padding: 14 }}>
          <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--text-muted)', marginBottom: 10 }}>TEMPLATES & VERSIONS</div>
          <div style={{ display: 'grid', gap: 8 }}>
            {[...templates].sort((a, b) => a.name.localeCompare(b.name) || b.version - a.version).map(template => {
              const key = `${template.id}@${template.version}`;
              return <button key={key} onClick={() => selectTemplate(key)} style={{ ...buttonStyle, textAlign: 'left', borderColor: selectedKey === key ? 'var(--brand-glow)' : 'var(--card-border)' }}>
                <div>{template.name}</div>
                <div style={{ marginTop: 3, fontSize: 12, color: 'var(--text-muted)' }}>v{template.version} · {template.status.toUpperCase()}</div>
              </button>;
            })}
          </div>
          </aside>
          {previewPanel}
        </div>

        <main style={{ display: 'grid', gap: 14 }}>
          {!draft ? <div className="glass-card" style={{ padding: 30, textAlign: 'center' }}>Create or select a form template.</div> : (
            <>
              {!section && <div className="glass-card" style={{ padding: 7, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 7 }}>
                <button type="button" onClick={() => setEditorView('form')} style={{ ...buttonStyle, padding: 11, borderColor: editorView === 'form' ? 'var(--brand-glow)' : 'var(--card-border)', background: editorView === 'form' ? 'color-mix(in srgb, var(--brand-glow) 12%, transparent)' : 'transparent', color: editorView === 'form' ? 'var(--brand-glow)' : 'var(--text-secondary)' }}>Form Design</button>
                <button type="button" onClick={() => setEditorView('pdf')} style={{ ...buttonStyle, padding: 11, borderColor: editorView === 'pdf' ? 'var(--brand-glow)' : 'var(--card-border)', background: editorView === 'pdf' ? 'color-mix(in srgb, var(--brand-glow) 12%, transparent)' : 'transparent', color: editorView === 'pdf' ? 'var(--brand-glow)' : 'var(--text-secondary)' }}>PDF & Reporting</button>
              </div>}

              {editorView === 'form' && <>
              <div className="glass-card" style={{ padding: 18 }}>
                <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 12 }}>
                  <label style={{ fontSize: 12 }}>Form name<input style={inputStyle} disabled={draft.status !== 'draft'} value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
                  <label style={{ fontSize: 12 }}>Department<input style={inputStyle} disabled={draft.status !== 'draft'} value={draft.department} onChange={event => setDraft({ ...draft, department: event.target.value })} /></label>
                </div>
                <label style={{ display: 'block', fontSize: 12, marginTop: 12 }}>Apply to job-role keys (comma separated)
                  <input style={inputStyle} disabled={draft.status !== 'draft'} value={(draft.appliesTo || []).join(', ')} onChange={event => setDraft({ ...draft, appliesTo: event.target.value.split(',').map(value => value.trim()).filter(Boolean) })} />
                </label>
                <label style={{ display: 'block', fontSize: 12, marginTop: 12 }}>Final score uses
                  <select style={inputStyle} disabled={draft.status !== 'draft'} value={draft.decisiveRatingSource} onChange={event => setDraft({ ...draft, decisiveRatingSource: event.target.value as FormTemplate['decisiveRatingSource'] })}>
                    <option value="direct_supervisor">Direct supervisor rating (recommended)</option>
                    <option value="last_reviewer">Last reviewer rating</option>
                    <option value="average_reviewers">Average all reviewer ratings</option>
                  </select>
                </label>
              </div>

              {draft.sections.map((section, sectionIndex) => {
                const sectionNo = builderSectionNo(section);
                return (
                <div key={section.id} className="glass-card" style={{ padding: 18, opacity: section.visible ? 1 : .65 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 150px 95px auto', gap: 10, alignItems: 'end' }}>
                    <label style={{ fontSize: 12 }}>{sectionNo ? `Section ${sectionNo} title` : 'Section title'}<input style={inputStyle} disabled={draft.status !== 'draft'} value={section.title} onChange={event => updateSection(sectionIndex, { title: event.target.value })} /></label>
                    <label style={{ fontSize: 12 }}>Type<select style={inputStyle} disabled={draft.status !== 'draft'} value={section.type} onChange={event => updateSection(sectionIndex, { type: event.target.value as FormTemplateSection['type'] })}><option value="kra">KRA</option><option value="technical">Job Duties / Technical</option><option value="behavioural">Behavioural</option><option value="narrative">Narrative</option></select></label>
                    <label style={{ fontSize: 12 }}>Overall %<input style={inputStyle} type="number" min={0} max={100} disabled={draft.status !== 'draft' || section.type === 'narrative'} value={section.weight} onChange={event => updateSection(sectionIndex, { weight: Number(event.target.value) })} /></label>
                    <div style={{ display: 'flex', gap: 5 }}><button style={buttonStyle} disabled={sectionIndex === 0 || section.type === 'kra'} onClick={() => moveSection(sectionIndex, -1)}>↑</button><button style={buttonStyle} disabled={sectionIndex === draft.sections.length - 1 || section.type === 'kra'} onClick={() => moveSection(sectionIndex, 1)}>↓</button></div>
                  </div>
                  <textarea style={{ ...inputStyle, marginTop: 10, minHeight: 55 }} disabled={draft.status !== 'draft'} placeholder="Section guidance" value={section.description || ''} onChange={event => updateSection(sectionIndex, { description: event.target.value })} />
                  <label style={{ display: 'inline-flex', gap: 6, marginTop: 8, fontSize: 12 }}><input type="checkbox" disabled={draft.status !== 'draft' || section.type === 'kra'} checked={section.type === 'kra' ? true : section.visible} onChange={event => updateSection(sectionIndex, { visible: event.target.checked })} />Visible on form{section.type === 'kra' ? ' (Section 1 KRA is always shown)' : ''}</label>

                  {section.type === 'kra' && (
                    <div style={{ marginTop: 10, fontSize: 12, color: section.items.reduce((sum, item) => sum + Number(item.weight || 0), 0) === 100 ? 'var(--text-secondary)' : '#b91c1c' }}>
                      KRA item weights total {section.items.reduce((sum, item) => sum + Number(item.weight || 0), 0).toFixed(1)}% (must be 100%). Columns: KRA name, KPI, weight %.
                    </div>
                  )}
                  <div style={{ marginTop: 14, display: 'grid', gap: 8 }}>
                    {section.items.map((item, itemIndex) => (
                      <div className="builder-row" key={item.id} style={{ display: 'grid', gridTemplateColumns: 'minmax(130px,1.2fr) minmax(150px,1.6fr) 64px 124px 124px 124px auto', gap: 8, alignItems: 'center', padding: 9, border: '1px solid var(--card-border)', borderRadius: 9 }}>
                        <input style={inputStyle} disabled={draft.status !== 'draft'} placeholder={section.type === 'kra' ? 'KRA name' : 'Item label'} value={item.label} onChange={event => updateItem(sectionIndex, itemIndex, { label: event.target.value })} />
                        <input style={inputStyle} disabled={draft.status !== 'draft'} placeholder={section.type === 'kra' ? 'KPI' : 'Description/help text'} value={item.description || ''} onChange={event => updateItem(sectionIndex, itemIndex, { description: event.target.value })} />
                        <input style={inputStyle} type="number" min={0} max={100} step=".1" disabled={draft.status !== 'draft' || section.type === 'narrative'} value={item.weight} onChange={event => updateItem(sectionIndex, itemIndex, { weight: Number(event.target.value) })} />
                        <select title="Employee input" style={inputStyle} disabled={draft.status !== 'draft'} value={item.selfInput} onChange={event => updateItem(sectionIndex, itemIndex, { selfInput: event.target.value as FormTemplateItem['selfInput'] })}><option value="rating">Self rating</option><option value="percentage">Percentage</option><option value="text">Text</option><option value="none">No input</option></select>
                        <select title="Reviewer input" style={inputStyle} disabled={draft.status !== 'draft'} value={item.reviewerInput} onChange={event => updateItem(sectionIndex, itemIndex, { reviewerInput: event.target.value as FormTemplateItem['reviewerInput'] })}><option value="rating">Rating</option><option value="percentage">Percentage</option><option value="text">Text</option><option value="none">No input</option></select>
                        <div style={{ fontSize: 12 }}><label><input type="checkbox" disabled={draft.status !== 'draft'} checked={item.required} onChange={event => updateItem(sectionIndex, itemIndex, { required: event.target.checked })} />Required</label>{section.type !== 'narrative' && <><br/><label><input type="checkbox" disabled={draft.status !== 'draft'} checked={!!item.allowNA} onChange={event => updateItem(sectionIndex, itemIndex, { allowNA: event.target.checked })} />N/A allowed</label></>}<br/><label><input type="checkbox" disabled={draft.status !== 'draft'} checked={item.visible !== false} onChange={event => updateItem(sectionIndex, itemIndex, { visible: event.target.checked })} />Visible</label></div>
                        <button style={buttonStyle} disabled={draft.status !== 'draft'} onClick={() => updateSection(sectionIndex, { items: section.items.filter((_, index) => index !== itemIndex) })}>×</button>
                      </div>
                    ))}
                  </div>
                  {draft.status === 'draft' && <div style={{ display: 'flex', gap: 8, marginTop: 10 }}><button style={buttonStyle} onClick={() => addItem(sectionIndex)}>+ Add item</button><button style={buttonStyle} onClick={() => setDraft({ ...draft, sections: [...draft.sections.slice(0, sectionIndex + 1), { ...clone(section), id: `${section.id}-copy-${Date.now()}`, title: `${section.title} Copy`, items: section.items.map(item => ({ ...item, id: `${item.id}-copy-${Date.now()}-${Math.random().toString(36).slice(2, 6)}` })) }, ...draft.sections.slice(sectionIndex + 1)] })}>Duplicate section</button>{section.type !== 'narrative' && section.items.length > 0 && <button style={buttonStyle} onClick={() => updateSection(sectionIndex, { items: equalTemplateItemWeights(section.items) })}>Split weights equally</button>}<button style={{ ...buttonStyle, color: '#b91c1c', marginLeft: 'auto' }} disabled={section.type === 'kra' && draft.sections.filter(entry => entry.type === 'kra').length <= 1} onClick={() => removeSection(sectionIndex)}>Remove section</button></div>}
                </div>
              );
              })}

              {draft.status === 'draft' && <button style={{ ...buttonStyle, padding: 13 }} onClick={addSection}>+ Add section</button>}

              <div className="glass-card" style={{ padding: 18 }}>
                <h3 style={{ margin: '0 0 12px', fontSize: 14 }}>Rating scale</h3>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10, marginBottom: 12 }}>
                  <label style={{ fontSize: 12 }}>Highest rating
                    <select style={inputStyle} disabled={draft.status !== 'draft'} value={draft.ratingScale.max} onChange={event => setDraft({ ...draft, ratingScale: { ...draft.ratingScale, min: 1, max: Number(event.target.value) } })}>{[3, 4, 5, 6, 7, 10].map(n => <option key={n} value={n}>1 to {n}</option>)}</select>
                  </label>
                  <label style={{ fontSize: 12 }}>How ratings become a percentage
                    <select style={inputStyle} disabled={draft.status !== 'draft'} value={draft.ratingScale.normalization || 'ratio'} onChange={event => setDraft({ ...draft, ratingScale: { ...draft.ratingScale, normalization: event.target.value as 'ratio' | 'min_max' } })}>
                      <option value="ratio">Rating divided by top rating (3 of 5 = 60%)</option>
                      <option value="min_max">Lowest rating = 0%, highest = 100% (3 of 5 = 50%)</option>
                    </select>
                  </label>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8 }}>
                  {Array.from({ length: draft.ratingScale.max }, (_, i) => i + 1).map(value => <label key={value} style={{ fontSize: 12 }}>{value}<input style={inputStyle} disabled={draft.status !== 'draft'} value={draft.ratingScale.labels[value] || ''} onChange={event => setDraft({ ...draft, ratingScale: { ...draft.ratingScale, labels: { ...draft.ratingScale.labels, [value]: event.target.value } } })} /></label>)}
                </div>
                <h3 style={{ margin: '18px 0 10px', fontSize: 14 }}>Performance bands</h3>
                <div style={{ display: 'grid', gap: 7 }}>
                  {draft.performanceBands.map((band, index) => <div key={band.id} style={{ display: 'grid', gridTemplateColumns: '1fr 80px 80px 55px auto', gap: 8 }}><input style={inputStyle} disabled={draft.status !== 'draft'} value={band.label} onChange={event => setDraft({ ...draft, performanceBands: draft.performanceBands.map((entry, bandIndex) => bandIndex === index ? { ...entry, label: event.target.value } : entry) })} /><input style={inputStyle} type="number" disabled={draft.status !== 'draft'} value={band.min} onChange={event => setDraft({ ...draft, performanceBands: draft.performanceBands.map((entry, bandIndex) => bandIndex === index ? { ...entry, min: Number(event.target.value) } : entry) })} /><input style={inputStyle} type="number" disabled={draft.status !== 'draft'} value={band.max} onChange={event => setDraft({ ...draft, performanceBands: draft.performanceBands.map((entry, bandIndex) => bandIndex === index ? { ...entry, max: Number(event.target.value) } : entry) })} /><input style={{ ...inputStyle, padding: 3 }} type="color" disabled={draft.status !== 'draft'} value={band.color} onChange={event => setDraft({ ...draft, performanceBands: draft.performanceBands.map((entry, bandIndex) => bandIndex === index ? { ...entry, color: event.target.value } : entry) })} /><button style={buttonStyle} disabled={draft.status !== 'draft'} onClick={() => setDraft({ ...draft, performanceBands: draft.performanceBands.filter((_, bandIndex) => bandIndex !== index) })}>×</button></div>)}
                </div>
                {draft.status === 'draft' && <button style={{ ...buttonStyle, marginTop: 9 }} onClick={() => setDraft({ ...draft, performanceBands: [...draft.performanceBands, { id: `band-${Date.now()}`, label: 'New Band', min: 0, max: 0, color: '#64748b' }] })}>+ Add performance band</button>}
              </div>
              </>}

              {editorView === 'pdf' &&
              <div className="glass-card" style={{ padding: 18 }}>
                <h3 style={{ margin: '0 0 5px', fontSize: 15 }}>PDF & Reporting</h3>
                <p style={{ margin: '0 0 14px', color: 'var(--text-secondary)', fontSize: 12 }}>Choose exactly what completed appraisal reports contain. These settings are frozen with every published template version.</p>
                <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 12 }}>
                  <label style={{ fontSize: 12 }}>Report title<input style={inputStyle} disabled={draft.status !== 'draft'} value={pdfReport.title} onChange={event => updatePdfReport({ title: event.target.value })} /></label>
                  <label style={{ fontSize: 12 }}>Page orientation<select style={inputStyle} disabled={draft.status !== 'draft'} value={pdfReport.orientation} onChange={event => updatePdfReport({ orientation: event.target.value as 'portrait' | 'landscape' })}><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select></label>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8, marginTop: 14 }}>
                  {([
                    ['includeGoals', 'Goals and agreements'],
                    ['includeKra', 'Key Result Areas (KRA)'],
                    ['includeTechnical', 'Technical/job-duty ratings'],
                    ['includeBehavioural', 'Behavioural ratings'],
                    ['includeNarrative', 'Custom narrative sections'],
                    ['includeComments', 'Employee comments and development needs'],
                    ['includeReviewerColumns', 'Every reviewer rating column'],
                    ['includeScoreBreakdown', 'Formula and score breakdown'],
                    ['includeAuditTrail', 'Audit and submission trail'],
                    ['includeSignatures', 'Signature and approval blocks'],
                  ] as Array<[keyof typeof pdfReport, string]>).map(([key, label]) => (
                    <label key={key} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: 9, borderRadius: 9, border: '1px solid var(--card-border)', background: 'var(--input-bg)', fontSize: 12 }}>
                      <input type="checkbox" disabled={draft.status !== 'draft'} checked={Boolean(pdfReport[key])} onChange={event => updatePdfReport({ [key]: event.target.checked })} />
                      {label}
                    </label>
                  ))}
                </div>
                <label style={{ display: 'block', fontSize: 12, marginTop: 14 }}>Report footer<input style={inputStyle} disabled={draft.status !== 'draft'} value={pdfReport.footerText} onChange={event => updatePdfReport({ footerText: event.target.value })} /></label>
                <div style={{ marginTop: 14, border: '1px solid var(--card-border)', borderRadius: 12, padding: 14, background: 'var(--input-bg)' }}>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 800 }}>LIVE REPORT OUTLINE · {pdfReport.orientation.toUpperCase()}</div>
                  <div style={{ marginTop: 8, fontSize: 14, fontWeight: 800, color: 'var(--brand-glow)' }}>{pdfReport.title}</div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
                    {([
                      [pdfReport.includeGoals, 'Goals'], [pdfReport.includeKra, 'KRA'], [pdfReport.includeTechnical, 'Technical'],
                      [pdfReport.includeBehavioural, 'Behavioural'], [pdfReport.includeNarrative, 'Narrative'], [pdfReport.includeComments, 'Comments'],
                      [pdfReport.includeScoreBreakdown, 'Score breakdown'], [pdfReport.includeAuditTrail, 'Audit'], [pdfReport.includeSignatures, 'Signatures'],
                    ] as Array<[boolean, string]>).filter(([enabled]) => enabled).map(([, label]) => <span key={label} style={{ padding: '5px 8px', borderRadius: 6, background: 'color-mix(in srgb, var(--brand-glow) 12%, transparent)', color: 'var(--brand-glow)', fontSize: 12, fontWeight: 700 }}>{label}</span>)}
                  </div>
                  <div style={{ marginTop: 12, fontSize: 12, color: 'var(--text-muted)' }}>{pdfReport.footerText}</div>
                </div>
                {draft.status === 'draft' ? (
                  <button type="button" style={{ ...buttonStyle, width: '100%', marginTop: 16, padding: 12, background: 'var(--brand-glow)', color: '#fff' }} disabled={!!busy} onClick={() => void saveDraft('PDF reporting settings saved.')}>{busy === 'save' ? 'Saving PDF Settings…' : 'Save PDF Settings'}</button>
                ) : (
                  <div style={{ marginTop: 14, padding: 10, borderRadius: 9, background: 'var(--input-bg)', color: 'var(--text-secondary)', fontSize: 12 }}>Published report settings are locked. Create an editable version to make changes.</div>
                )}
              </div>
              }
            </>
          )}
        </main>

      </div>
    </div>
  );
}
