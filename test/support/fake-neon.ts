// Answers the driver like Neon's HTTP proxy does, with a local database behind it.
import type { Role, Statement, TestDatabase } from './database.ts';

const ROLES: readonly string[] = ['brain_mcp', 'brain_review', 'owner'] satisfies Role[];

export async function fakeNeon(database: TestDatabase, request: Request): Promise<Response> {
  const role = new URL(request.headers.get('neon-connection-string') ?? '').username;
  if (!ROLES.includes(role)) return new Response('Unknown role', { status: 500 });
  try {
    const { rows, fields, affectedRows } = await database.as(
      role as Role,
      [(await request.json()) as Statement],
      {
        raw: true,
      },
    );
    return Response.json({ rows, fields, rowCount: affectedRows ?? rows.length, command: '' });
  } catch (error) {
    const { message, code, detail } = error as { message: string; code?: string; detail?: string };
    return Response.json({ message, code, detail }, { status: 400 });
  }
}
