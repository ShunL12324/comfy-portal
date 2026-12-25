import { offlineContextLine, serverWorkflowView } from '@/features/workflow/utils/server-workflow-view';

describe('serverWorkflowView', () => {
  it('never pairs a failed read with "No workflows on this server" (A4)', () => {
    const view = serverWorkflowView({ syncState: 'error', status: 'online', cached: 0 });
    expect(view.readFailedNotice).toBe(false);
    expect(view.empty).toBe('read-failed');
  });

  it('keeps cached rows under the notice when the server answers but its list fails', () => {
    const view = serverWorkflowView({ syncState: 'error', status: 'online', cached: 3 });
    expect(view.readFailedNotice).toBe(true);
  });

  it('explains an unreachable server instead of calling it empty (68)', () => {
    const view = serverWorkflowView({ syncState: 'error', status: 'offline', cached: 0 });
    expect(view.unreachable).toBe(true);
    expect(view.readFailedNotice).toBe(false);
    expect(view.empty).toBe('unreachable');
  });

  it('does not call a server without the endpoint empty', () => {
    expect(serverWorkflowView({ syncState: 'unsupported', status: 'online', cached: 0 }).empty).toBe('unsupported');
  });

  it('calls a server empty only after a complete listing', () => {
    expect(serverWorkflowView({ syncState: 'ready', status: 'online', cached: 0 }).empty).toBe('empty');
    expect(serverWorkflowView({ syncState: 'checking', status: 'online', cached: 0 }).empty).toBe('checking');
  });

  it('adds the offline context line only for an offline server with saved workflows (Q5)', () => {
    expect(serverWorkflowView({ syncState: 'error', status: 'offline', cached: 2 }).offlineContext).toBe(true);
    expect(serverWorkflowView({ syncState: 'error', status: 'offline', cached: 0 }).offlineContext).toBe(false);
    expect(serverWorkflowView({ syncState: 'checking', status: 'refreshing', cached: 2 }).offlineContext).toBe(false);
    expect(serverWorkflowView({ syncState: 'ready', status: 'online', cached: 2 }).offlineContext).toBe(false);
  });
});

describe('offlineContextLine', () => {
  const now = new Date(2026, 11, 12, 16, 0);

  it('gives the time of the last complete sync today', () => {
    expect(offlineContextLine(new Date(2026, 11, 12, 14, 30).toISOString(), now)).toMatch(
      /^Offline · last synced (14:30|2:30 PM)$/,
    );
  });

  it('adds the day once the sync is older than today', () => {
    expect(offlineContextLine(new Date(2026, 11, 11, 9, 5).toISOString(), now)).toMatch(
      /^Offline · last synced Yesterday (09:05|9:05 AM)$/,
    );
    expect(offlineContextLine(new Date(2026, 9, 3, 14, 30).toISOString(), now)).toMatch(
      /^Offline · last synced Oct 3, (14:30|2:30 PM)$/,
    );
  });

  it('says only "Offline" when no complete sync is recorded', () => {
    expect(offlineContextLine(undefined, now)).toBe('Offline');
    expect(offlineContextLine('not a date', now)).toBe('Offline');
  });
});
