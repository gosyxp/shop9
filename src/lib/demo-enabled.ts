// The online demo supplies a different namespace for each storage context.
export function demoCashScope(){return demoEnabled()?'portable':''}

export function demoEnabled() {
  if (process.env.TR_CONTROL_MODE === 'local' || process.env.TR_CONTROL_LOCAL_DATABASE_URL) return false;
  return (process.env.NODE_ENV === 'development' && process.env.TR_CONTROL_DEMO === '1') ||
    (process.env.TR_CONTROL_DEMO_PORTABLE === '1' && process.env.HOSTNAME === '127.0.0.1');
}
