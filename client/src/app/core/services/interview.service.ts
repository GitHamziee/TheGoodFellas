import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { API_BASE_URL } from '../config';
import type { ApiSuccess } from '../api';
import { InterviewCandidate, InterviewCandidateInput } from '../models/interview.model';

const BASE = `${API_BASE_URL}/interviews`;

@Injectable({ providedIn: 'root' })
export class InterviewService {
  private readonly http = inject(HttpClient);

  async list(): Promise<InterviewCandidate[]> {
    const res = await firstValueFrom(this.http.get<ApiSuccess<{ candidates: InterviewCandidate[] }>>(BASE));
    return res.data.candidates;
  }

  /** Forms the caller submitted — the Interview History page. */
  async mine(): Promise<InterviewCandidate[]> {
    const res = await firstValueFrom(this.http.get<ApiSuccess<{ candidates: InterviewCandidate[] }>>(`${BASE}/mine`));
    return res.data.candidates;
  }

  async nextSrNo(): Promise<number> {
    const res = await firstValueFrom(this.http.get<ApiSuccess<{ srNo: number }>>(`${BASE}/next-sr`));
    return res.data.srNo;
  }

  async create(input: InterviewCandidateInput): Promise<InterviewCandidate> {
    const res = await firstValueFrom(this.http.post<ApiSuccess<{ candidate: InterviewCandidate }>>(BASE, input));
    return res.data.candidate;
  }

  async update(id: string, input: InterviewCandidateInput): Promise<InterviewCandidate> {
    const res = await firstValueFrom(this.http.patch<ApiSuccess<{ candidate: InterviewCandidate }>>(`${BASE}/${id}`, input));
    return res.data.candidate;
  }

  async remove(id: string): Promise<void> {
    await firstValueFrom(this.http.delete(`${BASE}/${id}`));
  }
}
