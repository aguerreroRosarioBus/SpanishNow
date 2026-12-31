import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../../environments/environment';

/** Por día ISO (1 = lunes), los turnos en hora de la docente: `{ 1: [['16:00', '21:00']] }`. */
export type WeeklyHours = Record<string, [string, string][]>;
export interface AgendaHours { weeklyHours: WeeklyHours | null; daysOff: string[]; offerMinutes: number; sessionBufferMinutes: number; minLeadTimeHours: number }
export interface AgendaStudent { id: number; name: string; conversationId: number | null; timeZone: string | null; notedTimeZone: string | null; accountTimeZone: string | null; hasPackage: boolean }
export interface AgendaSession { id: number; status: string; kind: string; minutes: number; startsAt: string; endsAt: string; studentIds: number[]; attendancePending: boolean; waiting: boolean; googleBusy?: boolean }
export interface AgendaMove { sessionId: number; startsAt: string; endsAt: string; minutes: number; studentIds: number[] }
export interface AgendaEntry { id: number; kind: 'class' | 'busy'; title: string; studentZone: string | null; anchorZone: string; localStart: string; minutes: number; weekly: boolean; endsOn: string | null; date: string; startsAt: string; endsAt: string; shifted: boolean }
export interface AgendaPage { serverNow: string; timeZone: string; hours: AgendaHours; suggestedHours: WeeklyHours | null; students: AgendaStudent[]; sessions: AgendaSession[]; moves: AgendaMove[]; entries: AgendaEntry[] }
export interface EntryDraft { kind: 'class' | 'busy'; title: string; studentZone?: string; keeps?: 'student' | 'teacher'; localStart: string; minutes: number; weekly: boolean; endsOn?: string | null }
export type EntryScope = 'one' | 'following';

@Injectable({ providedIn: 'root' })
export class AgendaService {
  private http = inject(HttpClient);
  private api = `${environment.apiUrl}/agenda`;
  week(from: string, to: string) { return this.http.get<AgendaPage>(this.api, { params: { from, to } }); }
  saveHours(body: Partial<Omit<AgendaHours, 'minLeadTimeHours'>>) { return this.http.put<AgendaHours>(`${this.api}/hours`, body); }
  saveZone(studentId: number, timeZone: string | null) { return this.http.put<{ studentId: number }>(`${this.api}/students/${studentId}/time-zone`, { timeZone }); }
  dismissGoogle(sessionId: number) { return this.http.post<{ dismissed: true }>(`${this.api}/sessions/${sessionId}/google-seen`, {}); }
  addEntry(entry: EntryDraft) { return this.http.post<{ id: number }>(`${this.api}/entries`, entry); }
  changeEntry(id: number, entry: EntryDraft, date: string, scope: EntryScope) { return this.http.put<{ id: number }>(`${this.api}/entries/${id}`, { date, scope, entry }); }
  removeEntry(id: number, date: string, scope: EntryScope) { return this.http.post<{ removed: true }>(`${this.api}/entries/${id}/remove`, { date, scope }); }
}
