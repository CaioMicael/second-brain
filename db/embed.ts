// Fills in the embeddings that are missing or came from another model. Safe to run again.
import { EMBEDDING_MODEL, embed } from '../src/embeddings.ts';
import { withAi } from './ai.ts';
import { withOwner } from './connect.ts';

const BATCH = 20;

await withOwner(async (database, branch) => {
  const { rows } = await database.query<{ id: string; text: string }>(
    // Restricted texts stay in the database: they are not sent to the model.
    `SELECT passage.id, passage.title || E'\\n' || passage.body AS text
     FROM brain.passage JOIN brain.memory ON memory.id = passage.memory_id
     WHERE embedding_model IS DISTINCT FROM $1 AND sensitivity <> 'restricted'
     ORDER BY passage.id`,
    [EMBEDDING_MODEL],
  );
  if (rows.length > 0) {
    await withAi(async (run) => {
      for (let start = 0; start < rows.length; start += BATCH) {
        const batch = rows.slice(start, start + BATCH);
        const vectors = await embed(
          run,
          batch.map(({ text }) => text),
        );
        await database.query(
          `UPDATE brain.passage SET embedding = new.embedding, embedding_model = $3
           FROM unnest($1::bigint[], $2::vector[]) AS new (id, embedding) WHERE passage.id = new.id`,
          [batch.map(({ id }) => id), vectors, EMBEDDING_MODEL],
        );
      }
    });
  }
  console.log(`${branch}: ${rows.length} passages embedded`);
});
