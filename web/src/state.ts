// The open project in the interface: local changes with undo and redo, sent to the service in order,
// and changes made elsewhere (an AI assistant through MCP) picked up by polling.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { applyChange, isEmptyChange, type Change, type Project } from '../../core/model.ts';
import { api } from './api.ts';
import { errText, t } from './i18n.ts';
import { toast } from './ui.tsx';

type Status = 'saved' | 'saving' | 'error';

export class ProjectState {
  id: string;
  project: Project;
  rev: number;
  status: Status = 'saved';
  private undoStack: { change: Change; inverse: Change; label: string; merge?: string; at: number }[] = [];
  private redoStack: { change: Change; inverse: Change; label: string }[] = [];
  private queue: Change[] = [];
  private sending = false;
  private listeners = new Set<() => void>();
  private version = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  /** Called when another program (an AI assistant) changed the project. */
  onExternal?: () => void;

  constructor(id: string, project: Project, rev: number) {
    this.id = id;
    this.project = project;
    this.rev = rev;
    this.recall();
  }

  /** Undo survives a reload and a visit to another project, as long as nobody else changed the file meanwhile. */
  private remember() {
    try {
      const text = JSON.stringify({ rev: this.rev, undo: this.undoStack.slice(-40), redo: this.redoStack.slice(-40) });
      if (text.length < 4_000_000) sessionStorage.setItem(`undo:${this.id}`, text);
      else sessionStorage.removeItem(`undo:${this.id}`);
    } catch {
      /* storage is full or unavailable: undo then lasts until the reload */
    }
  }
  private recall() {
    try {
      const x = JSON.parse(sessionStorage.getItem(`undo:${this.id}`) ?? 'null');
      if (x?.rev === this.rev) ((this.undoStack = x.undo), (this.redoStack = x.redo));
    } catch {
      /* nothing to recall */
    }
  }

  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => void this.listeners.delete(f);
  };
  snapshot = () => this.version;
  private emit() {
    this.version++;
    this.listeners.forEach((f) => f());
  }

  get canUndo() {
    return this.undoStack.length > 0;
  }
  get canRedo() {
    return this.redoStack.length > 0;
  }
  get undoLabel() {
    return this.undoStack[this.undoStack.length - 1]?.label ?? '';
  }

  /** Apply a change made by the researcher; it can be undone. Returns false if nothing changed.
   *  Changes with the same `merge` key made in quick succession (dragging, typing) become one undo step. */
  apply(change: Change, label = '', merge?: string): boolean {
    if (isEmptyChange(change)) return false;
    const r = applyChange(this.project, change);
    this.project = r.project;
    const last = this.undoStack[this.undoStack.length - 1];
    if (merge && last?.merge === merge && Date.now() - last.at < 1500) {
      last.change = change;
      last.at = Date.now();
    } else this.undoStack.push({ change, inverse: r.inverse, label, merge, at: Date.now() });
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
    this.send(change);
    this.emit();
    return true;
  }

  undo() {
    const s = this.undoStack.pop();
    if (!s) return;
    const r = applyChange(this.project, s.inverse);
    this.project = r.project;
    // The redo is the inverse of what undo did, which also covers changes made in between by others
    this.redoStack.push({ change: s.inverse, inverse: r.inverse, label: s.label });
    this.send(s.inverse);
    this.emit();
  }

  redo() {
    const s = this.redoStack.pop();
    if (!s) return;
    const r = applyChange(this.project, s.inverse);
    this.project = r.project;
    this.undoStack.push({ change: s.inverse, inverse: r.inverse, label: s.label, at: 0 });
    this.send(s.inverse);
    this.emit();
  }

  private send(change: Change) {
    this.queue.push(change);
    void this.flush();
  }

  private async flush() {
    if (this.sending) return;
    this.sending = true;
    this.status = 'saving';
    this.emit();
    try {
      while (this.queue.length) {
        const ch = this.queue[0];
        const r = await api.change(this.id, ch, this.rev);
        this.queue.shift();
        this.rev = r.rev;
        if (r.project) {
          // Someone else changed the project: take theirs (it includes this change) and re-apply what is still queued
          let p = r.project;
          for (const q of this.queue) p = applyChange(p, q).project;
          this.project = p;
          this.onExternal?.();
        }
      }
      this.status = 'saved';
      this.remember();
    } catch (e) {
      this.status = 'error';
      toast(`${t('saveFailed')}: ${errText(e)}`, 'error');
      this.queue = [];
      // Show what is really saved, so the screen never differs from the file
      try {
        const r = await api.get(this.id);
        this.project = r.project;
        this.rev = r.rev;
        this.undoStack = [];
        this.redoStack = [];
      } catch {
        /* the service is gone; the error is shown */
      }
    } finally {
      this.sending = false;
      this.emit();
    }
  }

  /** Check whether the file changed (an AI assistant, another window) and load it. */
  async poll() {
    if (this.sending || this.queue.length || document.hidden) return;
    try {
      const { rev } = await api.rev(this.id);
      if (rev === this.rev || this.sending || this.queue.length) return;
      const r = await api.get(this.id);
      if (this.sending || this.queue.length) return;
      this.project = r.project;
      this.rev = r.rev;
      this.emit();
      this.onExternal?.();
    } catch {
      /* the next poll will try again */
    }
  }

  start() {
    this.timer = setInterval(() => void this.poll(), 2000);
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
  }
}

/** Re-render when the project state changes. */
export function useProject(s: ProjectState | null): number {
  return useSyncExternalStore(s ? s.subscribe : () => () => {}, s ? s.snapshot : () => 0);
}

/** Load a project and keep it in sync. */
export function useProjectState(id: string | null): { state: ProjectState | null; error: string | null } {
  const [state, setState] = useState<ProjectState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cur = useRef<ProjectState | null>(null);
  useEffect(() => {
    let live = true;
    setError(null);
    setState(null);
    if (!id) return;
    api.get(id).then(
      (r) => {
        if (!live) return;
        const s = new ProjectState(id, r.project, r.rev);
        cur.current = s;
        s.start();
        setState(s);
      },
      (e) => live && setError(errText(e)),
    );
    return () => {
      live = false;
      cur.current?.stop();
      cur.current = null;
    };
  }, [id]);
  return { state, error };
}

