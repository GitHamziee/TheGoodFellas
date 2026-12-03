import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { API_BASE_URL } from '../config';
import { Carrier, CarrierInput } from '../models/carrier.model';
import type { ApiSuccess } from '../api';

const BASE = `${API_BASE_URL}/carriers`;

@Injectable({ providedIn: 'root' })
export class CarrierService {
  private readonly http = inject(HttpClient);

  async list(): Promise<Carrier[]> {
    const res = await firstValueFrom(this.http.get<ApiSuccess<{ carriers: Carrier[] }>>(BASE));
    return res.data.carriers;
  }

  async create(input: CarrierInput): Promise<Carrier> {
    const res = await firstValueFrom(this.http.post<ApiSuccess<{ carrier: Carrier }>>(BASE, input));
    return res.data.carrier;
  }

  async update(id: string, input: CarrierInput): Promise<Carrier> {
    const res = await firstValueFrom(this.http.patch<ApiSuccess<{ carrier: Carrier }>>(`${BASE}/${id}`, input));
    return res.data.carrier;
  }

  async remove(id: string): Promise<void> {
    await firstValueFrom(this.http.delete(`${BASE}/${id}`));
  }
}
