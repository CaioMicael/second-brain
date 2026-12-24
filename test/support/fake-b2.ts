// Backblaze B2 and Healthchecks.io on this machine, with the answers that their documentation shows:
// https://www.backblaze.com/apidocs and https://healthchecks.io/docs/http_api/
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { buffer } from 'node:stream/consumers';

interface FakeKey {
  secret: string;
  capabilities: string[];
  bucketIds: string[];
}

/** A file with this name is stored with another content. */
export const CHANGED = 'changed.age';
export const MASTER = { id: 'master-id', secret: 'master-secret' };

export async function openFakeB2() {
  const keys = new Map<string, FakeKey>([
    [
      MASTER.id,
      { secret: MASTER.secret, capabilities: ['listBuckets', 'writeBuckets', 'writeKeys'], bucketIds: [] },
    ],
  ]);
  const buckets: { bucketId: string; bucketName: string; bucketType: string; lifecycleRules: object[] }[] =
    [];
  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  /** What arrived, in order. */
  const calls: string[] = [];
  /** Answers to give before behaving again, for each operation. */
  const failures = new Map<string, [status: number, code: string][]>();
  const signalId = randomUUID();

  const server = createServer(async (request, response) => {
    const body = await buffer(request);
    const url = new URL(request.url ?? '', base);
    const operation = url.pathname.split('/').at(-1) ?? '';
    const answer = (status: number, content: object | string) => {
      response.writeHead(status);
      response.end(typeof content === 'string' ? content : JSON.stringify(content));
    };
    const refuse = (status: number, code: string) =>
      answer(status, { status, code, message: 'secret detail' });
    calls.push(url.pathname.startsWith('/signal') ? `signal ${request.method}` : operation);

    const failure = failures.get(operation)?.shift();
    if (failure) return refuse(...failure);
    if (url.pathname.startsWith('/signal/'))
      return answer(200, operation === signalId ? 'OK' : 'OK (not found)');
    if (url.pathname.startsWith('/file/')) return response.end(files.get(decodeURIComponent(operation)));

    const { authorization = '' } = request.headers;
    if (operation === 'b2_authorize_account') {
      const [id = '', secret] = Buffer.from(authorization.replace('Basic ', ''), 'base64')
        .toString()
        .split(':');
      const key = keys.get(id);
      if (!key || key.secret !== secret) return refuse(401, 'unauthorized');
      const allowed = {
        buckets:
          key.bucketIds.length === 0 ? null : key.bucketIds.map((bucket) => ({ id: bucket, name: null })),
        capabilities: key.capabilities,
        namePrefix: null,
      };
      return answer(200, {
        accountId: 'account',
        apiInfo: { storageApi: { apiUrl: base, allowed } },
        authorizationToken: `account ${id}`,
      });
    }
    if (operation === 'b2_upload_file') {
      if (authorization !== `upload ${url.searchParams.get('bucket')}`) return refuse(401, 'bad_auth_token');
      if (!request.headers['content-length']) return refuse(411, 'length_required');
      const sha1 = createHash('sha1').update(body).digest('hex');
      if (request.headers['x-bz-content-sha1'] !== sha1) return refuse(400, 'bad_request');
      const fileName = decodeURIComponent(String(request.headers['x-bz-file-name']));
      files.set(fileName, new Uint8Array(body));
      const contentSha1 = fileName === CHANGED ? '0'.repeat(40) : sha1;
      return answer(200, { action: 'upload', fileName, contentSha1, contentLength: String(body.length) });
    }

    const key = keys.get(authorization.replace('account ', ''));
    if (!key) return refuse(401, 'bad_auth_token');
    const input = JSON.parse(body.toString());
    const needs = (capability: string) => key.capabilities.includes(capability);
    if (operation === 'b2_get_upload_url' && needs('writeFiles') && key.bucketIds.includes(input.bucketId)) {
      return answer(200, {
        bucketId: input.bucketId,
        uploadUrl: `${base}/b2api/v4/b2_upload_file?bucket=${input.bucketId}`,
        authorizationToken: `upload ${input.bucketId}`,
      });
    }
    if (operation === 'b2_list_buckets' && needs('listBuckets')) {
      return answer(200, { buckets: buckets.filter(({ bucketName }) => bucketName === input.bucketName) });
    }
    if (operation === 'b2_create_bucket' && needs('writeBuckets')) {
      const bucket = { ...input, bucketId: randomUUID() };
      buckets.push(bucket);
      return answer(200, bucket);
    }
    if (operation === 'b2_create_key' && needs('writeKeys')) {
      const made = { applicationKeyId: randomUUID(), applicationKey: randomUUID() };
      keys.set(made.applicationKeyId, { ...input, secret: made.applicationKey });
      return answer(200, { ...input, ...made });
    }
    return refuse(401, 'unauthorized');
  });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    api: base,
    signal: `${base}/signal/${signalId}`,
    keys,
    buckets,
    files,
    calls,
    failures,
    close: () => new Promise((done) => server.close(done)),
  };
}
