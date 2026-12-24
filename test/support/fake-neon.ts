// Answers the driver like Neon's HTTP proxy does, with a local database behind it.
import type { Statement, TestDatabase } from './database.ts';

export async function fakeNeon(database: TestDatabase, request: Request): Promise<Response> {
  const role = new URL(request.headers.get('neon-connection-string') ?? '').username;
  if (role !== 'brain_mcp' && role !== 'owner') return new Response('Unknown role', { status: 500 });
  try {
    const { rows, fields, affectedRows } = await database.as(role, [(await request.json()) as Statement], {
      raw: true,
    });
    return Response.json({ rows, fields, rowCount: affectedRows ?? rows.length, command: '' });
  } catch (error) {
    const { message, code, detail } = error as { message: string; code?: string; detail?: string };
    return Response.json({ message, code, detail }, { status: 400 });
  }
}
