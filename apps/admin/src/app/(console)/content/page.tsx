'use client';

import { useState } from 'react';
import { DIFFICULTIES, IMPACT_LEVELS, LOCATIONS, MEAL_TYPES, WORKOUT_CATEGORIES } from '@gym/shared';
import { Loading, Notice, Status } from '@/components/ui';
import { api, date } from '@/lib/api';
import { useAction, useApi } from '@/lib/hooks';
import { useCan } from '@/lib/session';

type Kind = 'workouts' | 'exercises' | 'meals' | 'programmes';

interface Field {
  name: string;
  label: string;
  type: 'text' | 'textarea' | 'number' | 'select' | 'list';
  options?: readonly string[];
  required?: boolean;
  hint?: string;
}

const common: Field[] = [
  { name: 'slug', label: 'Slug', type: 'text', required: true, hint: 'lowercase-with-dashes' },
  { name: 'access', label: 'Availability', type: 'select', options: ['FREE', 'PREMIUM'] },
];

const FIELDS: Record<Kind, Field[]> = {
  workouts: [
    { name: 'title', label: 'Title', type: 'text', required: true },
    ...common,
    { name: 'description', label: 'Description', type: 'textarea', required: true },
    { name: 'category', label: 'Category', type: 'select', options: WORKOUT_CATEGORIES, required: true },
    { name: 'durationMin', label: 'Duration (min)', type: 'number', required: true },
    { name: 'difficulty', label: 'Difficulty', type: 'select', options: DIFFICULTIES },
    { name: 'impact', label: 'Impact', type: 'select', options: IMPACT_LEVELS },
    { name: 'location', label: 'Location', type: 'select', options: LOCATIONS },
    { name: 'goals', label: 'Goals', type: 'list', hint: 'comma separated' },
    { name: 'equipment', label: 'Equipment', type: 'list' },
    { name: 'muscleGroups', label: 'Muscle groups', type: 'list' },
  ],
  exercises: [
    { name: 'name', label: 'Name', type: 'text', required: true },
    ...common,
    { name: 'instructions', label: 'Instructions', type: 'textarea', required: true },
    { name: 'videoUrl', label: 'Video URL', type: 'text' },
    { name: 'sets', label: 'Sets', type: 'number' },
    { name: 'reps', label: 'Reps', type: 'number' },
    { name: 'durationSec', label: 'Duration (sec)', type: 'number' },
    { name: 'restSec', label: 'Rest (sec)', type: 'number' },
    { name: 'difficulty', label: 'Difficulty', type: 'select', options: DIFFICULTIES },
    { name: 'impact', label: 'Impact', type: 'select', options: IMPACT_LEVELS },
    { name: 'targetMuscles', label: 'Target muscles', type: 'list' },
    { name: 'commonMistakes', label: 'Common mistakes', type: 'list' },
    { name: 'safetyCues', label: 'Safety cues', type: 'list' },
    { name: 'alternatives', label: 'Alternatives', type: 'list' },
  ],
  meals: [
    { name: 'title', label: 'Title', type: 'text', required: true },
    ...common,
    { name: 'description', label: 'Description', type: 'textarea', required: true },
    { name: 'mealType', label: 'Meal type', type: 'select', options: MEAL_TYPES, required: true },
    { name: 'calories', label: 'Calories', type: 'number', required: true },
    { name: 'proteinG', label: 'Protein (g)', type: 'number', required: true },
    { name: 'carbsG', label: 'Carbs (g)', type: 'number', required: true },
    { name: 'fatG', label: 'Fat (g)', type: 'number', required: true },
    { name: 'cookMinutes', label: 'Cook time (min)', type: 'number' },
    { name: 'region', label: 'Region', type: 'text' },
    { name: 'dietary', label: 'Dietary tags', type: 'list', hint: 'vegetarian, vegan, eggetarian…' },
    { name: 'allergens', label: 'Allergens', type: 'list' },
    { name: 'ingredients', label: 'Ingredients', type: 'list' },
  ],
  programmes: [
    { name: 'title', label: 'Title', type: 'text', required: true },
    ...common,
    { name: 'description', label: 'Description', type: 'textarea', required: true },
    { name: 'weeks', label: 'Weeks', type: 'number', required: true },
    { name: 'difficulty', label: 'Difficulty', type: 'select', options: DIFFICULTIES },
    { name: 'goal', label: 'Goal', type: 'text' },
    { name: 'prerequisites', label: 'Prerequisites', type: 'textarea' },
    { name: 'progression', label: 'Progression', type: 'textarea' },
    { name: 'completionCriteria', label: 'Completion criteria', type: 'textarea' },
  ],
};

const NEXT_STATUS: Record<string, Array<[string, string]>> = {
  DRAFT: [['IN_REVIEW', 'Send for review']],
  IN_REVIEW: [['PUBLISHED', 'Approve & publish'], ['DRAFT', 'Return to draft']],
  PUBLISHED: [['ARCHIVED', 'Archive']],
  ARCHIVED: [['PUBLISHED', 'Republish']],
};

export default function ContentStudio() {
  const [kind, setKind] = useState<Kind>('workouts');
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState<Record<string, any> | null>(null);
  const canPublish = useCan('content.publish');
  const params = new URLSearchParams({ ...(status ? { status } : {}), ...(q ? { q } : {}), page: String(page), take: '50' }).toString();
  const { data, error, loading, reload } = useApi<{ items: any[]; total: number; page: number; pages: number; statusCounts: Record<string, number> }>(
    `/admin/content/${kind}?${params}`,
  );
  const { busy, message, run, setMessage } = useAction();

  const resetView = () => {
    setPage(1);
    setSelected([]);
  };
  const pageIds = data?.items.map((it) => it.id) ?? [];
  const allOnPage = pageIds.length > 0 && pageIds.every((id) => selected.includes(id));
  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  async function bulk(to: string, scope: 'selected' | 'filter') {
    const body = scope === 'selected' ? { status: to, ids: selected } : { status: to, filter: { ...(q ? { q } : {}), status: 'IN_REVIEW' } };
    if (scope === 'filter') {
      const n = data?.statusCounts.IN_REVIEW ?? 0;
      const label = q ? `every in-review ${kind} matching "${q}"` : `all ${n.toLocaleString('en-IN')} ${kind} in review`;
      if (!window.confirm(`Publish ${label}? Members will see them immediately. Only do this after they have been reviewed.`)) return;
    }
    let result: { updated: number; skipped: number; note?: string } | null = null;
    const ok = await run(async () => {
      result = await api(`/admin/content/${kind}/bulk-status`, { body });
    });
    if (ok && result) {
      const r = result as { updated: number; skipped: number; note?: string };
      setMessage({ kind: 'ok', text: `${r.updated.toLocaleString('en-IN')} updated${r.skipped ? `, ${r.skipped.toLocaleString('en-IN')} skipped` : ''}.${r.note ? ' ' + r.note : ''}` });
      setSelected([]);
      reload();
    }
  }

  const counts = data?.statusCounts ?? {};
  const pages = data?.pages ?? 1;

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Content studio</h1>
          <p className="muted">Edits return content to draft. A qualified reviewer approves technique and safety before publishing.</p>
        </div>
        <button className="btn primary" onClick={() => setEditing({})}>New {kind.slice(0, -1)}</button>
      </div>
      <div className="tabs" role="tablist">
        {(Object.keys(FIELDS) as Kind[]).map((k) => (
          <button key={k} role="tab" aria-selected={kind === k} className={kind === k ? 'active' : ''} onClick={() => { setKind(k); setEditing(null); resetView(); }}>
            {k[0].toUpperCase() + k.slice(1)}
          </button>
        ))}
      </div>
      <div className="row">
        <input placeholder="Search" value={q} onChange={(e) => { setQ(e.target.value); resetView(); }} aria-label="Search" />
        <select value={status} onChange={(e) => { setStatus(e.target.value); resetView(); }} aria-label="Status">
          <option value="">Any status</option>
          {['DRAFT', 'IN_REVIEW', 'PUBLISHED', 'ARCHIVED'].map((s) => (
            <option key={s} value={s}>
              {s.replace('_', ' ').toLowerCase()}{counts[s] ? ` (${counts[s].toLocaleString('en-IN')})` : ''}
            </option>
          ))}
        </select>
        {data && <span className="muted small">{data.total.toLocaleString('en-IN')} {kind}</span>}
      </div>
      {kind === 'workouts' && (counts.IN_REVIEW ?? 0) > 0 && (
        <div className="notice info">Workouts are only published once every exercise in them is published. Review and publish exercises first.</div>
      )}
      {(selected.length > 0 || (canPublish && (counts.IN_REVIEW ?? 0) > 0)) && (
        <div className="card row" style={{ justifyContent: 'space-between' }}>
          <span>{selected.length ? `${selected.length} selected` : `${(counts.IN_REVIEW ?? 0).toLocaleString('en-IN')} waiting for review`}</span>
          <div className="row">
            {selected.length > 0 && (
              <>
                <button className="btn sm" disabled={busy} onClick={() => bulk('IN_REVIEW', 'selected')}>Send for review</button>
                {canPublish && <button className="btn sm primary" disabled={busy} onClick={() => bulk('PUBLISHED', 'selected')}>Approve & publish selected</button>}
                <button className="btn sm" disabled={busy} onClick={() => bulk('ARCHIVED', 'selected')}>Archive</button>
                <button className="btn sm" onClick={() => setSelected([])}>Clear</button>
              </>
            )}
            {selected.length === 0 && canPublish && (counts.IN_REVIEW ?? 0) > 0 && (
              <button className="btn sm" disabled={busy} onClick={() => bulk('PUBLISHED', 'filter')}>
                Publish all in review{q ? ' matching search' : ''}
              </button>
            )}
          </div>
        </div>
      )}
      <Notice message={message} />
      {editing && (
        <Editor kind={kind} item={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />
      )}
      <Loading error={error} loading={loading && !data} />
      {data && (
        <>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th style={{ width: 36 }}>
                    <input type="checkbox" aria-label="Select all on this page" checked={allOnPage} style={{ minHeight: 0 }}
                      onChange={() => setSelected((s) => (allOnPage ? s.filter((id) => !pageIds.includes(id)) : [...new Set([...s, ...pageIds])]))} />
                  </th>
                  <th>Title</th><th>Availability</th><th>Status</th><th>Source</th><th>Updated</th><th />
                </tr>
              </thead>
              <tbody>
                {data.items.length === 0 && <tr><td colSpan={7} className="empty">Nothing here yet.</td></tr>}
                {data.items.map((it) => (
                  <tr key={it.id}>
                    <td><input type="checkbox" aria-label={`Select ${it.title ?? it.name}`} checked={selected.includes(it.id)} onChange={() => toggle(it.id)} style={{ minHeight: 0 }} /></td>
                    <td><strong>{it.title ?? it.name}</strong><div className="muted small">{it.slug}</div></td>
                    <td><Status value={it.access} /></td>
                    <td><Status value={it.status} /></td>
                    <td className="small muted">{it.source ?? 'Manual'}</td>
                    <td className="small">{date(it.updatedAt)}</td>
                    <td className="num">
                      <div className="row" style={{ justifyContent: 'flex-end' }}>
                        <button className="btn sm" onClick={() => setEditing(it)}>Edit</button>
                        {(NEXT_STATUS[it.status] ?? [])
                          .filter(([to]) => to !== 'PUBLISHED' || canPublish)
                          .map(([to, label]) => (
                            <button key={to} className="btn sm" disabled={busy}
                              onClick={() => run(() => api(`/admin/content/${kind}/${it.id}/status`, { body: { status: to } }), `${label}: done`).then(reload)}>
                              {label}
                            </button>
                          ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pages > 1 && (
            <div className="row" style={{ justifyContent: 'center' }}>
              <button className="btn sm" disabled={page <= 1} onClick={() => setPage(1)}>First</button>
              <button className="btn sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</button>
              <span className="small">Page {page} of {pages.toLocaleString('en-IN')}</span>
              <button className="btn sm" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>Next</button>
              <button className="btn sm" disabled={page >= pages} onClick={() => setPage(pages)}>Last</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Editor({ kind, item, onClose, onSaved }: { kind: Kind; item: Record<string, any>; onClose: () => void; onSaved: () => void }) {
  const fields = FIELDS[kind];
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((f) => [f.name, Array.isArray(item[f.name]) ? item[f.name].join(', ') : item[f.name] != null ? String(item[f.name]) : f.name === 'access' ? 'PREMIUM' : ''])),
  );
  const { busy, message, run } = useAction();

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const body: Record<string, unknown> = {};
    for (const f of fields) {
      const v = values[f.name]?.trim() ?? '';
      if (v === '') continue;
      body[f.name] = f.type === 'number' ? Number(v) : f.type === 'list' ? v.split(',').map((s) => s.trim()).filter(Boolean) : v;
    }
    const ok = await run(() => (item.id ? api(`/admin/content/${kind}/${item.id}`, { method: 'PUT', body }) : api(`/admin/content/${kind}`, { body })));
    if (ok) onSaved();
  }

  return (
    <form className="card stack" onSubmit={save}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 style={{ margin: 0 }}>{item.id ? 'Edit' : 'New'} {kind.slice(0, -1)}</h2>
        <button type="button" className="btn sm" onClick={onClose}>Close</button>
      </div>
      <Notice message={message} />
      <div className="grid cols-3">
        {fields.map((f) => (
          <label key={f.name} className="field" style={f.type === 'textarea' ? { gridColumn: '1 / -1' } : undefined}>
            {f.label}{f.required ? ' *' : ''}
            {f.type === 'textarea' ? (
              <textarea required={f.required} value={values[f.name]} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} />
            ) : f.type === 'select' ? (
              <select required={f.required} value={values[f.name]} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}>
                <option value="">—</option>
                {f.options!.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            ) : (
              <input type={f.type === 'number' ? 'number' : 'text'} required={f.required} value={values[f.name]} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} />
            )}
            {f.hint && <span className="hint">{f.hint}</span>}
          </label>
        ))}
      </div>
      <div className="row">
        <button className="btn primary" disabled={busy}>{item.id ? 'Save as draft' : 'Create draft'}</button>
      </div>
    </form>
  );
}
