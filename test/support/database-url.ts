/** Where the driver sends its queries, given the addresses below. */
export const DATABASE_HOST = 'api.neon.test';

/** An address that only fake-neon.ts answers. */
export const databaseUrl = (role: string) => `postgresql://${role}:not-a-secret@db.neon.test/neondb`;
