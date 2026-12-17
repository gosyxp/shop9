import { timingSafeEqual } from 'node:crypto';

type Settings = {
  [key: string]: string | undefined;
  TR_CONTROL_LOCAL_HTTPS?: string;
  TR_CONTROL_TERMINAL_ID?: string;
  TR_CONTROL_GATEWAY_TOKEN?: string;
  TR_CONTROL_GATEWAY_HOST?: string;
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function localStation(headers: Pick<Headers, 'get'>, env: Settings) {
  const host = headers.get('host')?.toLowerCase() ?? '';
  const terminal = headers.get('x-tr-control-terminal-id');
  const branch = headers.get('x-tr-control-branch-id');
  const proof = headers.get('x-tr-control-gateway');
  const direct = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/.test(host);
  if (direct && !terminal && !branch && !proof && headers.get('x-forwarded-proto') !== 'https') {
    return { terminal: env.TR_CONTROL_TERMINAL_ID?.slice(0, 80) || null, branch: null, secure: false };
  }
  const expected = env.TR_CONTROL_GATEWAY_TOKEN;
  if (env.TR_CONTROL_LOCAL_HTTPS !== '1' || !host || host !== env.TR_CONTROL_GATEWAY_HOST ||
      headers.get('x-forwarded-proto') !== 'https' || !terminal || !uuid.test(terminal) ||
      !branch || !uuid.test(branch) || !expected || !proof ||
      !/^[A-Za-z0-9_-]{43}$/.test(expected) || !/^[A-Za-z0-9_-]{43}$/.test(proof) ||
      !timingSafeEqual(Buffer.from(expected), Buffer.from(proof))) return null;
  return { terminal, branch, secure: true };
}
