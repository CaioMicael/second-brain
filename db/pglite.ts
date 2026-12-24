// Postgres compiled to WebAssembly, in memory, with the extensions that the migrations need.
import { PGlite, type PGliteOptions } from '@electric-sql/pglite';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import { unaccent } from '@electric-sql/pglite/contrib/unaccent';
import { vector } from '@electric-sql/pglite-pgvector';

export const openPglite = (options?: PGliteOptions) =>
  PGlite.create({ ...options, extensions: { btree_gist, unaccent, vector } });
