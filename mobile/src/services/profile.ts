// Own-profile operations shared by the patient and therapist apps.
// Reads/updates only the caller's own profiles row (RLS + column grants:
// only full_name and avatar_url are client-updatable).

import { asRecord, optString, reqString } from '@/lib/parse';
import { supabase } from '@/lib/supabase';

import { run } from './shared';

export interface BasicProfile {
  fullName: string;
  avatarUrl: string | null;
}

export function fetchMyBasicProfile(userId: string): Promise<BasicProfile> {
  return run(async () => {
    const { data, error } = await supabase
      .from('profiles')
      .select('full_name, avatar_url')
      .eq('id', userId)
      .single();
    if (error) throw error;
    const record = asRecord(data);
    return { fullName: reqString(record, 'full_name'), avatarUrl: optString(record, 'avatar_url') };
  });
}

export function updateMyFullName(userId: string, fullName: string): Promise<void> {
  return run(async () => {
    const { error } = await supabase.from('profiles').update({ full_name: fullName }).eq('id', userId);
    if (error) throw error;
  });
}
