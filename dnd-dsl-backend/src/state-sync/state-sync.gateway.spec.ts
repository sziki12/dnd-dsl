import { StateSyncGateway } from './state-sync.gateway.js';

function fakeClient() {
  const sent: string[] = [];
  let messageHandler: ((data: string) => void) | undefined;
  const client = {
    readyState: 1, // WebSocket.OPEN
    sent,
    send: (data: string) => sent.push(data),
    on: (event: string, cb: (data: string) => void) => {
      if (event === 'message') messageHandler = cb;
    },
    emitMessage: (msg: unknown) => messageHandler?.(JSON.stringify(msg)),
    emitRaw: (raw: string) => messageHandler?.(raw),
  };
  return client;
}

type FakeClient = ReturnType<typeof fakeClient>;

function lastMessage(client: FakeClient) {
  return JSON.parse(client.sent[client.sent.length - 1]);
}

describe('StateSyncGateway', () => {
  let gateway: StateSyncGateway;

  beforeEach(() => {
    gateway = new StateSyncGateway();
  });

  function connect(id: string, name = 'DM'): FakeClient {
    const client = fakeClient();
    gateway.handleConnection(client as any, { url: `/state-sync?id=${id}&name=${encodeURIComponent(name)}` } as any);
    return client;
  }

  it('tells a newly connected client that nobody is in control yet', () => {
    const a = connect('A');
    expect(lastMessage(a)).toEqual({ type: 'CONTROLLER_CHANGED', controllerId: null, controllerName: null });
    expect(gateway.isController('A')).toBe(false);
  });

  it('claiming control broadcasts to every connected client, including the claimant', () => {
    const a = connect('A', 'Alex');
    const b = connect('B', 'Blair');

    a.emitMessage({ type: 'CLAIM_CONTROL' });

    expect(lastMessage(a)).toEqual({ type: 'CONTROLLER_CHANGED', controllerId: 'A', controllerName: 'Alex' });
    expect(lastMessage(b)).toEqual({ type: 'CONTROLLER_CHANGED', controllerId: 'A', controllerName: 'Alex' });
    expect(gateway.isController('A')).toBe(true);
    expect(gateway.isController('B')).toBe(false);
  });

  it('a later claim demotes the previous controller', () => {
    const a = connect('A');
    const b = connect('B');

    a.emitMessage({ type: 'CLAIM_CONTROL' });
    b.emitMessage({ type: 'CLAIM_CONTROL' });

    expect(gateway.isController('A')).toBe(false);
    expect(gateway.isController('B')).toBe(true);
  });

  it('the controller disconnecting releases control and tells everyone else', () => {
    const a = connect('A');
    const b = connect('B');
    a.emitMessage({ type: 'CLAIM_CONTROL' });

    gateway.handleDisconnect(a as any);

    expect(gateway.isController('A')).toBe(false);
    expect(lastMessage(b)).toEqual({ type: 'CONTROLLER_CHANGED', controllerId: null, controllerName: null });
  });

  it('a non-controller disconnecting leaves control untouched', () => {
    const a = connect('A');
    const b = connect('B');
    a.emitMessage({ type: 'CLAIM_CONTROL' });

    gateway.handleDisconnect(b as any);

    expect(gateway.isController('A')).toBe(true);
  });

  it('broadcastState reaches every connected client', () => {
    const a = connect('A');
    const b = connect('B');
    const response = { worldState: {}, canUndo: false, canRedo: false } as any;

    gateway.broadcastState(response);

    expect(lastMessage(a)).toEqual({ type: 'WORLD_STATE', payload: response });
    expect(lastMessage(b)).toEqual({ type: 'WORLD_STATE', payload: response });
  });

  it('ignores an unparsable message instead of throwing', () => {
    const a = connect('A');
    expect(() => a.emitRaw('{not valid json')).not.toThrow();
    expect(gateway.isController('A')).toBe(false);
  });
});
