import { Injectable, signal } from '@angular/core';
import type { AiAssistResponse, AiProviderId, AssistTask } from '../../core/models/api';

export interface ChatEntry {
  id: number;
  role: 'user' | 'assistant' | 'error';
  content: string;
  task: AssistTask;
  /** Project and tool the reply was generated for, so "apply" acts on the right target. */
  projectId?: string;
  toolName?: string;
  data?: AiAssistResponse['data'];
  provider?: AiProviderId;
  model?: string;
  generationId?: string;
  createdAt: number;
}

/** Keeps the assistant conversation while the user navigates around the app. */
@Injectable({ providedIn: 'root' })
export class AssistantSessionService {
  private nextId = 1;
  readonly entries = signal<ChatEntry[]>([]);
  readonly provider = signal<AiProviderId | ''>('');
  readonly model = signal('');

  add(entry: Omit<ChatEntry, 'id' | 'createdAt'>): ChatEntry {
    const full: ChatEntry = { ...entry, id: this.nextId++, createdAt: Date.now() };
    this.entries.update((list) => [...list, full]);
    return full;
  }

  clear(): void {
    this.entries.set([]);
  }
}
