/** Available platform administrator contacts delivered by controlled backend paths; stays null when the field is missing. */
export interface AdministratorContact {
  nickname: string | null;
  email: string | null;
}

/** Safely extracts the contact list from a business-failure Result.data. */
export function readAdministratorContacts(data: unknown): AdministratorContact[] {
  if (!data || typeof data !== 'object') {
    return [];
  }
  const contacts = (data as { administratorContacts?: unknown }).administratorContacts;
  if (!Array.isArray(contacts)) {
    return [];
  }
  return contacts
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .map((item) => ({
      nickname: typeof item.nickname === 'string' && item.nickname.trim() ? item.nickname : null,
      email: typeof item.email === 'string' && item.email.trim() ? item.email : null,
    }))
    .filter((item) => item.nickname !== null || item.email !== null);
}
